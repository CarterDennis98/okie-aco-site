import "server-only";

import { prisma } from "@/db/client";
import { Prisma } from "@/generated/prisma/client";
import { sendRecordedDm } from "@/lib/discord/dm";
import { siteUrl } from "@/lib/discord/webhook";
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
} from "@/lib/marketplace/imap-read";
import { headerSummary, parseMail } from "@/lib/marketplace/mime";
import {
  normalizeOrderNumber,
  orderEndingIn,
  orderNumbersIn,
  readOrderEmail,
  retailerOf,
  RETAILER_SEARCH_TERMS,
  TRACKED_SITES,
  tracksOrderEmails,
  worthReading,
  type OrderEmail,
  type OrderEmailKind,
} from "@/lib/marketplace/order-emails";
import { productLabel } from "@/lib/normalize";
import { orderUpdatesDm, type OrderNews } from "@/lib/orders/messages";
import {
  applyOrderEmail,
  carrierName,
  trackingHref,
  type OrderNewsKind,
  type OrderState,
  type OrderStepName,
} from "@/lib/orders/progress";
import { siteKey, siteStyle } from "@/lib/sites";
import { decrypt } from "@/lib/vault/crypto";

/**
 * Following a member's ACO orders through their own mailboxes.
 *
 * WHICH ORDERS: their Target and Pokémon Center checkouts -- the two retailers whose order emails
 * are read (marketplace/order-emails.ts) -- that came with an order number from the bot, placed
 * in the last 45 days (a preorder, 180), and not yet delivered or cancelled.
 *
 * WHICH MAILBOXES: the ones their Target and Pokémon Center logins land in -- the login's own app
 * password, or the mailbox it forwards into (db/queries/email-coverage.ts's rule). Only the
 * member's own.
 *
 * HOW: the Marketplace's reader (imap-read.ts), read-only, inbox then spam folder, each from
 * where the last read stopped, Target's and Pokémon Center's mail only. A Target email names its
 * order in the subject, so only the ones naming one of these orders are downloaded; Pokémon
 * Center's don't, so its order emails are. An email is matched to a checkout by its order number
 * (or, for a delivery notice, the tracking number an earlier email gave), and moves that order
 * along (progress.ts) -- once: each email used is recorded against the order.
 *
 * WHEN: every three hours while a mailbox has an order on its way, from the bot's tick, but not
 * within half an hour of one of the member's checkouts, while their bots may be reading codes
 * from the same mailbox; and when the member presses Check for updates. On for every member
 * until they switch it off.
 *
 * GENTLY: a login refused is not tried again until a new password is saved (or a Test passes),
 * and is shown where the member manages that mailbox -- a password tried every few hours is what
 * gets a mailbox locked. A server that asks us to slow down is left alone for six hours.
 *
 * THE DM: one per check that found news -- shipped, delivered, running late, a new release date
 * -- listing every order it's about. Never for a mailbox's first read (that's weeks of old news),
 * nor for an email more than three days old.
 */

/** Three hours between reads of a mailbox, less a little so a slow tick doesn't skip one. */
export const ORDERS_EVERY_MS = 3 * 3_600_000 - 5 * 60_000;
/** How soon Check for updates may be pressed again. */
export const ORDERS_REFRESH_COOLDOWN_MS = 5 * 60_000;
/** No automatic read this soon after one of the member's checkouts. */
const AFTER_CHECKOUT_MS = 30 * 60_000;
const LOOKBACK_MS = 45 * 86_400_000;
const PREORDER_LOOKBACK_MS = 180 * 86_400_000;
/** An email older than this is history, not news: it moves the order but sends no DM. */
const NEWS_MAX_AGE_MS = 3 * 86_400_000;
/** A Check for updates leaves a mailbox alone that another read started on this recently. */
const IN_PROGRESS_MS = 60_000;

const CREDENTIAL_BINDING = { entity: "email_credential", field: "app_password" } as const;
export const ORDERS_PATH = "/dashboard#orders";

