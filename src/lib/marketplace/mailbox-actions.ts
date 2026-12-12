"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { requireMember, requireSeller } from "@/lib/auth/guard";
import {
  checkSellerMail,
  lastReadOf,
  MAILBOX_BINDING,
  MAX_SELLER_MAILBOXES,
  refreshWaitMs,
  type InboxFailure,
  type MailCheck,
} from "@/lib/marketplace/tracking";
import { encrypt } from "@/lib/vault/crypto";
import { discoverImapServer, resolveMailProvider } from "@/lib/vault/email-mx";
import { domainOf, EMAIL_PROVIDERS, parseImapServer, type EmailProvider } from "@/lib/vault/email-providers";
import { checkImapLogin } from "@/lib/vault/imap-check";

/**
 * A seller's order-tracking inboxes: connecting one, changing its password, disconnecting it,
 * reading them all now ("Update tracking") -- and Check for updates on a claim, which reads its
 * seller's inboxes on the spot.
 *
 * A seller can connect up to MAX_SELLER_MAILBOXES, one per mail login: winning accounts are
 * often spread over a few providers and a catch-all domain. Connecting an address that's already
 * connected replaces its password (Change); any other is added beside the rest.
 *
 * The password is checked against the mail server before it's kept, and kept encrypted
 * (entity "seller_mailbox"); nothing ever shows it again. The server is one of our providers,
 * found from the address, or else the seller's own: the one they typed, or the one their
 * domain names in DNS. Either way every connection goes through the dial guard
 * (vault/imap-dial-guard.ts): public addresses only, port 993, a valid certificate.
 */

export type MailboxResult =
  | { ok: true; message: string }
  /** `needsServer`: we couldn't tell where the mail is, so the form asks for the IMAP server. */
  | { ok: false; error: string; needsServer?: boolean };

const MARKET_PATH = "/dashboard/marketplace";

const saveInput = z
  .object({ email: z.string().max(254), appPassword: z.string().max(200), imapHost: z.string().max(300).optional() })
  .strict();

/** The one port a seller's own server is read on: IMAP over TLS, all the readers speak. */
const OWN_SERVER_PORT = 993;

/** Where a mailbox is read: one of our providers, or (provider null) the seller's own server. */
type MailServer = { host: string; port: number; provider: EmailProvider | null };

/**
 * Tries per seller, on this server instance: the form opens a login to a mail server, and it
 * shouldn't be a way to guess at anybody's inbox. Per instance is enough for that. A login that
 * works is no guess, so it's handed back -- connecting several inboxes in a row isn't "a lot of
 * tries".
 */
const attempts = new Map<string, number[]>();
const ATTEMPT_WINDOW_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;

/** Records a try and says whether it's one too many; the try's own stamp comes back with it. */
function takeAttempt(sellerId: string, now = Date.now()): { refused: boolean; at: number } {
  const recent = (attempts.get(sellerId) ?? []).filter((at) => now - at < ATTEMPT_WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS) {
    attempts.set(sellerId, recent);
    return { refused: true, at: now };
  }
  attempts.set(sellerId, [...recent, now]);
  return { refused: false, at: now };
}

function giveBackAttempt(sellerId: string, at: number) {
  const recent = attempts.get(sellerId) ?? [];
  const index = recent.indexOf(at);
  if (index !== -1) attempts.set(sellerId, [...recent.slice(0, index), ...recent.slice(index + 1)]);
}

/**
 * Where to read this address: the server the seller typed; else the provider its domain or MX
 * records name; else the IMAP server its own DNS names (discoverImapServer); else ask for one.
 */
async function mailServerFor(
  email: string,
  typed: string,
): Promise<{ ok: true; server: MailServer } | Extract<MailboxResult, { ok: false }>> {
  if (typed.trim()) {
    const parsed = parseImapServer(typed);
    if (!parsed) {
      return { ok: false, needsServer: true, error: "That isn't a mail server's name. It looks like imap.example.com." };
    }
    if (parsed.port !== null && parsed.port !== OWN_SERVER_PORT) {
      return {
        ok: false,
        needsServer: true,
        error: `Only port ${OWN_SERVER_PORT} works here (IMAP over SSL/TLS). Leave the port off.`,
      };
    }
    const provider = EMAIL_PROVIDERS.find((p) => p.imapHost === parsed.host) ?? null;
    return { ok: true, server: { host: parsed.host, port: provider?.imapPort ?? OWN_SERVER_PORT, provider } };
  }

  const lookup = await resolveMailProvider(email);
  if (lookup.provider) {
    return { ok: true, server: { host: lookup.provider.imapHost, port: lookup.provider.imapPort, provider: lookup.provider } };
  }
  if (lookup.lookupFailed) return { ok: false, error: "Couldn't look up that address's mail server. Try again in a minute." };

  const domain = domainOf(email);
  const discovered = await discoverImapServer(domain);
  if (discovered) return { ok: true, server: { host: discovered, port: OWN_SERVER_PORT, provider: null } };
  return {
    ok: false,
    needsServer: true,
    error: lookup.mailHost
      ? `${domain}'s mail is handled by ${lookup.mailHost}, which isn't one of the providers we know. Add your IMAP server below — your mail host lists it, often as imap.${domain}.`
      : `We couldn't find ${domain}'s mail server. Add your IMAP server below — your mail host lists it.`,
  };
}

