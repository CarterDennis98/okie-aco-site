"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { getStaffPayment } from "@/db/queries/staff";
import type { Prisma } from "@/generated/prisma/client";
import { requireMember } from "@/lib/auth/guard";
import { outcomeSentence, sendRecordedDm } from "@/lib/discord/dm";
import { postWebhook, siteUrl } from "@/lib/discord/webhook";
import {
  checkoutSnapshot,
  checkoutSourceInput,
  type CheckoutSnapshot,
  type CheckoutSource,
} from "@/lib/marketplace/checkout-source";
import { buyerClaimDm, buyerPaidDm, checkoutChangedDm, claimedEmbed, sellerClaimDm } from "@/lib/marketplace/messages";
import { paymentLine } from "@/lib/staff/payment";

/**
 * The buyer's side of the Marketplace: claiming wins, saying the fee is paid, and changing what
 * the seller checks out with before they do.
 *
 * Claiming is the commitment. The buyer confirms the total fee they saw; the server claims
 * exactly that many of exactly those wins -- same batch, same terms -- or none at all, so a
 * buyer can't end up holding 3 of the 5 they asked for, or a win whose fee moved under them.
 *
 * Pressing Claim at the same moment as someone else: a claim locks only the wins it takes (FOR
 * UPDATE SKIP LOCKED), so two buyers on one group each get their own, and two on its last win
 * can't both get it -- nor can any later code, as the database holds a listing to one claim that
 * isn't cancelled (market_claims_live_listing_key). Pressing it twice: the dialog's key makes the
 * second press find the first one's claim instead of claiming more wins.
 */

const MARKET_PATH = "/dashboard/marketplace";

const claimInput = z
  .object({
    /**
     * Minted by the dialog when it opens, and the claim's id once it's made: a double-click, or
     * pressing Confirm again after the connection dropped, is one claim.
     */
    key: z.uuid(),
    batchId: z.uuid(),
    /** The terms the buyer saw: the group they claimed from (getMarket's groupKey). */
    terms: z
      .object({
        name: z.string().max(400),
        qty: z.number().int().positive(),
        priceCents: z.number().int().nonnegative(),
        feeCents: z.number().int().nonnegative(),
        deadline: z.iso.datetime(),
      })
      .strict(),
    count: z.number().int().min(1).max(50),
    /**
     * What the seller checks out with, one per win, in order: a profile each, or the same
     * address and card for all of them.
     */
    sources: z.array(checkoutSourceInput).min(1).max(50),
    /** count × fee, as the confirm step showed it. */
    confirmFeeCents: z.number().int().nonnegative(),
  })
  .strict();

export type ClaimResult =
  | {
      ok: true;
      claimBatchId: string;
      count: number;
      /** True when this key had already claimed: a second press, not a second claim. */
      already: boolean;
    }
  | { ok: false; error: string };

/** One key per choice, so a profile picked for two wins is copied once. */
function sourceKey(source: CheckoutSource): string {
  return source.kind === "profile" ? `profile:${source.profileId}` : `address_book:${source.addressId}:${source.cardId}`;
}

/**
 * What a key already claimed, as a success -- or null when it hasn't claimed anything. Claims
 * under someone else's key are refused, never joined.
 */
async function claimedWith(db: Prisma.TransactionClient, claimBatchId: string, buyerId: string): Promise<ClaimResult | null> {
  const made = await db.marketClaim.findMany({ where: { batchId: claimBatchId }, select: { buyerId: true } });
  if (made.length === 0) return null;
  if (made.some((claim) => claim.buyerId !== buyerId)) {
    return { ok: false, error: "That didn't go through. Reload the page and try again." };
  }
  return { ok: true, claimBatchId, count: made.length, already: true };
}