const REASONS = {
  refused: "its app password was refused — save a new one on your Profiles page",
  unreadable: "its saved app password can't be read any more — save it again on your Profiles page",
  wait: "its mail server asked us to slow down — it's left alone for a few hours",
  unreachable: "its mail server couldn't be reached — it'll be tried again later",
  closed: "its inbox wouldn't open — it'll be tried again later",
} as const;

export type MailboxTrouble = { email: string; reason: string };

export type OrdersCheck =
  | {
      ok: true;
      mailboxes: number;
      emails: number;
      updated: number;
      told: boolean;
      trouble: MailboxTrouble[];
    }
  | {
      ok: false;
      kind: "off" | "nothing" | "none" | "trouble";
      error: string;
      trouble: MailboxTrouble[];
    };

type TrackedCheckout = {
  id: string;
  orderId: string;
  siteKey: string;
  site: string | null;
  occurredAt: Date;
  quantity: number;
  product: string;
  profileName: string | null;
  order: OrderState | null;
};

const ORDER_SELECT = {
  step: true,
  stepAt: true,
  latestKind: true,
  latestAt: true,
  preorder: true,
  estimate: true,
  carrier: true,
  trackingNumber: true,
  trackingUrl: true,
} as const;

type OrderRow = Prisma.CheckoutOrderGetPayload<{ select: typeof ORDER_SELECT }>;

function stateOf(row: OrderRow | null): OrderState | null {
  return row
    ? { ...row, step: row.step as OrderStepName, latestKind: row.latestKind as OrderEmailKind }
    : null;
}

/**
 * A checkout still worth following: with an order number, placed in the last 45 days (a
 * preorder, 180), and not yet delivered or cancelled. The retailer is checked after, by siteKey:
 * the column holds each bot's own spelling of it.
 */
export function openWhere(now: Date): Prisma.CheckoutWhereInput {
  return {
    orderId: { not: null },
    OR: [
      {
        occurredAt: { gte: new Date(now.getTime() - LOOKBACK_MS) },
        OR: [{ order: { is: null } }, { order: { is: { step: { in: ["ORDERED", "SHIPPED"] } } } }],
      },
      {
        occurredAt: { gte: new Date(now.getTime() - PREORDER_LOOKBACK_MS) },
        order: { is: { step: "ORDERED", preorder: true } },
      },
    ],
  };
}

/** A member's open orders on the retailers whose emails are read. */
async function openCheckouts(memberId: string, now: Date): Promise<TrackedCheckout[]> {
  const rows = await prisma.checkout.findMany({
    where: { ...openWhere(now), profile: { is: { discordUserId: memberId } } },
    select: {
      id: true,
      orderId: true,
      site: true,
      occurredAt: true,
      quantity: true,
      productRaw: true,
      profileRaw: true,
      item: { select: { label: true } },
      profile: { select: { discordUserId: true, displayName: true } },
      order: { select: ORDER_SELECT },
    },
  });
  return rows.flatMap((row) => {
    const key = siteKey(row.site);
    if (!tracksOrderEmails(key) || !row.orderId) return [];
    return [
      {
        id: row.id,
        orderId: row.orderId,
        siteKey: key,
        site: row.site,
        occurredAt: row.occurredAt,
        quantity: row.quantity,
        product: productLabel(row.item?.label ?? row.productRaw ?? "an item"),
        profileName: row.profileRaw ?? row.profile?.displayName ?? null,
        order: stateOf(row.order),
      },
    ];
  });
}

const MAILBOX_SELECT = {
  id: true,
  discordUserId: true,
  email: true,
  appPasswordEnc: true,
  imapHost: true,
  imapPort: true,
  ordersReadThrough: true,
  ordersCheckedAt: true,
  ordersRefusedAt: true,
  ordersWaitUntil: true,
} as const;

