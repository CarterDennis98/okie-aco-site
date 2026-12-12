import "server-only";

import { createHash } from "node:crypto";
import { prisma } from "@/db/client";
import { getProductChoices, type ProductChoice } from "@/db/queries/marketplace";
import type { ByteConnect, MailHeaders } from "@/lib/marketplace/imap-read";
import { headerSummary, parseMail, type ParsedMail } from "@/lib/marketplace/mime";
import { readSellerInbox, sellerMailboxes } from "@/lib/marketplace/tracking";
import {
  matchWinProduct,
  mightBeWin,
  readWinEmail,
  WIN_SEARCH_TERMS,
  type WinEmail,
  type WinSiteKey,
} from "@/lib/marketplace/win-emails";

/**
 * Fetch orders: the seller's new wins, found in their own inboxes, for them to list in a few
 * clicks instead of typing each one in.
 *
 * Only when the seller presses it. It reads every inbox they connected, and its spam folder, the
 * same read-only way tracking does (imap-read.ts: EXAMINE, BODY.PEEK, nothing marked read): mail
 * from Target, Pokémon Center and Premium Bandai in the last WIN_LOOKBACK_DAYS, the newest first,
 * downloading only messages whose subject might be a win -- and keeps nothing. What it found goes back to the
 * seller's browser: the retailer, the winning account, the product it most likely is, how many,
 * when it has to be bought by, and the subject line, so the seller can tell. Only a win they then
 * list leaves a trace -- its listing, with a fingerprint of the email (winEmailKey) so it's shown
 * as listed next time, and can't be listed twice.
 */

/** How far back a win is looked for. Purchase windows run a day or three; a week and a bit covers a late look. */
export const WIN_LOOKBACK_DAYS = 10;
/** The newest this many retailer emails in each folder -- an inbox, then its spam -- are looked at, by their headers. */
const MAX_HEADERS = 1500;
/** And at most this many in each that might be wins are downloaded, newest first. */
const MAX_MESSAGES = 40;

export type FoundWin = {
  /** The email's fingerprint: what a listing made from it keeps. */
  key: string;
  siteKey: WinSiteKey;
  subject: string;
  /** ISO. */
  receivedAt: string;
  /** The inbox it was found in. */
  inbox: string;
  /** The winning account: who it was sent to. */
  account: string | null;
  /** Units: what the email says, else 1. */
  qty: number;
  qtyFromEmail: boolean;
  /** ISO; when the email says it has to be bought by. */
  expiresAt: string | null;
  expiresText: string | null;
  /** The listed product it most likely is, from the SKU list or Live Raffles. */
  product: Pick<ProductChoice, "name" | "setName" | "sku" | "url" | "imageUrl" | "priceCents"> | null;
  /** The product as the email names it, when no listed one matched. */
  productName: string | null;
  /** And the item number in its links, when it has one: Premium Bandai's, mostly, with no SKU list to match. */
  emailSku: string | null;
  /** What the seller charged last time for this product (or, failing that, on this retailer). */
  lastFeeCents: number | null;
  /** Already on the market, or was: listed from this email, or by hand for this account since it came. */
  listed: boolean;
};

export type WinSearch = {
  wins: FoundWin[];
  /** Every inbox, and why it couldn't be read when it couldn't. */
  inboxes: { email: string; reason: string | null }[];
};

/** A fingerprint of the email, to know it again: its Message-ID, or what it says when it has none. */
export function winEmailKey(win: Pick<WinEmail, "messageId" | "at" | "subject" | "account" | "siteKey">): string {
  const source = win.messageId ?? [win.siteKey, win.at.toISOString(), win.account ?? "", win.subject].join("\n");
  return createHash("sha256").update(source).digest("hex").slice(0, 32);
}

const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Newest first, so the download cap keeps the latest. */
function chooseWins(headers: MailHeaders[]): number[] {
  return headers
    .filter((header) => mightBeWin(headerSummary(header.block)))
    .map((header) => header.uid)
    .sort((a, b) => b - a);
}

/**
 * Look through a seller's inboxes for wins. Null when they have none connected. Never throws for
 * a mail problem: an inbox that can't be read is named in `inboxes` (and recorded on itself, as a
 * tracking read would), and the others are still read.
 */
