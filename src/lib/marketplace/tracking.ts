import "server-only";

import { prisma } from "@/db/client";
import { sendRecordedDm } from "@/lib/discord/dm";
import { siteUrl } from "@/lib/discord/webhook";
import { trackingLink } from "@/lib/marketplace/carriers";
import { readRetailerMail, type ByteConnect, type MailHeaders, type MailReadMark } from "@/lib/marketplace/imap-read";
import { marketSiteLabel } from "@/lib/marketplace/listing-input";
import { matchOrderEmails, type MatchableClaim } from "@/lib/marketplace/match";
import { orderCancelledDm, orderUpdateDm, progressDm, type OrderUpdate } from "@/lib/marketplace/messages";
import { headerSummary, parseMail, type HeaderSummary } from "@/lib/marketplace/mime";
import {
  normalizeOrderNumber,
  orderEndingIn,
  orderNumbersIn,
  readOrderEmail,
  retailerOf,
  RETAILER_SEARCH_TERMS,
  worthReading,
  type FoundTracking,
  type OrderEmail,
  type OrderEmailKind,
} from "@/lib/marketplace/order-emails";
import { PROGRESS_RANK, progressClaim, type ProgressStep } from "@/lib/marketplace/progress";
import { decrypt } from "@/lib/vault/crypto";

/**
 * Following a claim's order through the seller's inbox.
 *
 * Each seller connects one mailbox (the one their winning accounts' mail lands in). Hourly, from
 * the bot's tick, and whenever someone on a claim presses Refresh, this reads that inbox's
 * Target and Pokémon Center mail since the seller's oldest open claim -- from where the last
 * read stopped (imap-read.ts), the claims' own mail first -- keeps the order emails
 * (order-emails.ts), decides which claim each is about (match.ts), and moves those claims along
 * (progress.ts), logging every email it used on the claim's history, once.
 *
 * What it keeps from an email: the order number, carrier, tracking number and link, the step,
 * whether Target called it a preorder and when it's due, the date, and the subject line in the
 * history. Nothing else is stored, and the reader never asks the server for any other mail.
 *
 * The buyer hears about it in one DM per claim batch and step, and the same way about a delay,
 * a new release date, or a preorder's card about to be charged. A cancellation the retailer
 * announces goes to the seller instead, who decides what happens to the claim.
 */

export const MAILBOX_BINDING = { entity: "seller_mailbox", field: "app_password" } as const;

/** How soon a Refresh may read the same inbox again. The hourly sweep keeps its own pace. */
export const REFRESH_COOLDOWN_MS = 5 * 60_000;
/** The sweep's pace per mailbox: an hour, less a little so a slow tick doesn't skip one. */
export const SWEEP_EVERY_MS = 55 * 60_000;
/** However old the oldest open claim, mail older than this isn't read. */
const LOOKBACK_CAP_MS = 45 * 86_400_000;
const OPEN = ["CLAIMED", "ORDERED", "SHIPPED"] as const;
const MARKET_PATH = "/dashboard/marketplace";

/** The step each kind of email shows the order reached. A delay or a preorder notice means it was placed. */
const STEP: Record<OrderEmailKind, ProgressStep | null> = {
  ordered: "ORDERED",
  shipped: "SHIPPED",
  out_for_delivery: "SHIPPED",
  delivered: "DELIVERED",
  cancelled: null,
  delayed: "ORDERED",
  release_moved: "ORDERED",
  payment_soon: "ORDERED",
};

/** The emails that are news in themselves rather than a step; the buyer hears about each. */
const UPDATES = new Set<OrderEmailKind>(["delayed", "release_moved", "payment_soon"]);

/** What an email is called on the claim's history. */
function eventKind(email: OrderEmail): string {
  switch (email.kind) {
    case "ordered":
      return email.preorder ? "preordered" : "ordered";
    case "shipped":
    case "out_for_delivery":
      return "shipped";
    case "delivered":
      return "delivered";
    case "cancelled":
      return "order_cancelled";
    default:
      // "delayed", "release_moved", "payment_soon".
      return email.kind;
  }
}

export type MailCheck =
  | { ok: true; read: number; updated: number }
  | { ok: false; kind: "none" | "auth" | "mailbox" | "network" | "unreadable"; error: string };

