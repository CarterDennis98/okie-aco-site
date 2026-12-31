"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { getBuyerShipments } from "@/db/queries/marketplace";
import { getStaffPayment } from "@/db/queries/staff";
import type { Prisma } from "@/generated/prisma/client";
import { requireMember } from "@/lib/auth/guard";
import { outcomeSentence, sendRecordedDm } from "@/lib/discord/dm";
import { postWebhook, siteUrl } from "@/lib/discord/webhook";
import {
  ADDRESS_LIMIT_RISK,
  SAME_RAFFLE_MS,
  crowdedAddresses,
  crowdedEvent,
  crowdedSentence,
  mostOnOneAddress,
  sameRaffle,
  shipTo,
  type Crowded,
  type RaffleRef,
  type ShipTo,
} from "@/lib/marketplace/address-limit";
import {
  billingRefusal,
  checkoutSnapshot,
  retailerTakes,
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
 * One address, many wins: retailers usually ship only two of a raffle's orders to an address and
 * cancel the rest. A claim that would put more on one -- earlier claims on the same raffle
 * counted -- goes through only once the buyer has said they understand (address-limit.ts), and
 * the seller is told. A warning, not a rule: whether those wins are honored is the seller's call.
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
    /**
     * The buyer said they understand that wins past the usual number per address are likely to
     * be cancelled. Needed only when this claim goes past it.
     */
    addressLimitOk: z.boolean().optional(),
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
  | {
      ok: false;
      error: string;
      /** Set when it stopped only for the per-address warning: say it, and ask again. */
      crowded?: Crowded[];
    };

/** One key per choice, so a profile picked for two wins is copied once. */
function sourceKey(source: CheckoutSource): string {
  return source.kind === "profile" ? `profile:${source.profileId}` : `address_book:${source.addressId}:${source.cardId}`;
}

/**
 * Where the buyer's other wins of the same raffle ship -- not cancelled, and not `except`, the
 * ones being changed -- for the per-address warning to count.
 */
async function raffleShipments(buyerId: string, raffle: RaffleRef, except: string[] = []): Promise<ShipTo[]> {
  const shipments = await getBuyerShipments(buyerId, new Date(raffle.deadline.getTime() - SAME_RAFFLE_MS));
  return shipments.filter((shipment) => !except.includes(shipment.claimId) && sameRaffle(shipment, raffle));
}

/** The warning, as an error the dialog shows by the checkbox that answers it. */
function crowdedError(crowded: Crowded[]) {
  return { ok: false as const, error: `${crowded.map(crowdedSentence).join(" ")} ${ADDRESS_LIMIT_RISK}`, crowded };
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
  const { key, batchId, terms, count, sources, confirmFeeCents, addressLimitOk } = parsed.data;
  const claimBatchId = key.toLowerCase();
  const already = await claimedWith(prisma, claimBatchId, viewer.discordUserId);
  if (already) return already;

  if (sources.length !== count) return { ok: false, error: "That didn't go through. Reload the page and try again." };
  if (confirmFeeCents !== count * terms.feeCents) {
    return { ok: false, error: "The total changed. Reload the page and check it again." };
  }
  const deadline = new Date(terms.deadline);

  const seller = await prisma.marketListing.findFirst({
    where: { batchId },
    select: { sellerId: true, siteKey: true, sku: true },
  });
  if (!seller) return { ok: false, error: "Those wins aren't listed any more." };
  if (seller.sellerId === viewer.discordUserId) return { ok: false, error: "You can't claim your own wins." };

  const copies = new Map<string, CheckoutSnapshot>();
  for (const source of sources) {
    const choice = sourceKey(source);
    if (copies.has(choice)) continue;
    const copy = await checkoutSnapshot(viewer.discordUserId, source);
    if (!copy.ok) return copy;
    if (!retailerTakes(seller.siteKey, copy.snapshot)) {
      return { ok: false, error: billingRefusal(seller.siteKey) };
    }
    copies.set(choice, copy.snapshot);
  }
  const perWin = sources.map((source) => copies.get(sourceKey(source))!);

  // Past the usual wins per address, counting the buyer's earlier claims on the same raffle:
  // only once they've said they understand.
  const ships = perWin.map(shipTo);
  const raffle = { siteKey: seller.siteKey, sku: seller.sku, name: terms.name, deadline };
  const crowded = crowdedAddresses(ships, await raffleShipments(viewer.discordUserId, raffle));
  if (crowded.length > 0 && !addressLimitOk) return crowdedError(crowded);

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
        checkoutChosenAt: now,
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
    // On the claim, for the seller to see: which wins went past the limit, and that the buyer
    // was told.
    const past = new Map(crowded.map((entry) => [entry.key, entry]));
    const warned = claimIds.flatMap((claimId, i) => {
      const entry = past.get(ships[i].key);
      return entry ? [{ claimId, at: now, kind: "address_warning", detail: crowdedEvent(entry), source: "buyer" }] : [];
    });
    if (warned.length > 0) await tx.marketClaimEvent.createMany({ data: warned });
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
      crowdedTotal: mostOnOneAddress(crowded),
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
    {
      embeds: [
        claimedEmbed({
          buyerName: viewer.displayName,
          sellerName,
          product,
          count,
          left,
          feeCents: terms.feeCents,
          priceCents: terms.priceCents,
          url: siteUrl(MARKET_PATH),
        }),
      ],
    },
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
    /** As when claiming: they understand wins past the usual number per address may be cancelled. */
    addressLimitOk: z.boolean().optional(),
  })
  .strict();