export async function claimListings(raw: unknown): Promise<ClaimResult> {
  const viewer = await requireMember();
  const parsed = claimInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't go through. Reload the page and try again." };
  const { key, batchId, terms, count, sources, confirmFeeCents } = parsed.data;
  const claimBatchId = key.toLowerCase();
  const already = await claimedWith(prisma, claimBatchId, viewer.discordUserId);
  if (already) return already;

  if (sources.length !== count) return { ok: false, error: "That didn't go through. Reload the page and try again." };
  if (confirmFeeCents !== count * terms.feeCents) {
    return { ok: false, error: "The total changed. Reload the page and check it again." };
  }
  const deadline = new Date(terms.deadline);

  const seller = await prisma.marketListing.findFirst({ where: { batchId }, select: { sellerId: true } });
  if (!seller) return { ok: false, error: "Those wins aren't listed any more." };
  if (seller.sellerId === viewer.discordUserId) return { ok: false, error: "You can't claim your own wins." };

  const copies = new Map<string, CheckoutSnapshot>();
  for (const source of sources) {
    const choice = sourceKey(source);
    if (copies.has(choice)) continue;
    const copy = await checkoutSnapshot(viewer.discordUserId, source);
    if (!copy.ok) return copy;
    copies.set(choice, copy.snapshot);
  }
  const perWin = sources.map((source) => copies.get(sourceKey(source))!);

  const now = new Date();
  const outcome = await prisma.$transaction(async (tx) => {
    // One press per key at a time: a second one waits here for the first to commit, then finds
    // what it claimed.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${claimBatchId}::text, 0))`;
    const raced = await claimedWith(tx, claimBatchId, viewer.discordUserId);
    if (raced) return { already: raced };

    // Lock only the wins this claim takes -- the oldest `count` -- and skip, rather than wait
    // for, any another buyer is mid-claim on: two buyers claiming from one group at the same
    // moment each get their own. The deadline is matched as an instant (the column is
    // timestamptz), whatever the session's timezone.
    const free = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM market_listings
      WHERE batch_id = ${batchId}
        AND status = 'ACTIVE'
        AND deadline > now()
        AND deadline = ${deadline.toISOString()}::timestamptz
        AND seller_id <> ${viewer.discordUserId}
        AND name = ${terms.name}
        AND qty = ${terms.qty}
        AND price_cents = ${terms.priceCents}
        AND fee_cents = ${terms.feeCents}
      ORDER BY created_at, id
      LIMIT ${count}::int
      FOR UPDATE SKIP LOCKED`;
    if (free.length < count) return { available: free.length };

    const listingIds = free.map((row) => row.id);
    const claimIds = listingIds.map(() => randomUUID());
    const { count: taken } = await tx.marketListing.updateMany({
      where: { id: { in: listingIds }, status: "ACTIVE" },
      data: { status: "CLAIMED" },
    });
    if (taken !== listingIds.length) throw new Error("a locked listing changed status");

    await tx.marketClaim.createMany({
      data: listingIds.map((listingId, i) => ({
        id: claimIds[i],
        listingId,
        buyerId: viewer.discordUserId,
        batchId: claimBatchId,
        feeCents: terms.feeCents,
        // A millisecond apart: the claim's page numbers its wins by when they were made, so its
        // Win 1 is the buyer's Win 1.
        createdAt: new Date(now.getTime() + i),
        ...perWin[i],
      })),
    });
    await tx.marketClaimEvent.createMany({
      data: claimIds.map((claimId, i) => ({
        claimId,
        at: now,
        kind: "claimed",
        detail: perWin[i].sourceLabel,
        source: "buyer",
      })),
    });
    return { claimIds };
  });

  // The first press already told everyone.
  if (outcome.already) return outcome.already;
  if (outcome.available !== undefined) {
    return {
      ok: false,
      error:
        outcome.available === 0
          ? "Someone else claimed them first."
          : `Only ${outcome.available} left — claim that many, or fewer.`,
    };
  }

  const listing = await prisma.marketListing.findFirstOrThrow({
    where: { batchId },
    select: { sellerId: true, name: true, setName: true, siteKey: true, qty: true },
  });
  const [left, payment, sellerName] = await Promise.all([
    prisma.marketListing.count({
      where: {
        batchId,
        status: "ACTIVE",
        deadline,
        name: terms.name,
        feeCents: terms.feeCents,
        priceCents: terms.priceCents,
        qty: terms.qty,
      },
    }),
    getStaffPayment(listing.sellerId),
    prisma.discordMember
      .findUnique({ where: { discordUserId: listing.sellerId }, select: { username: true, globalName: true } })
      .then((m) => (m ? (m.globalName ?? m.username) : "the seller")),
  ]);
  const product = { name: listing.name, setName: listing.setName, siteKey: listing.siteKey, qty: listing.qty };
  const totalFee = count * terms.feeCents;
  const pageUrl = siteUrl(`${MARKET_PATH}/claims/${claimBatchId}`);

  // The seller first: they're the one who has to act.
  await sendRecordedDm({
    recipientId: listing.sellerId,
    kind: "market_claimed_seller",
    entityId: claimBatchId,
    content: sellerClaimDm({
      buyerName: viewer.displayName,
      buyerId: viewer.discordUserId,
      product,
      count,
      feeCents: totalFee,
      deadline,
      url: pageUrl,
    }),
  });
  await sendRecordedDm({
    recipientId: viewer.discordUserId,
    kind: "market_claimed_buyer",
    entityId: claimBatchId,
    content: buyerClaimDm({
      sellerName,
      sellerId: listing.sellerId,
      product,
      count,
      feeCents: totalFee,
      deadline,
      paymentLine: payment && payment.handles.length ? paymentLine(payment) : "ask them how they take payment",
      paymentNote: payment?.note ?? null,
      url: pageUrl,
    }),
  });
  await postWebhook(
    process.env.DISCORD_MARKETPLACE_WEBHOOK_URL,
    { embeds: [claimedEmbed({ buyerName: viewer.displayName, sellerName, product, count, left })] },
    "marketplace: claimed",
  );

  revalidatePath(MARKET_PATH);
  return { ok: true, claimBatchId, count, already: false };
}

const markPaidInput = z.object({ claimBatchId: z.uuid() }).strict();

export type MarkPaidResult = { ok: true; message: string } | { ok: false; error: string };

/**
 * The buyer's "Mark paid": their word that the fee is on its way. It DMs the seller to check it
 * arrived and order before the deadline. The fee only counts as paid once the seller says it
 * arrived (markFeesPaid); this is the nudge, and it can't be taken back.
 */
export async function markClaimPaid(raw: unknown): Promise<MarkPaidResult> {
  const viewer = await requireMember();
  const parsed = markPaidInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page." };
  const { claimBatchId } = parsed.data;

  const open = { status: { not: "CANCELLED" as const }, feePaidAt: null, buyerPaidAt: null };
  const claims = await prisma.marketClaim.findMany({
    where: { batchId: claimBatchId, buyerId: viewer.discordUserId, ...open },
    select: {
      id: true,
      feeCents: true,
      listing: { select: { sellerId: true, name: true, setName: true, siteKey: true, qty: true, deadline: true } },
    },
  });
  if (claims.length === 0) {
    return { ok: false, error: "Nothing to mark — it's already marked paid, or the claim was cancelled." };
  }

  const now = new Date();
  const ids = claims.map((c) => c.id);
  const marked = await prisma.$transaction(async (tx) => {
    // Re-checked under the row locks, so a double press DMs the seller once.
    const { count } = await tx.marketClaim.updateMany({ where: { id: { in: ids }, ...open }, data: { buyerPaidAt: now } });
    if (count > 0) {
      await tx.marketClaimEvent.createMany({
        data: ids.map((claimId) => ({ claimId, at: now, kind: "buyer_paid", detail: null, source: "buyer" })),
      });
    }
    return count;
  });
  if (marked === 0) return { ok: false, error: "It's already marked paid." };

  const { listing } = claims[0];
  const outcome = await sendRecordedDm({
    recipientId: listing.sellerId,
    kind: "market_fee_sent",
    entityId: claimBatchId,
    content: buyerPaidDm({
      buyerName: viewer.displayName,
      buyerId: viewer.discordUserId,
      product: { name: listing.name, setName: listing.setName, siteKey: listing.siteKey, qty: listing.qty },
      count: claims.length,
      feeCents: claims.reduce((sum, c) => sum + c.feeCents, 0),
      deadline: listing.deadline,
      url: siteUrl(`${MARKET_PATH}/claims/${claimBatchId}`),
    }),
  });

  revalidatePath(MARKET_PATH);
  revalidatePath(`${MARKET_PATH}/claims/${claimBatchId}`);
  // The page swaps the button for "You marked it paid"; this says whether the seller heard.
  return { ok: true, message: outcomeSentence(outcome, "the seller") };
}

const changeInput = z
  .object({
    claimBatchId: z.uuid(),
    /** Just this win; left out, every win not yet ordered. */
    claimId: z.uuid().optional(),
    source: checkoutSourceInput,
  })
  .strict();

export type ChangeResult = { ok: true; message: string } | { ok: false; error: string };

/**
 * Switching the card or address on claims the seller hasn't ordered yet -- one win, or all of
 * them. The seller is told, in case they'd already copied or exported the old ones.
 */
export async function changeClaimCheckout(raw: unknown): Promise<ChangeResult> {
  const viewer = await requireMember();
  const parsed = changeInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page." };
  const { claimBatchId, claimId, source } = parsed.data;

  // The whole batch, in the claim page's order, so a single win is named the way it numbers it.
  const batch = await prisma.marketClaim.findMany({
    where: { batchId: claimBatchId, buyerId: viewer.discordUserId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      listing: { select: { sellerId: true, name: true, setName: true, siteKey: true, qty: true } },
    },
  });
  const claims = batch.filter((c) => c.status === "CLAIMED" && (!claimId || c.id === claimId));
  if (claims.length === 0) {
    return { ok: false, error: "Nothing to change — the seller has already ordered, or it was cancelled." };
  }
  const win = claimId && batch.length > 1 ? batch.findIndex((c) => c.id === claimId) + 1 : null;

  const snapshot = await checkoutSnapshot(viewer.discordUserId, source);
  if (!snapshot.ok) return snapshot;

  const now = new Date();
  const ids = claims.map((c) => c.id);
  await prisma.$transaction([
    prisma.marketClaim.updateMany({
      where: { id: { in: ids }, status: "CLAIMED" },
      data: { ...snapshot.snapshot, cardErasedAt: null },
    }),
    prisma.marketClaimEvent.createMany({
      data: ids.map((claimId) => ({
        claimId,
        at: now,
        kind: "card_changed",
        detail: snapshot.snapshot.sourceLabel,
        source: "buyer",
      })),
    }),
  ]);

  const { listing } = claims[0];
  const outcome = await sendRecordedDm({
    recipientId: listing.sellerId,
    kind: "market_checkout_changed",
    entityId: claimBatchId,
    content: checkoutChangedDm({
      buyerName: viewer.displayName,
      product: { name: listing.name, setName: listing.setName, siteKey: listing.siteKey, qty: listing.qty },
      count: claims.length,
      win,
      url: siteUrl(`${MARKET_PATH}/claims/${claimBatchId}`),
    }),
  });

  revalidatePath(`${MARKET_PATH}/claims/${claimBatchId}`);
  const which = win ? `Win ${win}` : claims.length > 1 ? `${claims.length} wins` : "It";
  return {
    ok: true,
    message: `${which} now ${claims.length > 1 ? "use" : "uses"} ${snapshot.snapshot.sourceLabel}. ${outcomeSentence(outcome, "the seller")}`,
  };
}