type MailboxRow = Prisma.EmailCredentialGetPayload<{ select: typeof MAILBOX_SELECT }>;
type Mailbox = MailboxRow & { imapHost: string; imapPort: number };

function reachable(row: MailboxRow): row is Mailbox {
  return Boolean(row.imapHost && row.imapPort);
}

/**
 * Each member's mailboxes that their Target and Pokémon Center logins land in: the login's own
 * app password first, else the mailbox it forwards into, as email-coverage.ts decides it. Only a
 * mailbox of the member's own, and only one we know the server of.
 */
export async function trackedMailboxes(memberIds: string[]): Promise<Map<string, Mailbox[]>> {
  const [accounts, credentials, aliases] = await Promise.all([
    prisma.vaultAccount.findMany({
      where: { discordUserId: { in: memberIds }, siteKey: { in: [...TRACKED_SITES] } },
      select: { discordUserId: true, email: true },
    }),
    prisma.emailCredential.findMany({
      where: { discordUserId: { in: memberIds } },
      select: MAILBOX_SELECT,
    }),
    prisma.emailAlias.findMany({
      where: { discordUserId: { in: memberIds } },
      select: { discordUserId: true, email: true, credentialId: true },
    }),
  ]);
  const own = new Map(credentials.map((c) => [`${c.discordUserId}|${c.email.toLowerCase()}`, c]));
  const byId = new Map(credentials.map((c) => [c.id, c]));
  const forwards = new Map(
    aliases.map((a) => [`${a.discordUserId}|${a.email.toLowerCase()}`, a.credentialId]),
  );

  const result = new Map<string, Mailbox[]>();
  for (const account of accounts) {
    const key = `${account.discordUserId}|${account.email.toLowerCase()}`;
    const credential = own.get(key) ?? byId.get(forwards.get(key) ?? "");
    if (!credential || credential.discordUserId !== account.discordUserId || !reachable(credential))
      continue;
    const list = result.get(account.discordUserId) ?? [];
    if (!list.some((m) => m.id === credential.id)) list.push(credential);
    result.set(account.discordUserId, list);
  }
  return result;
}

/**
 * Which emails to download, from their headers: a Target email only when its subject names one
 * of these open orders (every Target order email names its order there -- by its last four
 * digits in a delay notice), or when it's an order email whose subject names none; a Pokémon
 * Center order email always, since its subjects never name one. Those naming an order first.
 */
function chooseOrderEmails(
  headers: MailHeaders[],
  seen: Set<string>,
  targetOrders: Set<string>,
): number[] {
  const first: number[] = [];
  const then: number[] = [];
  for (const header of [...headers].sort((a, b) => a.uid - b.uid)) {
    const summary = headerSummary(header.block);
    if (summary.messageId && seen.has(summary.messageId)) continue;
    if (!worthReading(summary)) continue;
    if (retailerOf(summary.fromAddress) === "target") {
      const numbers = orderNumbersIn("target", summary.subject).map(normalizeOrderNumber);
      const ending = orderEndingIn(summary.subject);
      if (numbers.length > 0) {
        if (numbers.some((n) => targetOrders.has(n))) first.push(header.uid);
      } else if (ending !== null) {
        if ([...targetOrders].some((order) => order.endsWith(ending))) first.push(header.uid);
      } else {
        then.push(header.uid);
      }
      continue;
    }
    then.push(header.uid);
  }
  return [...first, ...then];
}

type MailboxRead =
  | {
      ok: true;
      mailbox: Mailbox;
      first: boolean;
      messages: FetchedMessage[];
      marks: MailReadMarks | null;
    }
  | { ok: false; mailbox: Mailbox; reason: string };

/**
 * One mailbox, inbox and spam folder, from its own marks. Never throws for a mail problem: what
 * went wrong is recorded on the mailbox (refused, or asked to wait) and returned as a reason the
 * member can act on. A refused login is also recorded where the member manages the mailbox, as
 * its Test button would -- their bots can't read its codes either.
 */
