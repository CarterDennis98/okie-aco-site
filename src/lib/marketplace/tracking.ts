import "server-only";

import { prisma } from "@/db/client";
import { sendRecordedDm } from "@/lib/discord/dm";
import { siteUrl } from "@/lib/discord/webhook";
import { trackingLink } from "@/lib/marketplace/carriers";
import {
  askedToWait,
  formatReadMarks,
  parseReadMarks,
  readRetailerMail,
  WAIT_AFTER_SLOW_DOWN_MS,
  type ByteConnect,
  type FetchedMessage,
  type MailHeaders,
  type MailReadMarks,
  type MailReadOptions,
} from "@/lib/marketplace/imap-read";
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
  TRACKED_SITES,
  worthReading,
  type FoundTracking,
  type OrderEmail,
  type OrderEmailKind,
} from "@/lib/marketplace/order-emails";
import { PROGRESS_RANK, progressClaim, type ProgressStep } from "@/lib/marketplace/progress";
import { decrypt } from "@/lib/vault/crypto";

/**
 * Following a claim's order through the seller's inboxes.
 *
 * Each seller connects the mailboxes their winning accounts' mail lands in -- up to
 * MAX_SELLER_MAILBOXES, each with its own login. Hourly, from the bot's tick, and whenever
 * someone on a claim presses Check for updates (or the seller, Update tracking), this reads every
 * one of those inboxes' Target and Pokémon Center mail since the seller's oldest open claim, in
 * the inbox and then its spam folder, where retailer mail often lands -- each folder from where
 * its last read stopped (imap-read.ts), the claims' own mail first -- keeps the
 * order emails (order-emails.ts), decides which claim each is about (match.ts), and moves those
 * claims along (progress.ts), logging every email it used on the claim's history, once. An inbox
 * that can't be read is recorded on itself and doesn't hold up the others.
 *
 * Claims on a retailer whose order emails aren't read (Premium Bandai: TRACKED_SITES) are left
 * out altogether: their sellers update them by hand.
 *
 * What it keeps from an email: the order number, what the order came to, carrier, tracking
 * number and link, the step, whether Target called it a preorder and when it's due, the date,
 * and the subject line in the history. Nothing else is stored, and the reader never asks the
 * server for any other mail.
 *
 * The buyer hears about it in one DM per claim batch and step, and the same way about a delay,
 * a new release date, or a preorder's card about to be charged. A cancellation the retailer
 * announces goes to the seller instead, who decides what happens to the claim.
 */

export const MAILBOX_BINDING = { entity: "seller_mailbox", field: "app_password" } as const;

/**
 * Inboxes one seller can connect. Enough for winning accounts spread over a few providers and
 * a catch-all domain or two; each one is a login on every read, all of them at once.
 */
export const MAX_SELLER_MAILBOXES = 10;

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

/** An inbox that couldn't be read, worded for its seller: "its password was refused". */
export type InboxFailure = { email: string; reason: string };

export type MailCheck =
  | {
      ok: true;
      read: number;
      updated: number;
      /** The seller's inboxes that couldn't be read this time; the rest were. For the seller's eyes. */
      failed: InboxFailure[];
    }
  | {
      ok: false;
      kind: "none" | "auth" | "mailbox" | "network" | "unreadable";
      /** Fit for anyone on the claim: it names no inbox. */
      error: string;
      failed?: InboxFailure[];
    };

export function refreshWaitMs(lastCheckedAt: Date | null, now = Date.now()): number {
  return lastCheckedAt ? Math.max(0, REFRESH_COOLDOWN_MS - (now - lastCheckedAt.getTime())) : 0;
}

/**
 * Whether a seller has an inbox connected, and when their inboxes were last read -- they're read
 * together, so the latest of them. Null: none connected.
 */
export async function lastReadOf(sellerId: string): Promise<{ at: Date | null } | null> {
  const rows = await prisma.sellerMailbox.findMany({ where: { sellerId }, select: { lastCheckedAt: true } });
  if (rows.length === 0) return null;
  const times = rows.map((r) => r.lastCheckedAt?.getTime() ?? 0).filter((t) => t > 0);
  return { at: times.length ? new Date(Math.max(...times)) : null };
}

const MAILBOX_SELECT = {
  id: true,
  email: true,
  appPasswordEnc: true,
  imapHost: true,
  imapPort: true,
  readThrough: true,
  refusedAt: true,
  waitUntil: true,
} as const;

type Mailbox = {
  id: string;
  email: string;
  appPasswordEnc: string;
  imapHost: string;
  imapPort: number;
  readThrough: string | null;
  refusedAt: Date | null;
  waitUntil: Date | null;
};

/** Whether a mailbox may be read now: not refused since its password was saved, not asked to wait. */
export function readable(mailbox: Pick<Mailbox, "refusedAt" | "waitUntil">, now: Date): boolean {
  return !mailbox.refusedAt && !(mailbox.waitUntil && mailbox.waitUntil > now);
}

const REFUSED = {
  kind: "auth",
  error: "The seller's mail app password stopped working.",
  reason: "its password was refused — enter it again with Change",
} as const;

