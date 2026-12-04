"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { requireMember, requireSeller } from "@/lib/auth/guard";
import { checkSellerMail, MAILBOX_BINDING, refreshWaitMs, type MailCheck } from "@/lib/marketplace/tracking";
import { encrypt } from "@/lib/vault/crypto";
import { resolveMailProvider } from "@/lib/vault/email-mx";
import { domainOf, EMAIL_PROVIDERS } from "@/lib/vault/email-providers";
import { checkImapLogin } from "@/lib/vault/imap-check";

/**
 * A seller's order-tracking mailbox: connecting it, reading it now, disconnecting it -- and the
 * Refresh on a claim, which reads its seller's mailbox on the spot.
 *
 * The app password is checked against the mail server before it's kept, and kept encrypted
 * (entity "seller_mailbox"); nothing ever shows it again. Its host comes from our own table of
 * providers, never from the form -- the reader refuses any other (imap-read.ts).
 */

export type MailboxResult = { ok: true; message: string } | { ok: false; error: string };

const MARKET_PATH = "/dashboard/marketplace";

const saveInput = z.object({ email: z.string().max(254), appPassword: z.string().max(200) }).strict();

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

export async function saveSellerMailbox(raw: unknown): Promise<MailboxResult> {
  const viewer = await requireSeller();
  const parsed = saveInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page." };
  const email = parsed.data.email.trim().toLowerCase();
  // Google shows app passwords in groups of four; the spaces aren't part of it.
  const password = parsed.data.appPassword.replace(/\s+/g, "");
  if (!z.email().safeParse(email).success) return { ok: false, error: "That isn't an email address." };
  if (password.length < 8 || !/^[\x21-\x7e]+$/.test(password)) {
    return { ok: false, error: "Paste the app password your email provider made for this — not your normal password." };
  }

  const lookup = await resolveMailProvider(email);
  const provider = lookup.provider;
  if (!provider) {
    return {
      ok: false,
      error: lookup.lookupFailed
        ? "Couldn't look up that address's mail server. Try again in a minute."
        : `We can't read ${domainOf(email) || "that address"}. App passwords work with ${EMAIL_PROVIDERS.map((p) => p.label).join(", ")}, including custom domains hosted on them.`,
    };
  }
  if (tooManyAttempts(viewer.discordUserId)) return { ok: false, error: "That's a lot of tries. Wait ten minutes." };

  const check = await checkImapLogin({ host: provider.imapHost, port: provider.imapPort, user: email, password });
  if (!check.ok) {
    if (check.kind === "auth") {
      return { ok: false, error: `${provider.label} refused that app password.${check.detail ? ` It said: ${check.detail}` : ""}` };
    }
    if (check.kind === "mailbox") return { ok: false, error: "Signed in, but the inbox wouldn't open." };
    return { ok: false, error: "Couldn't reach the mail server. Try again in a minute." };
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
        imapHost: provider.imapHost,
        imapPort: provider.imapPort,
        verifiedAt: now,
      },
    }),
  ]);
  revalidatePath(MARKET_PATH);
  return { ok: true, message: `Connected. Order emails in this ${provider.label} inbox are read every hour.` };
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