async function readMailbox(
  mailbox: Mailbox,
  since: Date,
  choose: (headers: MailHeaders[]) => number[],
  now: Date,
  connect?: ByteConnect,
): Promise<MailboxRead> {
  let password: string;
  try {
    password = decrypt(mailbox.appPasswordEnc, CREDENTIAL_BINDING);
  } catch {
    await prisma.emailCredential.update({
      where: { id: mailbox.id },
      data: { ordersRefusedAt: now },
    });
    return { ok: false, mailbox, reason: REASONS.unreadable };
  }

  const resume = parseReadMarks(mailbox.ordersReadThrough);
  const result = await readRetailerMail({
    host: mailbox.imapHost,
    port: mailbox.imapPort,
    user: mailbox.email,
    password,
    since,
    senders: RETAILER_SEARCH_TERMS,
    resume,
    choose,
    connect,
  });
  if (!result.ok) {
    if (askedToWait(result.detail)) {
      await prisma.emailCredential.update({
        where: { id: mailbox.id },
        data: { ordersWaitUntil: new Date(now.getTime() + WAIT_AFTER_SLOW_DOWN_MS) },
      });
      return { ok: false, mailbox, reason: REASONS.wait };
    }
    if (result.kind === "auth") {
      // As the Profiles page's Test records a refusal: "Last check failed — re-enter the app
      // password · checked 5 minutes ago", with the server's own words on hover.
      await prisma.emailCredential.update({
        where: { id: mailbox.id },
        data: {
          ordersRefusedAt: now,
          verifiedAt: null,
          lastError: result.detail || "The mail server refused the login.",
          lastCheckedAt: now,
        },
      });
      return { ok: false, mailbox, reason: REASONS.refused };
    }
    // Host and reason only: no address, no password.
    console.warn(
      `order tracking: ${result.kind === "network" ? "unreachable" : "unreadable"}: ${mailbox.imapHost} — ${result.detail}`,
    );
    return {
      ok: false,
      mailbox,
      reason: result.kind === "network" ? REASONS.unreachable : REASONS.closed,
    };
  }
  if (result.spamTrouble)
    console.warn(`order tracking: spam folder unread: ${mailbox.imapHost} — ${result.spamTrouble}`);
  return {
    ok: true,
    mailbox,
    first: resume === null,
    messages: result.messages,
    marks: result.marks,
  };
}