const SLOWED = {
  kind: "network",
  error: "The seller's mail server asked us to slow down. It'll be read again in a few hours.",
  reason: "its mail server asked us to slow down — it's left alone for a few hours",
} as const;

/** The mailboxes a seller has connected, oldest first. */
export function sellerMailboxes(sellerId: string): Promise<Mailbox[]> {
  return prisma.sellerMailbox.findMany({
    where: { sellerId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: MAILBOX_SELECT,
  });
}

export type InboxRead =
  | { ok: true; mailbox: Mailbox; messages: FetchedMessage[]; marks: MailReadMarks | null }
  | {
      ok: false;
      mailbox: Mailbox;
      kind: "auth" | "mailbox" | "network" | "unreadable";
      /** For anyone: names no inbox. */
      error: string;
      /** For the seller, after the inbox's address. */
      reason: string;
    };

/**
 * One inbox -- and its spam folder -- read with its own login: from its own read marks when
 * `resume` is set, else the whole window. Never throws for a mail problem. A refused or
 * unreadable password is recorded on the mailbox, where its seller sees it; a read that worked
 * clears that. An unreachable server says nothing about the password, so nothing is recorded
 * against it; nor does a spam folder that couldn't be read this time, since the inbox was.
 *
 * A REFUSED PASSWORD IS NOT TRIED AGAIN -- not by the hourly sweep, a Check for updates or
 * Fetch orders -- until the seller saves one with Change: the same wrong password every hour is
 * what gets a mailbox locked. A server that asks us to slow down is left alone for six hours.
 */
export async function readSellerInbox(
  mailbox: Mailbox,
  now: Date,
  options: Omit<MailReadOptions, "host" | "port" | "user" | "password" | "resume"> & { resume: boolean },
): Promise<InboxRead> {
  if (mailbox.refusedAt) return { ok: false, mailbox, ...REFUSED };
  if (mailbox.waitUntil && mailbox.waitUntil > now) return { ok: false, mailbox, ...SLOWED };

  let password: string;
  try {
    password = decrypt(mailbox.appPasswordEnc, MAILBOX_BINDING);
  } catch {
    await prisma.sellerMailbox.update({
      where: { id: mailbox.id },
      data: { lastError: "The saved app password can't be read any more. Enter it again.", refusedAt: now },
    });
    return {
      ok: false,
      mailbox,
      kind: "unreadable",
      error: "The seller needs to enter their mail app password again.",
      reason: "its saved password can't be read any more — enter it again with Change",
    };
  }

  const { resume, ...read } = options;
  const result = await readRetailerMail({
    ...read,
    host: mailbox.imapHost,
    port: mailbox.imapPort,
    user: mailbox.email,
    password,
    resume: resume ? parseReadMarks(mailbox.readThrough) : null,
  });
  if (!result.ok) {
    // "Too many connections", "try again later": however it failed, a server saying that is left
    // alone, and its password isn't blamed.
    if (askedToWait(result.detail)) {
      console.warn(`marketplace mail asked to wait: ${mailbox.imapHost} — ${result.detail}`);
      await prisma.sellerMailbox.update({
        where: { id: mailbox.id },
        data: { waitUntil: new Date(now.getTime() + WAIT_AFTER_SLOW_DOWN_MS) },
      });
      return { ok: false, mailbox, ...SLOWED };
    }
    if (result.kind === "network") {
      // Host and reason only: no address, no password.
      console.warn(`marketplace mail unreachable: ${mailbox.imapHost} — ${result.detail}`);
      return {
        ok: false,
        mailbox,
        kind: "network",
        error: "Couldn't reach the seller's mail server. It'll try again within the hour.",
        reason: `couldn't reach ${mailbox.imapHost}`,
      };
    }
    await prisma.sellerMailbox.update({
      where: { id: mailbox.id },
      data: {
        lastError: result.detail || "The mail server refused the login.",
        ...(result.kind === "auth" ? { verifiedAt: null, refusedAt: now } : {}),
      },
    });
    return result.kind === "auth"
      ? { ok: false, mailbox, ...REFUSED }
      : { ok: false, mailbox, kind: "mailbox", error: "The seller's inbox wouldn't open.", reason: "its inbox wouldn't open" };
  }
  if (result.spamTrouble) {
    // The inbox was read; its spam folder waits for the next read. Host and reason only.
    console.warn(`marketplace mail spam folder unread: ${mailbox.imapHost} — ${result.spamTrouble}`);
  }
  await prisma.sellerMailbox.update({
    where: { id: mailbox.id },
    data: { lastError: null, verifiedAt: now, refusedAt: null, waitUntil: null },
  });
  return { ok: true, mailbox, messages: result.messages, marks: result.marks };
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
 * Read one seller's order emails, in every inbox they connected, and bring their open claims up
 * to date. Never throws for a mail problem -- each inbox's outcome is stored on it, and the
 * whole is returned: ok while any inbox could be read.
 */
export async function checkSellerMail(
  sellerId: string,
  options: { connect?: ByteConnect; now?: Date } = {},
): Promise<MailCheck> {
  const now = options.now ?? new Date();
  const mailboxes = await sellerMailboxes(sellerId);
  if (mailboxes.length === 0) return { ok: false, kind: "none", error: "The seller hasn't connected their order emails yet." };
  // Stamped first: the cooldown is on attempts, and a failed one still opened a connection. One
  // that's refused or asked us to wait isn't opened (readSellerInbox), so it isn't stamped.
  const opening = mailboxes.filter((m) => readable(m, now)).map((m) => m.id);
  if (opening.length > 0) {
    await prisma.sellerMailbox.updateMany({ where: { id: { in: opening } }, data: { lastCheckedAt: now } });
  }

  const claims = await prisma.marketClaim.findMany({
    where: { status: { in: [...OPEN] }, listing: { sellerId, siteKey: { in: [...TRACKED_SITES] } } },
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
  if (claims.length === 0) return { ok: true, read: 0, updated: 0, failed: [] };
  const ids = claims.map((c) => c.id);

  const oldest = Math.min(...claims.map((c) => c.createdAt.getTime()));
  const since = new Date(Math.max(oldest - 86_400_000, now.getTime() - LOOKBACK_CAP_MS));
  // Emails already on these claims' histories need no second download.
  const logged = await prisma.marketClaimEvent.findMany({
    where: { claimId: { in: ids }, source: "email" },
    select: { claimId: true, kind: true, at: true, emailMessageId: true },
  });
  const seen = new Set(logged.map((e) => e.emailMessageId).filter((id): id is string => Boolean(id)));

  // Every inbox at once: each is its own login, and most are their own server.
  const reads = await Promise.all(
    mailboxes.map((mailbox) =>
      readSellerInbox(mailbox, now, {
        since,
        senders: RETAILER_SEARCH_TERMS,
        resume: true,
        choose: (headers) => chooseEmails(headers, seen, claims),
        connect: options.connect,
      }),
    ),
  );
  const failed: InboxFailure[] = [];
  const done: Extract<InboxRead, { ok: true }>[] = [];
  for (const read of reads) {
    if (read.ok) done.push(read);
    else failed.push({ email: read.mailbox.email, reason: read.reason });
  }
  if (done.length === 0) {
    // Nothing was read. The first inbox's trouble speaks for the rest -- with one, it's the only.
    const first = reads[0] as Extract<InboxRead, { ok: false }>;
    return { ok: false, kind: first.kind, error: first.error, failed };
  }

  const emails: OrderEmail[] = [];
  // The same email can sit in two inboxes -- one forwarding into another: it counts once.
  const taken = new Set(seen);
  for (const read of done) {
    for (const message of read.messages) {
      const email = readOrderEmail(parseMail(message.raw), now);
      if (!email || taken.has(email.messageId)) continue;
      taken.add(email.messageId);
      emails.push(email);
    }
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
  // The seller's delivered and cancelled claims aren't followed any more, but their orders have
  // to be known: a late email about one would look like a new order for whoever is still waiting.
  const finished = await prisma.marketClaim.findMany({
    where: {
      status: { in: ["DELIVERED", "CANCELLED"] },
      listing: { sellerId, siteKey: { in: [...TRACKED_SITES] } },
    },
    select: { orderNumber: true, trackingNumber: true, listing: { select: { siteKey: true, accountEmail: true } } },
  });
  const { matches, notes } = matchOrderEmails(
    emails,
    matchable,
    finished.map(({ listing, ...numbers }) => ({ ...numbers, ...listing })),
  );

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
        orderTotalCents: email.totalCents,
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
  // Only now that what it read is written: each inbox's next read starts after it, in each folder.
  for (const read of done) {
    await prisma.sellerMailbox.update({ where: { id: read.mailbox.id }, data: { readThrough: formatReadMarks(read.marks) } });
  }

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

  return { ok: true, read: done.reduce((sum, read) => sum + read.messages.length, 0), updated, failed };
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
 * first next time. An inbox whose password was refused waits for a new one; one whose server
 * asked us to slow down waits its six hours.
 */
export async function sweepSellerMail(budgetMs: number, now = new Date()): Promise<{ checked: number; failed: number; skipped: number }> {
  const started = Date.now();
  const due = await prisma.sellerMailbox.findMany({
    where: {
      refusedAt: null,
      AND: [
        { OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: new Date(now.getTime() - SWEEP_EVERY_MS) } }] },
        { OR: [{ waitUntil: null }, { waitUntil: { lte: now } }] },
      ],
    },
    orderBy: [{ lastCheckedAt: { sort: "asc", nulls: "first" } }],
    select: { sellerId: true },
  });
  const sellers = [...new Set(due.map((m) => m.sellerId))];
  const withOpen = new Set(
    (
      await prisma.marketListing.findMany({
        where: {
          sellerId: { in: sellers },
          siteKey: { in: [...TRACKED_SITES] },
          claims: { some: { status: { in: [...OPEN] } } },
        },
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