export function refreshWaitMs(lastCheckedAt: Date | null, now = Date.now()): number {
  return lastCheckedAt ? Math.max(0, REFRESH_COOLDOWN_MS - (now - lastCheckedAt.getTime())) : 0;
}

/** The mailbox's read mark, "<UIDVALIDITY>:<UID>", and back. */
function parseMark(value: string | null): MailReadMark | null {
  const found = /^(\d+):(\d+)$/.exec(value ?? "");
  return found ? { uidValidity: Number(found[1]), lastUid: Number(found[2]) } : null;
}

function formatMark(mark: MailReadMark | null): string | null {
  return mark ? `${mark.uidValidity}:${mark.lastUid}` : null;
}

function firstTracking(email: OrderEmail): FoundTracking | null {
  return email.tracking.find((t) => t.number) ?? email.tracking[0] ?? null;
}

/** The line on the claim's history: the retailer, the subject, and what it told us. */
function describe(email: OrderEmail, orderNumber: string | null): string {
  const tracking = firstTracking(email);
  return [
    `${marketSiteLabel(email.siteKey)}: “${email.subject}”`,
    email.kind === "out_for_delivery" ? "out for delivery" : null,
    orderNumber ? `order ${orderNumber}` : null,
    tracking?.number ? [tracking.carrier, tracking.number].filter(Boolean).join(" ") : null,
    email.estimate,
  ]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 300);
}

/**
 * Which emails to download, most wanted first: those sent to a winning account on an open
 * claim or naming one of their orders, then everything else worth reading -- oldest first
 * within each, so a busy inbox gets to the claims' own mail first and the rest in order.
 */
function chooseEmails(
  headers: MailHeaders[],
  seen: Set<string>,
  claims: { orderNumber: string | null; listing: { accountEmail: string | null } }[],
): number[] {
  const accounts = new Set(claims.map((c) => c.listing.accountEmail?.toLowerCase()).filter((a): a is string => Boolean(a)));
  const orders = new Set(claims.map((c) => (c.orderNumber ? normalizeOrderNumber(c.orderNumber) : "")).filter(Boolean));
  const ours = (summary: HeaderSummary): boolean => {
    if (summary.recipients.some((address) => accounts.has(address))) return true;
    const siteKey = retailerOf(summary.fromAddress);
    if (!siteKey) return false;
    if (orderNumbersIn(siteKey, summary.subject).some((n) => orders.has(normalizeOrderNumber(n)))) return true;
    const ending = orderEndingIn(summary.subject);
    return ending !== null && [...orders].some((order) => order.endsWith(ending));
  };

  const first: number[] = [];
  const then: number[] = [];
  for (const header of [...headers].sort((a, b) => a.uid - b.uid)) {
    const summary = headerSummary(header.block);
    if (summary.messageId && seen.has(summary.messageId)) continue;
    if (!worthReading(summary)) continue;
    (ours(summary) ? first : then).push(header.uid);
  }
  return [...first, ...then];
}

type Reached = {
  from: keyof typeof PROGRESS_RANK;
  to: keyof typeof PROGRESS_RANK;
  orderNumber: string | null;
  link: string | null;
  preorder: boolean;
  estimate: string | null;
};

/**
 * Read one seller's order emails and bring their open claims up to date. Never throws for a
 * mail problem -- the outcome is stored on the mailbox and returned.
 */