/** One email on one order, once: null when it was already used, here or by a check running alongside. */
async function applyEmail(checkoutId: string, email: OrderEmail) {
  const facts = {
    kind: email.kind,
    at: email.at,
    preorder: email.preorder,
    estimate: email.estimate,
    tracking: email.tracking.find((t) => t.number) ?? email.tracking[0] ?? null,
  };
  try {
    return await prisma.$transaction(async (tx) => {
      const used = await tx.checkoutOrderEmail.findUnique({
        where: { checkoutId_messageId: { checkoutId, messageId: email.messageId } },
        select: { id: true },
      });
      if (used) return null;
      const current = stateOf(
        await tx.checkoutOrder.findUnique({ where: { checkoutId }, select: ORDER_SELECT }),
      );
      const { next, moved, news } = applyOrderEmail(current, facts);
      await tx.checkoutOrder.upsert({
        where: { checkoutId },
        create: { checkoutId, ...next },
        update: next,
      });
      await tx.checkoutOrderEmail.create({
        data: { checkoutId, messageId: email.messageId, kind: email.kind, at: email.at },
      });
      return { next, moved, news };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return null;
    throw error;
  }
}

/** Whether a piece of news still says something true of where the order ended up. */
function stillNews(kind: OrderNewsKind, step: OrderStepName): boolean {
  if (kind === "shipped") return step === "SHIPPED";
  if (kind === "delivered") return step === "DELIVERED";
  return step === "ORDERED";
}

/**
 * Read one member's mailboxes and bring their open orders up to date. `auto` is the tick's: only
 * the mailboxes due. `manual` is Check for updates: every one that isn't refused, waiting, or
 * being read right now. Never throws for a mail problem.
 */
export async function checkMemberOrders(
  memberId: string,
  options: { mode: "auto" | "manual"; now?: Date; connect?: ByteConnect },
): Promise<OrdersCheck> {
  const now = options.now ?? new Date();
  const member = await prisma.discordMember.findUnique({
    where: { discordUserId: memberId },
    select: { orderTrackingOffAt: true },
  });
  if (!member || member.orderTrackingOffAt) {
    return { ok: false, kind: "off", error: "Order tracking is switched off.", trouble: [] };
  }

  const checkouts = await openCheckouts(memberId, now);
  if (checkouts.length === 0) {
    return {
      ok: false,
      kind: "nothing",
      error:
        "None of your Target or Pokémon Center orders from the last 45 days is still on its way.",
      trouble: [],
    };
  }
  const mailboxes = (await trackedMailboxes([memberId])).get(memberId) ?? [];
  if (mailboxes.length === 0) {
    return {
      ok: false,
      kind: "none",
      error:
        "None of the emails your Target and Pokémon Center logins use has an app password on your Profiles page, so their orders can't be followed.",
      trouble: [],
    };
  }

  const trouble: MailboxTrouble[] = [];
  const toRead: Mailbox[] = [];
  const due = new Date(
    now.getTime() - (options.mode === "auto" ? ORDERS_EVERY_MS : IN_PROGRESS_MS),
  );
  for (const mailbox of mailboxes) {
    if (mailbox.ordersRefusedAt) {
      trouble.push({ email: mailbox.email, reason: REASONS.refused });
      continue;
    }
    if (mailbox.ordersWaitUntil && mailbox.ordersWaitUntil > now) {
      trouble.push({ email: mailbox.email, reason: REASONS.wait });
      continue;
    }
    // Claimed with a conditional stamp, so two checks at once never both read a mailbox.
    const claimed = await prisma.emailCredential.updateMany({
      where: { id: mailbox.id, OR: [{ ordersCheckedAt: null }, { ordersCheckedAt: { lt: due } }] },
      data: { ordersCheckedAt: now },
    });
    if (claimed.count === 1) toRead.push(mailbox);
  }
  if (toRead.length === 0) {
    return trouble.length > 0 && options.mode === "manual"
      ? {
          ok: false,
          kind: "trouble",
          error: "None of your order mailboxes could be read just now.",
          trouble,
        }
      : { ok: true, mailboxes: 0, emails: 0, updated: 0, told: false, trouble };
  }

  const oldest = Math.min(...checkouts.map((c) => c.occurredAt.getTime()));
  const since = new Date(Math.max(oldest - 86_400_000, now.getTime() - LOOKBACK_MS));
  const used = await prisma.checkoutOrderEmail.findMany({
    where: { checkoutId: { in: checkouts.map((c) => c.id) } },
    select: { messageId: true },
  });
  const seen = new Set(used.map((u) => u.messageId));
  const targetOrders = new Set(
    checkouts.filter((c) => c.siteKey === "target").map((c) => normalizeOrderNumber(c.orderId)),
  );

  const reads = await Promise.all(
    toRead.map((mailbox) =>
      readMailbox(
        mailbox,
        since,
        (headers) => chooseOrderEmails(headers, seen, targetOrders),
        now,
        options.connect,
      ),
    ),
  );
  const done: Extract<MailboxRead, { ok: true }>[] = [];
  for (const read of reads) {
    if (read.ok) done.push(read);
    else trouble.push({ email: read.mailbox.email, reason: read.reason });
  }
  if (done.length === 0) {
    return {
      ok: false,
      kind: "trouble",
      error: "None of your order mailboxes could be read just now.",
      trouble,
    };
  }

  // Each email once -- one forwarded into two mailboxes counts once -- oldest first, with
  // whether its mailbox had been read before (a first read is all history).
  const emails: { email: OrderEmail; fresh: boolean }[] = [];
  const taken = new Set(seen);
  for (const read of done) {
    for (const message of read.messages) {
      const email = readOrderEmail(parseMail(message.raw), now);
      if (!email || taken.has(email.messageId)) continue;
      taken.add(email.messageId);
      emails.push({ email, fresh: !read.first });
    }
  }
  emails.sort((a, b) => a.email.at.getTime() - b.email.at.getTime());

  const index = (map: Map<string, TrackedCheckout[]>, key: string, checkout: TrackedCheckout) => {
    const list = map.get(key) ?? [];
    if (!list.includes(checkout)) list.push(checkout);
    map.set(key, list);
  };
  const byOrder = new Map<string, TrackedCheckout[]>();
  const byTracking = new Map<string, TrackedCheckout[]>();
  for (const checkout of checkouts) {
    index(byOrder, `${checkout.siteKey}|${normalizeOrderNumber(checkout.orderId)}`, checkout);
    if (checkout.order?.trackingNumber) {
      index(
        byTracking,
        `${checkout.siteKey}|${normalizeOrderNumber(checkout.order.trackingNumber)}`,
        checkout,
      );
    }
  }

  const states = new Map(checkouts.map((c) => [c.id, c.order]));
  const news = new Map<string, OrderNewsKind>();
  let updated = 0;
  for (const { email, fresh } of emails) {
    const matched = new Set<TrackedCheckout>();
    for (const number of email.orderNumbers) {
      for (const checkout of byOrder.get(`${email.siteKey}|${normalizeOrderNumber(number)}`) ?? [])
        matched.add(checkout);
    }
    // A delivery notice may carry only the tracking number an earlier email gave.
    if (matched.size === 0) {
      for (const tracking of email.tracking) {
        if (!tracking.number) continue;
        for (const checkout of byTracking.get(
          `${email.siteKey}|${normalizeOrderNumber(tracking.number)}`,
        ) ?? []) {
          matched.add(checkout);
        }
      }
    }
    for (const checkout of matched) {
      const applied = await applyEmail(checkout.id, email);
      if (!applied) continue;
      updated++;
      states.set(checkout.id, applied.next);
      if (applied.next.trackingNumber) {
        index(
          byTracking,
          `${checkout.siteKey}|${normalizeOrderNumber(applied.next.trackingNumber)}`,
          checkout,
        );
      }
      if (applied.news && fresh && email.at.getTime() >= now.getTime() - NEWS_MAX_AGE_MS)
        news.set(checkout.id, applied.news);
    }
  }

  // Only now that what it read is written: each mailbox's next read starts after it.
  for (const read of done) {
    await prisma.emailCredential.update({
      where: { id: read.mailbox.id },
      data: {
        ordersWaitUntil: null,
        ...(read.marks ? { ordersReadThrough: formatReadMarks(read.marks) } : {}),
      },
    });
  }

  const byId = new Map(checkouts.map((c) => [c.id, c]));
  const items: OrderNews[] = [];
  for (const checkout of checkouts) {
    const kind = news.get(checkout.id);
    const state = states.get(checkout.id);
    if (!kind || !state || !stillNews(kind, state.step)) continue;
    const row = byId.get(checkout.id)!;
    items.push({
      kind,
      product: row.product,
      quantity: row.quantity,
      siteLabel: siteStyle(row.site).label,
      profileName: row.profileName,
      carrier: carrierName(state),
      trackingNumber: state.trackingNumber,
      link: trackingHref(state),
      estimate: state.estimate,
    });
  }
  if (items.length > 0) {
    await sendRecordedDm({
      recipientId: memberId,
      kind: "order_updates",
      entityId: memberId,
      content: orderUpdatesDm({ news: items, url: siteUrl(ORDERS_PATH) }),
    });
  }

  return {
    ok: true,
    mailboxes: done.length,
    emails: emails.length,
    updated,
    told: items.length > 0,
    trouble,
  };
}

/** Members read at once by the tick: each is their own mailboxes, mostly on different servers. */
const SWEEP_CONCURRENCY = 3;

/**
 * The tick's pass: every member with an order on its way whose mailboxes are due, least
 * recently read first, until the time budget runs out -- whoever's left goes first next time.
 * Skipped: members who switched it off, and anyone with a checkout in the last half hour.
 */
export async function sweepMemberOrders(
  budgetMs: number,
  now = new Date(),
  connect?: ByteConnect,
): Promise<{ checked: number; failed: number; skipped: number }> {
  const started = Date.now();
  if (budgetMs <= 0) return { checked: 0, failed: 0, skipped: 0 };
  // Who has an order on its way: two columns a row, every tick, so it stays cheap.
  const open = await prisma.checkout.findMany({
    where: { ...openWhere(now), profile: { is: { discordUserId: { not: null } } } },
    select: { site: true, profile: { select: { discordUserId: true } } },
  });
  const memberIds = [
    ...new Set(
      open.flatMap((row) =>
        tracksOrderEmails(siteKey(row.site)) && row.profile?.discordUserId
          ? [row.profile.discordUserId]
          : [],
      ),
    ),
  ];
  if (memberIds.length === 0) return { checked: 0, failed: 0, skipped: 0 };

  const [off, recent] = await Promise.all([
    prisma.discordMember.findMany({
      where: { discordUserId: { in: memberIds }, orderTrackingOffAt: { not: null } },
      select: { discordUserId: true },
    }),
    prisma.checkout.findMany({
      where: {
        occurredAt: { gte: new Date(now.getTime() - AFTER_CHECKOUT_MS) },
        profile: { is: { discordUserId: { in: memberIds } } },
      },
      select: { profile: { select: { discordUserId: true } } },
    }),
  ]);
  const skip = new Set([
    ...off.map((m) => m.discordUserId),
    ...recent.map((c) => c.profile?.discordUserId).filter((id): id is string => Boolean(id)),
  ]);
  const candidates = memberIds.filter((id) => !skip.has(id));
  if (candidates.length === 0) return { checked: 0, failed: 0, skipped: 0 };

  const mailboxes = await trackedMailboxes(candidates);
  const dueBefore = now.getTime() - ORDERS_EVERY_MS;
  const due = candidates
    .map((id) => ({
      id,
      boxes: (mailboxes.get(id) ?? []).filter(
        (m) =>
          !m.ordersRefusedAt &&
          !(m.ordersWaitUntil && m.ordersWaitUntil > now) &&
          (!m.ordersCheckedAt || m.ordersCheckedAt.getTime() < dueBefore),
      ),
    }))
    .filter((member) => member.boxes.length > 0)
    .map((member) => ({
      id: member.id,
      last: Math.min(...member.boxes.map((m) => m.ordersCheckedAt?.getTime() ?? 0)),
    }))
    .sort((a, b) => a.last - b.last);

  const tally = { checked: 0, failed: 0, skipped: 0 };
  let next = 0;
  const worker = async () => {
    while (next < due.length) {
      const member = due[next++];
      if (Date.now() - started > budgetMs) {
        tally.skipped++;
        continue;
      }
      try {
        // The clock moves on while the sweep runs: each member's read is stamped when it starts.
        const at = new Date(now.getTime() + (Date.now() - started));
        const result = await checkMemberOrders(member.id, { mode: "auto", now: at, connect });
        if (result.ok) tally.checked++;
        else tally.failed++;
      } catch (error) {
        // One member's trouble never stops the rest.
        console.error(`order tracking: member check failed: ${(error as Error).message}`);
        tally.failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(SWEEP_CONCURRENCY, due.length) }, worker));
  return tally;
}
