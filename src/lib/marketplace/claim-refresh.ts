import "server-only";

import { revalidatePath } from "next/cache";
import { prisma } from "@/db/client";
import { getBuyerShipments } from "@/db/queries/marketplace";
import type { Prisma } from "@/generated/prisma/client";
import { sendRecordedDm } from "@/lib/discord/dm";
import { siteUrl } from "@/lib/discord/webhook";
import {
  SAME_RAFFLE_MS,
  crowdedAddresses,
  crowdedEditEvent,
  mostOnOneAddress,
  sameRaffle,
  shipTo,
  type Crowded,
} from "@/lib/marketplace/address-limit";
import {
  checkoutDetails,
  checkoutSnapshot,
  retailerTakes,
  type CheckoutCard,
  type CheckoutDetails,
  type CheckoutSource,
} from "@/lib/marketplace/checkout-source";
import { checkoutChangedDm } from "@/lib/marketplace/messages";

/**
 * A buyer's edits, carried onto the claims they made with what they edited.
 *
 * A claim holds a copy of what the seller checks out with (see MarketClaim), and until the seller
 * orders, the copy follows where it came from: the vault and address book actions call this once
 * a profile, an address or a card is saved, and every claim of the buyer's still CLAIMED that was
 * copied from it is copied again. The seller gets one DM per claim batch -- they may already have
 * copied or exported the old details -- and the claim's history says what happened. An ordered
 * claim's copy is what the order was placed with, and nothing here touches it.
 *
 * What it leaves alone:
 *   - An erased card. A card erased after 14 days unordered comes back only when the buyer picks
 *     one again on the claim (changeClaimCheckout), which starts a new 14 days; an edit still
 *     brings the new name, phone and addresses.
 *   - The claim's card, when the new one can't go on a claim (expired or unreadable). The rest
 *     is copied.
 *   - A win on a retailer that can't take the new details: a Topps profile's card now bills to
 *     Canada, and the win is somewhere that needs US billing. The claim keeps what it had.
 *   - The per-address limit's question. The buyer is saving a profile, not the claim, so an edit
 *     that puts a raffle's wins past the limit goes through -- and the seller is told, in their DM
 *     and on the claim.
 *
 * A new name alone -- reordering renumbers profiles -- only relabels the claim. Nothing the seller
 * checks out with changed, so nobody is messaged.
 */

const MARKET_PATH = "/dashboard/marketplace";

export type EditedSource = { profileId: string } | { addressId: string } | { cardId: string };

export type CarryResult = {
  /** Claims whose checkout details changed: what their sellers were told about. */
  changed: number;
  /** Claims that only took a new label. */
  relabeled: number;
};

const OPEN_CLAIM = {
  id: true,
  batchId: true,
  sourceKind: true,
  sourceLabel: true,
  sourceProfileId: true,
  sourceAddressId: true,
  sourceCardId: true,
  cardErasedAt: true,
  email: true,
  firstName: true,
  lastName: true,
  phone: true,
  shipLine1: true,
  shipLine2: true,
  shipCity: true,
  shipState: true,
  shipPostalCode: true,
  shipCountry: true,
  sameBillingAndShipping: true,
  billFirstName: true,
  billLastName: true,
  billLine1: true,
  billLine2: true,
  billCity: true,
  billState: true,
  billPostalCode: true,
  billCountry: true,
  cardBrand: true,
  cardLast4: true,
  cardExpMonth: true,
  cardExpYear: true,
  listing: { select: { sellerId: true, name: true, setName: true, siteKey: true, qty: true, sku: true, deadline: true } },
} as const satisfies Prisma.MarketClaimSelect;

type OpenClaim = Prisma.MarketClaimGetPayload<{ select: typeof OPEN_CLAIM }>;

/** What's compared to tell whether anything the seller checks out with changed. */
const DETAIL_KEYS = [
  "email",
  "firstName",
  "lastName",
  "phone",
  "shipLine1",
  "shipLine2",
  "shipCity",
  "shipState",
  "shipPostalCode",
  "shipCountry",
  "sameBillingAndShipping",
  "billFirstName",
  "billLastName",
  "billLine1",
  "billLine2",
  "billCity",
  "billState",
  "billPostalCode",
  "billCountry",
] as const satisfies readonly (keyof CheckoutDetails & keyof OpenClaim)[];

const CARD_KEYS = ["cardBrand", "cardLast4", "cardExpMonth", "cardExpYear"] as const satisfies readonly (keyof CheckoutCard &
  keyof OpenClaim)[];

type Carry = { claim: OpenClaim; details: CheckoutDetails; card: CheckoutCard | null; changed: boolean };