export type ChangeResult =
  | { ok: true; message: string }
  | {
      ok: false;
      error: string;
      /** Set when it stopped only for the per-address warning. */
      crowded?: Crowded[];
    };

/**
 * Switching what the seller checks out with -- another profile, or an address and card -- on
 * claims they haven't ordered yet: one win, or all of them. The seller is told, in case they'd
 * already copied or exported the old ones. Moving wins onto an address past the usual limit asks
 * first, as claiming does.
 *
 * Picking it again is a fresh choice: a card erased after 14 days unordered comes back, with 14
 * days of its own (checkoutChosenAt), and the claim follows the new source's edits from here on.
 * Picking the same profile again is how a buyer sends the seller details they'd changed before
 * claims followed edits.
 */
export async function changeClaimCheckout(raw: unknown): Promise<ChangeResult> {
  const viewer = await requireMember();
  const parsed = changeInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page." };
  const { claimBatchId, claimId, source, addressLimitOk } = parsed.data;

  // The whole batch, in the claim page's order, so a single win is named the way it numbers it.
  const batch = await prisma.marketClaim.findMany({
    where: { batchId: claimBatchId, buyerId: viewer.discordUserId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      listing: {
        select: { sellerId: true, name: true, setName: true, siteKey: true, qty: true, sku: true, deadline: true },
      },
    },
  });
  const claims = batch.filter((c) => c.status === "CLAIMED" && (!claimId || c.id === claimId));
  if (claims.length === 0) {
    return { ok: false, error: "Nothing to change — the seller has already ordered, or it was cancelled." };
  }
  const win = claimId && batch.length > 1 ? batch.findIndex((c) => c.id === claimId) + 1 : null;

  const snapshot = await checkoutSnapshot(viewer.discordUserId, source);
  if (!snapshot.ok) return snapshot;
  const { listing } = claims[0];
  if (!retailerTakes(listing.siteKey, snapshot.snapshot)) {
    return { ok: false, error: billingRefusal(listing.siteKey) };
  }

  // The wins it moves, on top of the buyer's others of the same raffle at that address.
  const ids = claims.map((c) => c.id);
  const ship = shipTo(snapshot.snapshot);
  const others = await raffleShipments(viewer.discordUserId, listing, ids);
  const crowded = crowdedAddresses(ids.map(() => ship), others);
  if (crowded.length > 0 && !addressLimitOk) return crowdedError(crowded);

  const now = new Date();
  await prisma.$transaction([
    prisma.marketClaim.updateMany({
      where: { id: { in: ids }, status: "CLAIMED" },
      data: { ...snapshot.snapshot, cardErasedAt: null, checkoutChosenAt: now },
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
    // On the claim, for the seller: these wins went past the limit, and the buyer was told.
    prisma.marketClaimEvent.createMany({
      data: crowded.flatMap((entry) =>
        ids.map((claimId) => ({ claimId, at: now, kind: "address_warning", detail: crowdedEvent(entry), source: "buyer" })),
      ),
    }),
  ]);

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
      crowdedTotal: mostOnOneAddress(crowded),
    }),
  });

  revalidatePath(`${MARKET_PATH}/claims/${claimBatchId}`);
  const which = win ? `Win ${win}` : claims.length > 1 ? `${claims.length} wins` : "It";
  return {
    ok: true,
    message: `${which} now ${claims.length > 1 ? "use" : "uses"} ${snapshot.snapshot.sourceLabel}. ${outcomeSentence(outcome, "the seller")}`,
  };
}
