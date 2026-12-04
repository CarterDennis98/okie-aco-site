"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { requireMember, requireSeller } from "@/lib/auth/guard";
import { checkSellerMail, MAILBOX_BINDING, refreshWaitMs, type MailCheck } from "@/lib/marketplace/tracking";
import { encrypt } from "@/lib/vault/crypto";
import { discoverImapServer, resolveMailProvider } from "@/lib/vault/email-mx";
import { domainOf, EMAIL_PROVIDERS, parseImapServer, type EmailProvider } from "@/lib/vault/email-providers";
import { checkImapLogin } from "@/lib/vault/imap-check";

/**
 * A seller's order-tracking mailbox: connecting it, reading it now, disconnecting it -- and the
 * Refresh on a claim, which reads its seller's mailbox on the spot.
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
 * shouldn't be a way to guess at anybody's inbox. Per instance is enough for that.
 */
const attempts = new Map<string, number[]>();
const ATTEMPT_WINDOW_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;

function tooManyAttempts(sellerId: string, now = Date.now()): boolean {
  const recent = (attempts.get(sellerId) ?? []).filter((at) => now - at < ATTEMPT_WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS) {
    attempts.set(sellerId, recent);
    return true;
  }
  attempts.set(sellerId, [...recent, now]);
  return false;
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

export async function saveSellerMailbox(raw: unknown): Promise<MailboxResult> {
  const viewer = await requireSeller();
  const parsed = saveInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page." };
  const email = parsed.data.email.trim().toLowerCase();
  if (!z.email().safeParse(email).success) return { ok: false, error: "That isn't an email address." };

  const found = await mailServerFor(email, parsed.data.imapHost ?? "");
  if (!found.ok) return found;
  const { server } = found;
  const read = readPassword(parsed.data.appPassword, server);
  if (!read.ok) return read;
  const { password } = read;
  if (tooManyAttempts(viewer.discordUserId)) return { ok: false, error: "That's a lot of tries. Wait ten minutes." };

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

  const now = new Date();
  // One mailbox per seller: connecting another replaces it.
  await prisma.$transaction([
    prisma.sellerMailbox.deleteMany({ where: { sellerId: viewer.discordUserId } }),
    prisma.sellerMailbox.create({
      data: {
        sellerId: viewer.discordUserId,
        email,
        appPasswordEnc: encrypt(password, MAILBOX_BINDING),
        imapHost: server.host,
        imapPort: server.port,
        verifiedAt: now,
      },
    }),
  ]);
  revalidatePath(MARKET_PATH);
  return {
    ok: true,
    message: server.provider
      ? `Connected. Order emails in this ${server.provider.label} inbox are read every hour.`
      : `Connected to ${server.host}. Order emails in this inbox are read every hour.`,
  };
}

export async function removeSellerMailbox(): Promise<MailboxResult> {
  const viewer = await requireSeller();
  const { count } = await prisma.sellerMailbox.deleteMany({ where: { sellerId: viewer.discordUserId } });
  revalidatePath(MARKET_PATH);
  return count ? { ok: true, message: "Disconnected, and the app password is deleted." } : { ok: false, error: "Nothing was connected." };
}

function checkMessage(result: Extract<MailCheck, { ok: true }>): string {
  if (result.updated === 0) return "Read the order emails — nothing new.";
  return `Read the order emails — ${result.updated} update${result.updated === 1 ? "" : "s"}.`;
}

function waitMessage(waitMs: number): string {
  const minutes = Math.ceil(waitMs / 60_000);
  return `Just checked. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

/** The seller's "Check now", for all their claims. */
export async function checkMyMailbox(): Promise<MailboxResult> {
  const viewer = await requireSeller();
  const mailbox = await prisma.sellerMailbox.findFirst({ where: { sellerId: viewer.discordUserId }, select: { lastCheckedAt: true } });
  if (!mailbox) return { ok: false, error: "Connect your order emails first." };
  const waitMs = refreshWaitMs(mailbox.lastCheckedAt);
  if (waitMs > 0) return { ok: false, error: waitMessage(waitMs) };
  const result = await checkSellerMail(viewer.discordUserId);
  revalidatePath(MARKET_PATH, "layout");
  return result.ok ? { ok: true, message: checkMessage(result) } : { ok: false, error: result.error };
}

const refreshInput = z.object({ claimBatchId: z.uuid() }).strict();

/**
 * Refresh on a claim: read its seller's order emails now. Either side of the claim may, or a
 * full admin; it reads the seller's mailbox, so it shares one cooldown per mailbox.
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

  const mailbox = await prisma.sellerMailbox.findFirst({ where: { sellerId }, select: { lastCheckedAt: true } });
  if (!mailbox) {
    return { ok: false, error: "The seller hasn't connected their order emails, so updates come from them by hand." };
  }
  const waitMs = refreshWaitMs(mailbox.lastCheckedAt);
  if (waitMs > 0) return { ok: false, error: waitMessage(waitMs) };

  const result = await checkSellerMail(sellerId);
  revalidatePath(`${MARKET_PATH}/claims/${claimBatchId}`);
  return result.ok ? { ok: true, message: checkMessage(result) } : { ok: false, error: result.error };
}