export async function findSellerWins(
  sellerId: string,
  options: { connect?: ByteConnect; now?: Date; products?: ProductChoice[] } = {},
): Promise<WinSearch | null> {
  const now = options.now ?? new Date();
  const mailboxes = await sellerMailboxes(sellerId);
  if (mailboxes.length === 0) return null;
  const since = new Date(now.getTime() - WIN_LOOKBACK_DAYS * 86_400_000);

  const reads = await Promise.all(
    mailboxes.map((mailbox) =>
      readSellerInbox(mailbox, now, {
        since,
        senders: WIN_SEARCH_TERMS,
        resume: false,
        newest: true,
        maxHeaders: MAX_HEADERS,
        maxMessages: MAX_MESSAGES,
        choose: chooseWins,
        connect: options.connect,
      }),
    ),
  );

  // The same email can sit in two inboxes, one forwarding into the other: it's one win.
  const found = new Map<string, { win: WinEmail; inbox: string }>();
  for (const read of reads) {
    if (!read.ok) continue;
    for (const message of read.messages) {
      let mail: ParsedMail;
      try {
        mail = parseMail(message.raw);
      } catch {
        continue;
      }
      const win = readWinEmail(mail, now);
      if (!win || win.at.getTime() < since.getTime() - 86_400_000) continue;
      const key = winEmailKey(win);
      if (!found.has(key)) found.set(key, { win, inbox: read.mailbox.email });
    }
  }

  const keys = [...found.keys()];
  const accounts = [...new Set([...found.values()].map((f) => f.win.account).filter((a): a is string => Boolean(a)))];
  const [products, fromEmails, recent] = await Promise.all([
    options.products ?? getProductChoices(now),
    keys.length
      ? prisma.marketListing.findMany({ where: { sellerId, winEmailKey: { in: keys } }, select: { winEmailKey: true } })
      : Promise.resolve([]),
    // The seller's listings of the last while: wins listed by hand, and what they charged.
    prisma.marketListing.findMany({
      where: { sellerId, createdAt: { gt: new Date(now.getTime() - 60 * 86_400_000) } },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: { siteKey: true, name: true, sku: true, accountEmail: true, feeCents: true, createdAt: true },
    }),
  ]);
  const listedKeys = new Set(fromEmails.map((l) => l.winEmailKey));
  const mine = recent.filter((l) => l.accountEmail && accounts.includes(l.accountEmail.toLowerCase()));

  const wins: FoundWin[] = [];
  for (const [key, { win, inbox }] of found) {
    const product = matchWinProduct(win, products);
    const sameProduct = (l: { siteKey: string; sku: string | null; name: string }) =>
      l.siteKey === win.siteKey &&
      (product
        ? (product.sku && l.sku?.toLowerCase() === product.sku.toLowerCase()) || fold(l.name) === fold(product.name)
        : win.productName !== null && fold(l.name) === fold(win.productName));
    // Listed by hand: for this account, on this retailer, since the email came, and as this product.
    const byHand = mine.some(
      (l) => l.accountEmail?.toLowerCase() === win.account && l.createdAt.getTime() >= win.at.getTime() - 3_600_000 && sameProduct(l),
    );
    const lastFee = recent.find(sameProduct) ?? recent.find((l) => l.siteKey === win.siteKey);
    wins.push({
      key,
      siteKey: win.siteKey,
      subject: win.subject,
      receivedAt: win.at.toISOString(),
      inbox,
      account: win.account,
      qty: win.qty ?? 1,
      qtyFromEmail: win.qty !== null,
      expiresAt: win.expiresAt?.toISOString() ?? null,
      expiresText: win.expiresText,
      product: product
        ? {
            name: product.name,
            setName: product.setName,
            sku: product.sku,
            url: product.url,
            imageUrl: product.imageUrl,
            priceCents: product.priceCents,
          }
        : null,
      productName: product ? null : win.productName,
      emailSku: product ? null : (win.skus[0] ?? null),
      lastFeeCents: lastFee?.feeCents ?? null,
      listed: listedKeys.has(key) || byHand,
    });
  }
  wins.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));

  return {
    wins,
    inboxes: reads.map((read) => ({ email: read.mailbox.email, reason: read.ok ? null : read.reason })),
  };
}