/** What the claim was copied from, as checkoutSnapshot reads it; null when half of it is gone. */
function sourceOf(claim: OpenClaim): CheckoutSource | null {
  if (claim.sourceKind === "profile") {
    return claim.sourceProfileId ? { kind: "profile", profileId: claim.sourceProfileId } : null;
  }
  return claim.sourceAddressId && claim.sourceCardId
    ? { kind: "address_book", addressId: claim.sourceAddressId, cardId: claim.sourceCardId }
    : null;
}

function linkOf(edited: EditedSource): Prisma.MarketClaimWhereInput {
  if ("profileId" in edited) return { sourceProfileId: edited.profileId };
  if ("addressId" in edited) return { sourceAddressId: edited.addressId };
  return { sourceCardId: edited.cardId };
}

export async function carryEditsToClaims(
  buyer: { discordUserId: string; displayName: string },
  edited: EditedSource[],
  options: {
    /**
     * The card's number was replaced. Brand, last four and expiry can all stay the same across
     * a replacement, so the seller is told even then.
     */
    cardReplaced?: boolean;
  } = {},
): Promise<CarryResult> {
  if (edited.length === 0) return { changed: 0, relabeled: 0 };
  const claims = await prisma.marketClaim.findMany({
    // The buyer's own id from the guard, beside the link: an edit only ever reaches its owner's claims.
    where: { buyerId: buyer.discordUserId, status: "CLAIMED", OR: edited.map(linkOf) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: OPEN_CLAIM,
  });
  if (claims.length === 0) return { changed: 0, relabeled: 0 };

  // Each source read once, however many wins were claimed with it.
  const bySource = new Map<string, { source: CheckoutSource; claims: OpenClaim[] }>();
  for (const claim of claims) {
    const source = sourceOf(claim);
    if (!source) continue;
    const key = JSON.stringify(source);
    const group = bySource.get(key) ?? { source, claims: [] };
    group.claims.push(claim);
    bySource.set(key, group);
  }

  const carries: Carry[] = [];
  for (const { source, claims: copies } of bySource.values()) {
    // The card only when some claim still holds one: an erased card stays erased.
    const full = copies.some((claim) => !claim.cardErasedAt) ? await checkoutSnapshot(buyer.discordUserId, source) : null;
    let details: CheckoutDetails;
    let card: CheckoutCard | null = null;
    if (full?.ok) {
      const { cardBrand, cardLast4, cardExpMonth, cardExpYear, cardNumberEnc, cardCvvEnc, ...rest } = full.snapshot;
      details = rest;
      card = { cardBrand, cardLast4, cardExpMonth, cardExpYear, cardNumberEnc, cardCvvEnc };
    } else {
      // Its card can't go on a claim, or no claim needed it: the rest still can. Gone altogether,
      // and there's nothing to copy -- the claims keep what they have.
      const read = await checkoutDetails(buyer.discordUserId, source);
      if (!read.ok) continue;
      details = read.details;
    }

    for (const claim of copies) {
      if (!retailerTakes(claim.listing.siteKey, details)) continue;
      const withCard = card && !claim.cardErasedAt ? card : null;
      const changed =
        DETAIL_KEYS.some((key) => claim[key] !== details[key]) ||
        (withCard !== null && (options.cardReplaced === true || CARD_KEYS.some((key) => claim[key] !== withCard[key])));
      if (!changed && claim.sourceLabel === details.sourceLabel) continue;
      carries.push({ claim, details, card: changed ? withCard : null, changed });
    }
  }
  if (carries.length === 0) return { changed: 0, relabeled: 0 };

  const now = new Date();
  const carried = await prisma.$transaction(async (tx) => {
    const done: Carry[] = [];
    for (const carry of carries) {
      const { claim } = carry;
      // Still not ordered, and still copied from the same place: an order placed since it was
      // read keeps the details it was placed with, and a claim the buyer has just switched to
      // something else keeps that.
      const still = {
        id: claim.id,
        status: "CLAIMED" as const,
        sourceProfileId: claim.sourceProfileId,
        sourceAddressId: claim.sourceAddressId,
        sourceCardId: claim.sourceCardId,
      };
      const { count } = await tx.marketClaim.updateMany({
        where: still,
        data: carry.changed ? carry.details : { sourceLabel: carry.details.sourceLabel },
      });
      if (count === 0) continue;
      // And a card erased since it was read stays erased.
      if (carry.card) await tx.marketClaim.updateMany({ where: { ...still, cardErasedAt: null }, data: carry.card });
      done.push(carry);
    }
    const changed = done.filter((carry) => carry.changed);
    if (changed.length > 0) {
      await tx.marketClaimEvent.createMany({
        data: changed.map(({ claim, details }) => ({
          claimId: claim.id,
          at: now,
          kind: "source_edited",
          detail: details.sourceLabel,
          source: "buyer",
        })),
      });
    }
    return done;
  });

  const changed = carried.filter((carry) => carry.changed);
  const batches = new Map<string, Carry[]>();
  for (const carry of changed) batches.set(carry.claim.batchId, [...(batches.get(carry.claim.batchId) ?? []), carry]);

  if (batches.size > 0) {
    // Each batch in the claim page's order, so a single win is named the way the page numbers it.
    const order = await prisma.marketClaim.findMany({
      where: { batchId: { in: [...batches.keys()] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, batchId: true },
    });
    const crowding = await crowdingAfter(buyer.discordUserId, changed);

    for (const [batchId, inBatch] of batches) {
      const { listing } = inBatch[0].claim;
      const ids = order.filter((row) => row.batchId === batchId).map((row) => row.id);
      const crowded = crowding.get(batchId) ?? [];
      // On the claim, for both sides: which wins the edit put past the limit.
      const warnings = crowded.flatMap((entry) =>
        inBatch
          .filter((carry) => shipTo(carry.details).key === entry.key)
          .map(({ claim }) => ({
            claimId: claim.id,
            at: now,
            kind: "address_warning",
            detail: crowdedEditEvent(entry),
            source: "buyer",
          })),
      );
      if (warnings.length > 0) await prisma.marketClaimEvent.createMany({ data: warnings });

      await sendRecordedDm({
        recipientId: listing.sellerId,
        kind: "market_checkout_changed",
        entityId: batchId,
        content: checkoutChangedDm({
          buyerName: buyer.displayName,
          product: { name: listing.name, setName: listing.setName, siteKey: listing.siteKey, qty: listing.qty },
          count: inBatch.length,
          win: inBatch.length === 1 && ids.length > 1 ? ids.indexOf(inBatch[0].claim.id) + 1 : null,
          url: siteUrl(`${MARKET_PATH}/claims/${batchId}`),
          crowdedTotal: mostOnOneAddress(crowded),
          edited: true,
        }),
      });
    }
  }

  for (const batchId of new Set(carried.map((carry) => carry.claim.batchId))) {
    revalidatePath(`${MARKET_PATH}/claims/${batchId}`);
  }
  return { changed: changed.length, relabeled: carried.length - changed.length };
}

/**
 * The addresses each batch's carried wins now put past the limit -- only where the edit moved them
 * to a new address, so an edit that leaves a crowded address as it was doesn't raise it again.
 * Counted after the copies are saved, so two batches of one raffle that both moved see each
 * other's new addresses.
 */
async function crowdingAfter(buyerId: string, changed: Carry[]): Promise<Map<string, Crowded[]>> {
  const moved = changed.filter((carry) => shipTo(carry.claim).key !== shipTo(carry.details).key);
  const crowding = new Map<string, Crowded[]>();
  if (moved.length === 0) return crowding;

  const earliest = Math.min(...moved.map((carry) => carry.claim.listing.deadline.getTime()));
  const shipments = await getBuyerShipments(buyerId, new Date(earliest - SAME_RAFFLE_MS));
  const byBatch = new Map<string, Carry[]>();
  for (const carry of moved) byBatch.set(carry.claim.batchId, [...(byBatch.get(carry.claim.batchId) ?? []), carry]);

  for (const [batchId, carries] of byBatch) {
    const raffle = carries[0].claim.listing;
    const ids = new Set(carries.map((carry) => carry.claim.id));
    const others = shipments.filter((shipment) => !ids.has(shipment.claimId) && sameRaffle(shipment, raffle));
    const crowded = crowdedAddresses(
      carries.map((carry) => shipTo(carry.details)),
      others,
    );
    if (crowded.length > 0) crowding.set(batchId, crowded);
  }
  return crowding;
}

/**
 * carryEditsToClaims for a save that has already gone through: what fails here is logged, and
 * never fails the save. The profile is saved either way, and the buyer can still pick it again on
 * the claim.
 */
export async function carryEditsAfterSave(
  buyer: { discordUserId: string; displayName: string },
  edited: EditedSource[],
  options: { cardReplaced?: boolean } = {},
): Promise<void> {
  try {
    await carryEditsToClaims(buyer, edited, options);
  } catch (error) {
    // The message only: an error from a write can echo the row it was writing.
    console.error("marketplace: carrying edits to claims failed", error instanceof Error ? error.message : "unknown");
  }
}