/**
 * The password as the server wants it. A provider's app password is letters it shows in groups
 * (Google's in fours), so spaces go; on a seller's own server a space may be part of it.
 * Printable ASCII either way: LOGIN sends it as a quoted string, which carries nothing else.
 */
function readPassword(typed: string, server: MailServer): { ok: true; password: string } | { ok: false; error: string } {
  if (server.provider) {
    const password = typed.replace(/\s+/g, "");
    if (password.length < 8 || !/^[\x21-\x7e]+$/.test(password)) {
      return { ok: false, error: "Paste the app password your email provider made for this — not your normal password." };
    }
    return { ok: true, password };
  }
  const password = typed.trim();
  if (!password || !/^[\x20-\x7e]+$/.test(password)) {
    return { ok: false, error: "Enter the mailbox's password. Only standard keyboard characters work here." };
  }
  return { ok: true, password };
}

/** Connecting an inbox, or -- for an address already connected -- replacing its password. */
export async function saveSellerMailbox(raw: unknown): Promise<MailboxResult> {
  const viewer = await requireSeller();
  const parsed = saveInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page." };
  const email = parsed.data.email.trim().toLowerCase();
  if (!z.email().safeParse(email).success) return { ok: false, error: "That isn't an email address." };

  const sellerId = viewer.discordUserId;
  const existing = await prisma.sellerMailbox.findUnique({
    where: { sellerId_email: { sellerId, email } },
    select: { id: true, imapHost: true },
  });
  if (!existing && (await prisma.sellerMailbox.count({ where: { sellerId } })) >= MAX_SELLER_MAILBOXES) {
    return { ok: false, error: `That's ${MAX_SELLER_MAILBOXES} inboxes already, the most you can connect. Disconnect one first.` };
  }

  const found = await mailServerFor(email, parsed.data.imapHost ?? "");
  if (!found.ok) return found;
  const { server } = found;
  const read = readPassword(parsed.data.appPassword, server);
  if (!read.ok) return read;
  const { password } = read;
  const attempt = takeAttempt(sellerId);
  if (attempt.refused) return { ok: false, error: "That's a lot of tries. Wait ten minutes." };

  const check = await checkImapLogin({ host: server.host, port: server.port, user: email, password });
  if (!check.ok) {
    if (check.kind === "auth") {
      const refused = server.provider ? `${server.provider.label} refused that app password.` : `${server.host} refused that password.`;
      return { ok: false, error: `${refused}${check.detail ? ` It said: ${check.detail}` : ""}` };
    }
    if (check.kind === "mailbox") return { ok: false, error: "Signed in, but the inbox wouldn't open." };
    if (server.provider) return { ok: false, error: "Couldn't reach the mail server. Try again in a minute." };
    // On their own server it's usually the name or the server itself, and the reason says which.
    return {
      ok: false,
      needsServer: true,
      error: `Couldn't connect to ${server.host} on port ${server.port}${check.detail ? ` — ${check.detail.replace(/\.$/, "")}` : ""}. Check the IMAP server with your mail host.`,
    };
  }
  giveBackAttempt(sellerId, attempt.at);

  const now = new Date();
  const login = {
    appPasswordEnc: encrypt(password, MAILBOX_BINDING),
    imapHost: server.host,
    imapPort: server.port,
    verifiedAt: now,
    lastError: null,
    // A password that just signed in: reads start again (tracking.ts holds off a refused one).
    refusedAt: null,
    waitUntil: null,
  };
  await prisma.sellerMailbox.upsert({
    where: { sellerId_email: { sellerId, email } },
    create: { sellerId, email, ...login },
    // Another server's UIDs mean nothing here: a moved inbox is read afresh. Same server, its
    // reads carry on from where they were.
    update: { ...login, ...(existing && existing.imapHost !== server.host ? { readThrough: null } : {}) },
  });
  revalidatePath(MARKET_PATH);
  // Its spam folder too: retailer mail often lands there (imap-read.ts).
  const where = server.provider ? `this ${server.provider.label} inbox and its spam folder` : "its inbox and spam folder";
  return {
    ok: true,
    message: `${existing ? "Updated" : "Connected"} ${email}${server.provider ? "" : ` on ${server.host}`}. Order emails in ${where} are read every hour.`,
  };
}