export async function checkSellerMail(
  sellerId: string,
  options: { connect?: ByteConnect; now?: Date } = {},
): Promise<MailCheck> {
  const now = options.now ?? new Date();
  const mailbox = await prisma.sellerMailbox.findFirst({ where: { sellerId }, orderBy: { updatedAt: "desc" } });
  if (!mailbox) return { ok: false, kind: "none", error: "The seller hasn't connected their order emails yet." };
  // Stamped first: the cooldown is on attempts, and a failed one still opened a connection.
  await prisma.sellerMailbox.update({ where: { id: mailbox.id }, data: { lastCheckedAt: now } });

  const claims = await prisma.marketClaim.findMany({
    where: { status: { in: [...OPEN] }, listing: { sellerId } },
    select: {
      id: true,
      batchId: true,
      buyerId: true,
      status: true,
      createdAt: true,
      orderNumber: true,
      trackingNumber: true,
      lastName: true,
      shipLine1: true,
      shipPostalCode: true,
      listing: { select: { name: true, setName: true, siteKey: true, qty: true, accountEmail: true } },
      buyer: { select: { username: true, globalName: true } },
    },
  });
  if (claims.length === 0) return { ok: true, read: 0, updated: 0 };
  const ids = claims.map((c) => c.id);

  let password: string;
  try {
    password = decrypt(mailbox.appPasswordEnc, MAILBOX_BINDING);
  } catch {
    await prisma.sellerMailbox.update({
      where: { id: mailbox.id },
      data: { lastError: "The saved app password can't be read any more. Enter it again." },
    });
    return { ok: false, kind: "unreadable", error: "The seller needs to enter their mail app password again." };
  }

  const oldest = Math.min(...claims.map((c) => c.createdAt.getTime()));
  const since = new Date(Math.max(oldest - 86_400_000, now.getTime() - LOOKBACK_CAP_MS));
  // Emails already on these claims' histories need no second download.
  const logged = await prisma.marketClaimEvent.findMany({
    where: { claimId: { in: ids }, source: "email" },
    select: { claimId: true, kind: true, at: true, emailMessageId: true },
  });
  const seen = new Set(logged.map((e) => e.emailMessageId).filter((id): id is string => Boolean(id)));

  const read = await readRetailerMail({
    host: mailbox.imapHost,
    port: mailbox.imapPort,
    user: mailbox.email,
    password,
    since,
    senders: RETAILER_SEARCH_TERMS,
    resume: parseMark(mailbox.readThrough),
    choose: (headers) => chooseEmails(headers, seen, claims),
    connect: options.connect,
  });

  if (!read.ok) {
    if (read.kind === "network") {
      // Says nothing about the password, so nothing is recorded against it. Host and reason
      // only: no address, no password.
      console.warn(`marketplace mail unreachable: ${mailbox.imapHost} — ${read.detail}`);
      return { ok: false, kind: "network", error: "Couldn't reach the seller's mail server. It'll try again within the hour." };
    }
    await prisma.sellerMailbox.update({
      where: { id: mailbox.id },
      data: {
        lastError: read.detail || "The mail server refused the login.",
        ...(read.kind === "auth" ? { verifiedAt: null } : {}),
      },
    });
    return {
      ok: false,
      kind: read.kind,
      error: read.kind === "auth" ? "The seller's mail app password stopped working." : "The seller's inbox wouldn't open.",
    };
  }
  await prisma.sellerMailbox.update({ where: { id: mailbox.id }, data: { lastError: null, verifiedAt: now } });

  const emails: OrderEmail[] = [];
  for (const message of read.messages) {
    const email = readOrderEmail(parseMail(message.raw), now);
    if (email && !seen.has(email.messageId)) emails.push(email);
  }

  const byId = new Map(claims.map((c) => [c.id, c]));
  const matchable: MatchableClaim[] = claims.map((c) => ({
    id: c.id,
    buyerId: c.buyerId,
    siteKey: c.listing.siteKey,
    listingName: c.listing.name,
    status: c.status as MatchableClaim["status"],
    createdAt: c.createdAt,
    orderNumber: c.orderNumber,
    trackingNumber: c.trackingNumber,
    accountEmail: c.listing.accountEmail,
    lastName: c.lastName,
    shipLine1: c.shipLine1,
    shipPostalCode: c.shipPostalCode,
  }));
  const { matches, notes } = matchOrderEmails(emails, matchable);

  // Where each claim started and ended up in this read, for the buyer's DM.
  const reached = new Map<string, Reached>();
  const updates: { claimId: string; kind: OrderUpdate; estimate: string | null }[] = [];
  const cancelled: { claimId: string; orderNumber: string }[] = [];
  const newEvents: { claimId: string; kind: string; at: Date }[] = [];
  let updated = 0;

  for (const match of matches) {
    const { email } = match;
    const step = STEP[email.kind];
    const tracking = firstTracking(email);
    const orderNumber = match.orderNumber ?? (email.orderNumbers.length === 1 ? email.orderNumbers[0] : null);
    const kind = eventKind(email);

    const outcome = await prisma.$transaction(async (tx) => {
      const added = await tx.marketClaimEvent.createMany({
        data: [
          {
            claimId: match.claimId,
            at: email.at,
            kind,
            detail: describe(email, orderNumber),
            source: "email",
            emailMessageId: email.messageId,
          },
        ],
        skipDuplicates: true,
      });
      if (added.count === 0 || !step) return { added: added.count > 0, moved: null };
      const moved = await progressClaim(tx, match.claimId, {
        to: step,
        at: email.at,
        orderNumber,
        carrier: tracking?.carrier ?? null,
        trackingNumber: tracking?.number ?? null,
        trackingUrl: tracking?.url ?? null,
        overwrite: false,
      });
      // A preorder stays one. The date it's due is the newest email's -- not one read late.
      const newest = email.estimate
        ? (await tx.marketClaimEvent.count({ where: { claimId: match.claimId, source: "email", at: { gt: email.at } } })) === 0
        : false;
      if (moved.ok && (email.preorder || newest)) {
        await tx.marketClaim.update({
          where: { id: match.claimId },
          data: { ...(email.preorder ? { preorder: true } : {}), ...(newest ? { estimate: email.estimate } : {}) },
        });
      }
      return { added: true, moved };
    });
    if (!outcome.added) continue;
    updated++;
    newEvents.push({ claimId: match.claimId, kind, at: email.at });

    if (!step) {
      const number = orderNumber ?? byId.get(match.claimId)?.orderNumber;
      if (number) cancelled.push({ claimId: match.claimId, orderNumber: number });
      continue;
    }
    if (outcome.moved?.ok) {
      const before = reached.get(match.claimId);
      const link = tracking ? trackingLink({ carrier: tracking.carrier, trackingNumber: tracking.number, trackingUrl: tracking.url }) : null;
      reached.set(match.claimId, {
        from: before?.from ?? outcome.moved.from,
        to: outcome.moved.to,
        orderNumber: orderNumber ?? before?.orderNumber ?? null,
        link: link ?? before?.link ?? null,
        preorder: email.preorder || (before?.preorder ?? false),
        estimate: email.estimate ?? before?.estimate ?? null,
      });
      // News only while it hasn't shipped: a late-read delay after the shipping email isn't.
      if (UPDATES.has(email.kind) && outcome.moved.to === "ORDERED") {
        updates.push({ claimId: match.claimId, kind: email.kind as OrderUpdate, estimate: email.estimate });
      }
    }
  }

  // A claim whose latest email says the order was cancelled keeps saying so until the seller
  // acts -- the email itself isn't read twice, so the note can't come from this read alone.
  const latest = new Map<string, { kind: string; at: number }>();
  for (const event of [...logged.map((e) => ({ claimId: e.claimId, kind: e.kind, at: e.at })), ...newEvents]) {
    const current = latest.get(event.claimId);
    if (!current || event.at.getTime() >= current.at) latest.set(event.claimId, { kind: event.kind, at: event.at.getTime() });
  }
  for (const [claimId, event] of latest) {
    if (event.kind !== "order_cancelled") continue;
    const claim = byId.get(claimId);
    if (claim) {
      notes.set(
        claimId,
        `${marketSiteLabel(claim.listing.siteKey)} says this order was cancelled. If so, the seller should cancel the claim.`,
      );
    }
  }

  await prisma.marketClaim.updateMany({
    where: { id: { in: ids.filter((id) => !notes.has(id)) } },
    data: { lastCheckedAt: now, checkNote: null },
  });
  for (const [claimId, note] of notes) {
    await prisma.marketClaim.update({ where: { id: claimId }, data: { lastCheckedAt: now, checkNote: note } });
  }
  // Only now that what it read is written: the next read starts after it.
  await prisma.sellerMailbox.update({ where: { id: mailbox.id }, data: { readThrough: formatMark(read.mark) } });

  await tellBuyers(reached, byId);
  await tellBuyersNews(updates, byId, sellerId);
  for (const notice of cancelled) {
    const claim = byId.get(notice.claimId);
    if (!claim) continue;
    await sendRecordedDm({
      recipientId: sellerId,
      kind: "market_order_cancelled",
      entityId: notice.claimId,
      content: orderCancelledDm({
        product: claim.listing,
        orderNumber: notice.orderNumber,
        buyerName: claim.buyer.globalName ?? claim.buyer.username,
        url: siteUrl(`${MARKET_PATH}/claims/${claim.batchId}`),
      }),
    });
  }

  return { ok: true, read: read.messages.length, updated };
}

