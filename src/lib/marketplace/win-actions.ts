"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { getStaffPayment } from "@/db/queries/staff";
import { requireSeller } from "@/lib/auth/guard";
import { MAX_LISTINGS_PER_POST, parseListingTerms, type ListingTerms } from "@/lib/marketplace/listing-input";
import { announceListing, listingFieldsInput } from "@/lib/marketplace/listing-post";
import { findSellerWins, WIN_LOOKBACK_DAYS, type FoundWin } from "@/lib/marketplace/win-finder";
import { hasConfirmedPaymentInfo, STAFF_PAYMENT_MISSING } from "@/lib/staff/payment";

/**
 * Fetch orders, the seller's side: look through their inboxes for new wins (win-finder.ts), then
 * list the ones they pick -- each product's wins one batch, each win its own listing carrying its
 * winning account, exactly as if typed into List wins with one email per line.
 *
 * The seller's own id is on every read and write, like the rest of the Selling tab; what they
 * send back is checked the way List wins checks it (listing-input.ts), so a crafted request can
 * list nothing List wins couldn't.
 */

const MARKET_PATH = "/dashboard/marketplace";

export type FetchWinsResult =
  /** `days`: how far back it looked, for the dialog to say. */
  | { ok: true; wins: FoundWin[]; inboxes: { email: string; reason: string | null }[]; days: number }
  | { ok: false; error: string };

/** One look per seller this often, on this server instance: each one is a login to every inbox. */
const FETCH_GAP_MS = 20_000;
const lastFetch = new Map<string, number>();

export async function fetchSellerWins(): Promise<FetchWinsResult> {
  const viewer = await requireSeller();
  const now = Date.now();
  const last = lastFetch.get(viewer.discordUserId) ?? 0;
  if (now - last < FETCH_GAP_MS) {
    return { ok: false, error: `Just looked. Try again in ${Math.ceil((FETCH_GAP_MS - (now - last)) / 1000)} seconds.` };
  }
  lastFetch.set(viewer.discordUserId, now);

  const search = await findSellerWins(viewer.discordUserId);
  if (!search) return { ok: false, error: "Connect the inboxes your wins land in first — it's just above." };
  if (search.inboxes.every((inbox) => inbox.reason)) {
    // Nothing read. The panel shows each inbox's trouble once the page refreshes.
    revalidatePath(MARKET_PATH);
    return {
      ok: false,
      error: `Couldn't read ${search.inboxes.length === 1 ? "your inbox" : "any of your inboxes"}: ${search.inboxes
        .map((inbox) => `${inbox.email} (${inbox.reason})`)
        .join("; ")}.`,
    };
  }
  return { ok: true, wins: search.wins, inboxes: search.inboxes, days: WIN_LOOKBACK_DAYS };
}

const listInput = z
  .object({
    groups: z
      .array(
        z
          .object({
            fields: listingFieldsInput,
            wins: z
              .array(
                z
                  .object({
                    /** The win email's fingerprint, as Fetch orders gave it. */
                    key: z.string().regex(/^[0-9a-f]{32}$/),
                    account: z.string().max(254).nullable(),
                  })
                  .strict(),
              )
              .min(1)
              .max(MAX_LISTINGS_PER_POST),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_LISTINGS_PER_POST),
  })
  .strict();

export type ListWinsResult =
  | {
      ok: true;
      /** Wins listed now. */
      listed: number;
      /** Wins that were already listed, by an earlier press. */
      skipped: number;
      /** Listings (cards on the market) they make. */
      batches: number;
    }
  /** `group`: the index of the listing whose fields are wrong, for the form to point at. */
  | { ok: false; error: string; group?: number };

/** Listing the wins the seller picked: a batch per product, a listing per win. */
export async function listFoundWins(raw: unknown): Promise<ListWinsResult> {
  const viewer = await requireSeller();
  const parsed = listInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page and try again." };
  const sellerId = viewer.discordUserId;

  // A buyer is told how to pay the seller the moment they claim: no payment info, no listing.
  if (!hasConfirmedPaymentInfo(await getStaffPayment(sellerId))) return { ok: false, error: STAFF_PAYMENT_MISSING };

  const { groups } = parsed.data;
  const total = groups.reduce((sum, group) => sum + group.wins.length, 0);
  if (total > MAX_LISTINGS_PER_POST) return { ok: false, error: `At most ${MAX_LISTINGS_PER_POST} wins at a time.` };
  const keys = groups.flatMap((group) => group.wins.map((win) => win.key));
  if (new Set(keys).size !== keys.length) return { ok: false, error: "That didn't save. Reload the page and try again." };

  const checked: { terms: ListingTerms; wins: { key: string; account: string | null }[] }[] = [];
  for (const [index, group] of groups.entries()) {
    const terms = parseListingTerms(group.fields);
    if (!terms.ok) return { ok: false, error: groups.length > 1 ? `Listing ${index + 1}: ${terms.error}` : terms.error, group: index };
    const wins: { key: string; account: string | null }[] = [];
    for (const win of group.wins) {
      const account = win.account?.trim().toLowerCase() || null;
      if (account && !z.email().safeParse(account).success) {
        return { ok: false, error: `Not an email address: ${account}`, group: index };
      }
      wins.push({ key: win.key, account });
    }
    checked.push({ terms: terms.value, wins });
  }

  // A win already listed -- a second press, or another tab -- is skipped, never listed twice: the
  // unique (seller, win email) key holds that even against a press at the same moment.
  const made = await prisma.$transaction(async (tx) => {
    const already = new Set(
      (
        await tx.marketListing.findMany({ where: { sellerId, winEmailKey: { in: keys } }, select: { winEmailKey: true } })
      ).map((listing) => listing.winEmailKey),
    );
    const out: { terms: ListingTerms; count: number }[] = [];
    for (const { terms, wins } of checked) {
      const fresh = wins.filter((win) => !already.has(win.key));
      if (fresh.length === 0) continue;
      const batchId = randomUUID();
      const { count } = await tx.marketListing.createMany({
        data: fresh.map((win) => ({
          sellerId,
          siteKey: terms.siteKey,
          name: terms.name,
          setName: terms.setName,
          sku: terms.sku,
          url: terms.url,
          imageUrl: terms.imageUrl,
          qty: terms.qty,
          priceCents: terms.priceCents,
          feeCents: terms.feeCents,
          deadline: terms.deadline,
          note: terms.note,
          accountEmail: win.account,
          winEmailKey: win.key,
          batchId,
        })),
        skipDuplicates: true,
      });
      if (count > 0) out.push({ terms, count });
    }
    return out;
  });

  for (const batch of made) await announceListing(viewer.displayName, batch.terms, batch.count);
  revalidatePath(MARKET_PATH);
  const listed = made.reduce((sum, batch) => sum + batch.count, 0);
  return { ok: true, listed, skipped: total - listed, batches: made.length };
}