const removeInput = z.object({ id: z.uuid() }).strict();

/** Disconnecting one inbox: its password is deleted with it. */
export async function removeSellerMailbox(raw: unknown): Promise<MailboxResult> {
  const viewer = await requireSeller();
  const parsed = removeInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  // The seller's own id in the `where`: a guessed id matches nothing.
  const mailbox = await prisma.sellerMailbox.findFirst({
    where: { id: parsed.data.id, sellerId: viewer.discordUserId },
    select: { id: true, email: true },
  });
  if (!mailbox) return { ok: false, error: "That inbox isn't connected any more." };
  await prisma.sellerMailbox.deleteMany({ where: { id: mailbox.id, sellerId: viewer.discordUserId } });
  revalidatePath(MARKET_PATH);
  return { ok: true, message: `Disconnected ${mailbox.email}, and its password is deleted.` };
}

/** "seller@gmail.com (its password was refused); …" -- the inboxes a read couldn't open. */
function failureList(failed: InboxFailure[]): string {
  return failed.map((f) => `${f.email} (${f.reason})`).join("; ");
}

/** What a read found, said to the seller -- inboxes it couldn't open named, since they're theirs. */
function sellerMessage(result: MailCheck): MailboxResult {
  if (!result.ok) {
    if (result.failed?.length) {
      return { ok: false, error: `Couldn't read ${result.failed.length === 1 ? "your inbox" : "any of your inboxes"}: ${failureList(result.failed)}.` };
    }
    return { ok: false, error: result.error };
  }
  const found =
    result.updated === 0
      ? "Read the order emails — nothing new."
      : `Read the order emails — ${result.updated} update${result.updated === 1 ? "" : "s"}.`;
  if (result.failed.length === 0) return { ok: true, message: found };
  return { ok: true, message: `${found} Couldn't read ${failureList(result.failed)}.` };
}

/** The same, to someone else on the claim: no inbox named. */
function claimMessage(result: MailCheck): MailboxResult {
  if (!result.ok) return { ok: false, error: result.error };
  if (result.updated === 0) return { ok: true, message: "Read the order emails — nothing new." };
  return { ok: true, message: `Read the order emails — ${result.updated} update${result.updated === 1 ? "" : "s"}.` };
}

function waitMessage(waitMs: number): string {
  const minutes = Math.ceil(waitMs / 60_000);
  return `Just checked. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

/** The seller's "Update tracking", for all their claims, in all their inboxes. */
export async function checkMyMailbox(): Promise<MailboxResult> {
  const viewer = await requireSeller();
  const last = await lastReadOf(viewer.discordUserId);
  if (!last) return { ok: false, error: "Connect your order emails first." };
  const waitMs = refreshWaitMs(last.at);
  if (waitMs > 0) return { ok: false, error: waitMessage(waitMs) };
  const result = await checkSellerMail(viewer.discordUserId);
  revalidatePath(MARKET_PATH, "layout");
  return sellerMessage(result);
}

const refreshInput = z.object({ claimBatchId: z.uuid() }).strict();

/**
 * Check for updates on a claim: read its seller's order emails now. Either side of the claim
 * may, or a full admin; it reads the seller's inboxes, so it shares their one cooldown.
 */
export async function refreshClaimTracking(raw: unknown): Promise<MailboxResult> {
  const viewer = await requireMember();
  const parsed = refreshInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const { claimBatchId } = parsed.data;

  const claim = await prisma.marketClaim.findFirst({
    where: {
      batchId: claimBatchId,
      ...(viewer.isAdmin
        ? {}
        : { OR: [{ buyerId: viewer.discordUserId }, { listing: { sellerId: viewer.discordUserId } }] }),
    },
    select: { listing: { select: { sellerId: true } } },
  });
  if (!claim) return { ok: false, error: "That claim isn't yours to refresh." };
  const sellerId = claim.listing.sellerId;

  const last = await lastReadOf(sellerId);
  if (!last) {
    return { ok: false, error: "The seller hasn't connected their order emails, so updates come from them by hand." };
  }
  const waitMs = refreshWaitMs(last.at);
  if (waitMs > 0) return { ok: false, error: waitMessage(waitMs) };

  const result = await checkSellerMail(sellerId);
  revalidatePath(`${MARKET_PATH}/claims/${claimBatchId}`);
  return sellerId === viewer.discordUserId ? sellerMessage(result) : claimMessage(result);
}