type ClaimInfo = {
  batchId: string;
  buyerId: string;
  listing: { name: string; siteKey: string; qty: number };
};

/** One DM per claim batch and the step its claims reached -- not one per claim per email. */
async function tellBuyers(reached: Map<string, Reached>, byId: Map<string, ClaimInfo>) {
  const groups = new Map<
    string,
    { claim: ClaimInfo; step: ProgressStep; orderNumbers: string[]; links: string[]; count: number; preorder: boolean; estimate: string | null }
  >();
  for (const [claimId, move] of reached) {
    const claim = byId.get(claimId);
    if (!claim || move.to === "CLAIMED" || PROGRESS_RANK[move.to] <= PROGRESS_RANK[move.from]) continue;
    const step = move.to as ProgressStep;
    const key = `${claim.batchId}|${step}`;
    const group = groups.get(key) ?? { claim, step, orderNumbers: [], links: [], count: 0, preorder: false, estimate: null };
    group.count++;
    if (move.orderNumber) group.orderNumbers.push(move.orderNumber);
    if (move.link) group.links.push(move.link);
    group.preorder ||= move.preorder;
    group.estimate ??= move.estimate;
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    await sendRecordedDm({
      recipientId: group.claim.buyerId,
      kind: `market_${group.step.toLowerCase()}`,
      entityId: group.claim.batchId,
      content: progressDm({
        step: group.step,
        product: group.claim.listing,
        count: group.count,
        orderNumbers: [...new Set(group.orderNumbers)],
        trackingLinks: [...new Set(group.links)],
        preorder: group.preorder,
        estimate: group.estimate,
        url: siteUrl(`${MARKET_PATH}/claims/${group.claim.batchId}`),
      }),
    });
  }
}

/** A delay, a new release date, a preorder's card about to be charged: one DM per claim batch and kind. */
async function tellBuyersNews(
  updates: { claimId: string; kind: OrderUpdate; estimate: string | null }[],
  byId: Map<string, ClaimInfo>,
  sellerId: string,
) {
  const groups = new Map<string, { claim: ClaimInfo; kind: OrderUpdate; claims: Set<string>; estimate: string | null }>();
  for (const update of updates) {
    const claim = byId.get(update.claimId);
    if (!claim) continue;
    const key = `${claim.batchId}|${update.kind}`;
    const group = groups.get(key) ?? { claim, kind: update.kind, claims: new Set<string>(), estimate: null };
    group.claims.add(update.claimId);
    // In date order, so the last one's date is the one that stands.
    group.estimate = update.estimate ?? group.estimate;
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    await sendRecordedDm({
      recipientId: group.claim.buyerId,
      kind: `market_${group.kind}`,
      entityId: group.claim.batchId,
      content: orderUpdateDm({
        kind: group.kind,
        product: group.claim.listing,
        count: group.claims.size,
        estimate: group.estimate,
        sellerId,
        url: siteUrl(`${MARKET_PATH}/claims/${group.claim.batchId}`),
      }),
    });
  }
}

/**
 * The hourly pass: every connected seller with an open claim whose inbox wasn't read in the
 * last hour, least recently read first, until the time budget runs out -- whoever's left goes
 * first next time.
 */
export async function sweepSellerMail(budgetMs: number, now = new Date()): Promise<{ checked: number; failed: number; skipped: number }> {
  const started = Date.now();
  const due = await prisma.sellerMailbox.findMany({
    where: {
      OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: new Date(now.getTime() - SWEEP_EVERY_MS) } }],
    },
    orderBy: [{ lastCheckedAt: { sort: "asc", nulls: "first" } }],
    select: { sellerId: true },
  });
  const sellers = [...new Set(due.map((m) => m.sellerId))];
  const withOpen = new Set(
    (
      await prisma.marketListing.findMany({
        where: { sellerId: { in: sellers }, claims: { some: { status: { in: [...OPEN] } } } },
        select: { sellerId: true },
        distinct: ["sellerId"],
      })
    ).map((l) => l.sellerId),
  );

  let checked = 0;
  let failed = 0;
  let skipped = 0;
  for (const sellerId of sellers) {
    if (!withOpen.has(sellerId)) continue;
    if (Date.now() - started > budgetMs) {
      skipped++;
      continue;
    }
    const result = await checkSellerMail(sellerId, { now: new Date() });
    if (result.ok) checked++;
    else failed++;
  }
  return { checked, failed, skipped };
}
