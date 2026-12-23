"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { getStaffPayment } from "@/db/queries/staff";
import { VaultEntity } from "@/generated/prisma/enums";
import { requireSeller } from "@/lib/auth/guard";
import { outcomeSentence, sendRecordedDm } from "@/lib/discord/dm";
import { siteUrl } from "@/lib/discord/webhook";
import { MIN_DEADLINE_LEAD_MS, parseListingInput, parseListingTerms } from "@/lib/marketplace/listing-input";
import { announceListing, listingFieldsInput } from "@/lib/marketplace/listing-post";
import { progressClaim } from "@/lib/marketplace/progress";
import { claimCancelledDm, orderedDm } from "@/lib/marketplace/messages";
import { money, parseCents } from "@/lib/money";
import { fromZonedInput } from "@/lib/raffles/time";
import { hasConfirmedPaymentInfo, STAFF_PAYMENT_MISSING } from "@/lib/staff/payment";
import { openCard } from "@/lib/vault/card-secrets";

/**
 * The seller's side of the Marketplace: posting wins, changing or taking them down, and seeing
 * each claim through -- fee paid, ordered, shipped, delivered, or cancelled.
 *
 * The Team or Marketplace Seller role (or a full admin) to post. Every change to a listing or a
 * claim carries the seller's own id in its `where`, so a seller can only ever touch their own: a
 * guessed id matches nothing. The buyer's card is erased from a claim as soon as it's ordered or
 * cancelled; until then the seller can reveal it or export it, and both are logged.
 */

export type SellerResult = { ok: true; message?: string } | { ok: false; error: string };

const MARKET_PATH = "/dashboard/marketplace";

function refresh(claimBatchId?: string) {
  revalidatePath(MARKET_PATH);
  if (claimBatchId) revalidatePath(`${MARKET_PATH}/claims/${claimBatchId}`);
}

const fieldsInput = listingFieldsInput;

const createInput = z
  .object({
    fields: fieldsInput.extend({
      count: z.string().max(6).default(""),
      accounts: z.string().max(20_000).default(""),
    }),
  })
  .strict();

export type CreateResult = { ok: true; batchId: string; count: number } | { ok: false; error: string };

/** Posting wins: one, or many identical ones at once (one row each, one batch). */
export async function createListings(raw: unknown): Promise<CreateResult> {
  const viewer = await requireSeller();
  const parsed = createInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page and try again." };

  // A buyer is told how to pay the seller the moment they claim: no payment info, no listing.
  if (!hasConfirmedPaymentInfo(await getStaffPayment(viewer.discordUserId))) {
    return { ok: false, error: STAFF_PAYMENT_MISSING };
  }

  const checked = parseListingInput(parsed.data.fields);
  if (!checked.ok) return checked;
  const input = checked.value;

  const batchId = randomUUID();
  await prisma.marketListing.createMany({
    data: input.accounts.map((accountEmail) => ({
      sellerId: viewer.discordUserId,
      siteKey: input.siteKey,
      name: input.name,
      setName: input.setName,
      sku: input.sku,
      url: input.url,
      imageUrl: input.imageUrl,
      qty: input.qty,
      priceCents: input.priceCents,
      feeCents: input.feeCents,
      deadline: input.deadline,
      note: input.note,
      accountEmail,
      batchId,
    })),
  });

  await announceListing(viewer.displayName, input, input.accounts.length);

  refresh();
  return { ok: true, batchId, count: input.accounts.length };
}

const editInput = z.object({ batchId: z.uuid(), fields: fieldsInput }).strict();

/**
 * Changing a batch's terms. Only its wins nobody holds change: a claim keeps the fee it was
 * claimed at (MarketClaim.feeCents), so a claimed win is past editing anyway.
 */
export async function updateListings(raw: unknown): Promise<SellerResult> {
  const viewer = await requireSeller();
  const parsed = editInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page and try again." };

  const checked = parseListingTerms(parsed.data.fields);
  if (!checked.ok) return checked;
  const terms = checked.value;

  const { count } = await prisma.marketListing.updateMany({
    where: { batchId: parsed.data.batchId, sellerId: viewer.discordUserId, status: "ACTIVE" },
    data: { ...terms, deadlineWarnedAt: null },
  });
  if (count === 0) return { ok: false, error: "Nothing left to edit — every win in it is claimed or taken down." };
  refresh();
  return { ok: true, message: `Updated ${count} unclaimed win${count === 1 ? "" : "s"}.` };
}

const idsInput = z.object({ ids: z.array(z.uuid()).min(1).max(200) }).strict();

/**
 * Taking unclaimed wins down: every open one in a batch, or one at a time from its Wins list.
 * They go to the archive, where they can be relisted, or put back (relistListings).
 */
export async function withdrawListings(raw: unknown): Promise<SellerResult> {
  const viewer = await requireSeller();
  const parsed = idsInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };

  const { count } = await prisma.marketListing.updateMany({
    where: { id: { in: parsed.data.ids }, sellerId: viewer.discordUserId, status: "ACTIVE" },
    data: { status: "WITHDRAWN" },
  });
  if (count === 0) return { ok: false, error: "Those are already claimed or taken down." };
  refresh();
  return { ok: true, message: `Took down ${count} win${count === 1 ? "" : "s"}.` };
}

const relistInput = z
  .object({ ids: z.array(z.uuid()).min(1).max(200), deadline: z.string().max(40).optional() })
  .strict();

/**
 * Back on the market with a new deadline: wins taken down, or that closed unclaimed.
 *
 * Without a deadline it's "Put back": a win taken down by mistake returns as it was, its own
 * deadline unchanged, so it rejoins its card on the Marketplace (a card groups wins by exact
 * deadline) -- while that deadline still leaves members time to claim it.
 */
export async function relistListings(raw: unknown): Promise<SellerResult> {
  const viewer = await requireSeller();
  const parsed = relistInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };

  const now = new Date();
  if (parsed.data.deadline === undefined) {
    const { count } = await prisma.marketListing.updateMany({
      where: {
        id: { in: parsed.data.ids },
        sellerId: viewer.discordUserId,
        status: "WITHDRAWN",
        deadline: { gte: new Date(now.getTime() + MIN_DEADLINE_LEAD_MS) },
      },
      data: { status: "ACTIVE" },
    });
    if (count === 0) return { ok: false, error: "Its deadline is too close to put it back. List it again with a new one." };
    refresh();
    return { ok: true, message: `Put back ${count} win${count === 1 ? "" : "s"}.` };
  }

  const deadline = fromZonedInput(parsed.data.deadline);
  if (!deadline || deadline.getTime() < now.getTime() + 10 * 60_000) {
    return { ok: false, error: "Pick a new deadline at least 10 minutes away." };
  }
  if (deadline.getTime() > now.getTime() + 30 * 86_400_000) {
    return { ok: false, error: "The deadline can be at most 30 days away." };
  }

  const { count } = await prisma.marketListing.updateMany({
    where: {
      id: { in: parsed.data.ids },
      sellerId: viewer.discordUserId,
      OR: [{ status: "WITHDRAWN" }, { status: "ACTIVE", deadline: { lte: now } }],
    },
    data: { status: "ACTIVE", deadline, deadlineWarnedAt: null },
  });
  if (count === 0) return { ok: false, error: "Only wins that were taken down or closed unclaimed can be relisted." };
  refresh();
  return { ok: true, message: `Relisted ${count} win${count === 1 ? "" : "s"}.` };
}

// ---------------------------------------------------------------------------------------------
// Claims on the seller's wins

/** The seller's claims among these ids. Their own only, whatever ids were sent. */
async function ownClaims(sellerId: string, ids: string[]) {
  return prisma.marketClaim.findMany({
    where: { id: { in: ids }, listing: { sellerId } },
    select: {
      id: true,
      batchId: true,
      buyerId: true,
      status: true,
      feePaidAt: true,
      buyerPaidAt: true,
      listingId: true,
      listing: { select: { name: true, setName: true, siteKey: true, qty: true, deadline: true } },
    },
  });
}

const claimIdsInput = z.object({ claimIds: z.array(z.uuid()).min(1).max(200) }).strict();

/** "The fee arrived" -- the buyer sees it, and the seller can check out. */
export async function markFeesPaid(raw: unknown): Promise<SellerResult> {
  const viewer = await requireSeller();
  const parsed = claimIdsInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };

  const claims = (await ownClaims(viewer.discordUserId, parsed.data.claimIds)).filter(
    (c) => !c.feePaidAt && c.status !== "CANCELLED",
  );
  if (claims.length === 0) return { ok: false, error: "Those are already marked paid." };

  const now = new Date();
  await prisma.$transaction([
    prisma.marketClaim.updateMany({
      where: { id: { in: claims.map((c) => c.id) }, feePaidAt: null },
      data: { feePaidAt: now, feePaidMarkedBy: viewer.discordUserId },
    }),
    prisma.marketClaimEvent.createMany({
      data: claims.map((c) => ({ claimId: c.id, at: now, kind: "fee_paid", source: "seller" })),
    }),
  ]);
  refresh(claims[0].batchId);
  return { ok: true };
}

/** Past any one order: a total over it is a slip of the decimal point. */
const MAX_ORDER_CENTS = 10_000_000;

const progressInput = z
  .object({
    claimId: z.uuid(),
    status: z.enum(["ORDERED", "SHIPPED", "DELIVERED"]),
    orderNumber: z.string().max(60).default(""),
    orderTotal: z.string().max(20).default(""),
    carrier: z.string().max(40).default(""),
    trackingNumber: z.string().max(60).default(""),
  })
  .strict();

/**
 * The seller saying where an order is, by hand -- for when the mailbox can't, or hasn't yet.
 * Moving to Ordered erases the buyer's card from the claim: it's been used, and nothing else
 * needs it.
 */
export async function updateClaimProgress(raw: unknown): Promise<SellerResult> {
  const viewer = await requireSeller();
  const parsed = progressInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page." };
  const { claimId, status } = parsed.data;
  const clean = (v: string) => v.replace(/\s+/g, " ").trim() || null;
  const orderNumber = clean(parsed.data.orderNumber);
  const carrier = clean(parsed.data.carrier);
  const trackingNumber = clean(parsed.data.trackingNumber);
  const typedTotal = clean(parsed.data.orderTotal);
  const orderTotalCents = typedTotal && parseCents(typedTotal);
  if (typedTotal && !(orderTotalCents && orderTotalCents <= MAX_ORDER_CENTS)) {
    return { ok: false, error: "That order total isn’t an amount." };
  }

  const [claim] = await ownClaims(viewer.discordUserId, [claimId]);
  if (!claim) return { ok: false, error: "That claim isn't on one of your listings." };

  const now = new Date();
  const detail = [
    orderNumber && `order ${orderNumber}`,
    orderTotalCents && `order total ${money(orderTotalCents)}`,
    carrier,
    trackingNumber && `tracking ${trackingNumber}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const moved = await prisma.$transaction(async (tx) => {
    const outcome = await progressClaim(tx, claimId, {
      to: status,
      at: now,
      orderNumber,
      orderTotalCents: orderTotalCents || null,
      carrier,
      trackingNumber,
      overwrite: true,
    });
    if (outcome.ok) {
      await tx.marketClaimEvent.create({
        data: {
          claimId,
          at: now,
          // Saved on the step it was already at, it's a correction, not a second "Shipped".
          kind: outcome.from === outcome.to ? "status" : status.toLowerCase(),
          detail: detail || null,
          source: "seller",
        },
      });
    }
    return outcome;
  });
  if (!moved.ok) {
    return {
      ok: false,
      error: moved.reason === "backwards" ? "It's already past that." : moved.reason === "cancelled" ? "That claim was cancelled." : "Reload the page.",
    };
  }

  let told = "";
  if (moved.from === "CLAIMED") {
    const outcome = await sendRecordedDm({
      recipientId: claim.buyerId,
      kind: "market_ordered",
      entityId: claimId,
      content: orderedDm({
        product: claim.listing,
        orderNumber,
        url: siteUrl(`${MARKET_PATH}/claims/${claim.batchId}`),
      }),
    });
    told = ` ${outcomeSentence(outcome, "the buyer")}`;
  }
  refresh(claim.batchId);
  return { ok: true, message: `Saved.${told}` };
}

const cancelInput = z
  .object({ claimId: z.uuid(), reason: z.string().max(300).default(""), relist: z.boolean() })
  .strict();

/**
 * Cancelling a claim: the order failed, the win fell through, or the buyer backed out. The card
 * is erased, the buyer is told, and the win goes back on the market if the seller says so and
 * its deadline hasn't passed -- otherwise to the archive.
 */
export async function cancelClaim(raw: unknown): Promise<SellerResult> {
  const viewer = await requireSeller();
  const parsed = cancelInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const { claimId, relist } = parsed.data;
  const reason = parsed.data.reason.replace(/\s+/g, " ").trim() || null;

  const [claim] = await ownClaims(viewer.discordUserId, [claimId]);
  if (!claim) return { ok: false, error: "That claim isn't on one of your listings." };
  if (claim.status === "CANCELLED") return { ok: false, error: "It's already cancelled." };
  if (claim.status === "DELIVERED") return { ok: false, error: "It's been delivered — there's nothing to cancel." };

  const now = new Date();
  const backOnMarket = relist && claim.listing.deadline > now && claim.status === "CLAIMED";
  const { count } = await prisma.marketClaim.updateMany({
    where: { id: claimId, status: { notIn: ["CANCELLED", "DELIVERED"] } },
    data: {
      status: "CANCELLED",
      cancelledAt: now,
      cancelReason: reason,
      cardNumberEnc: null,
      cardCvvEnc: null,
      cardErasedAt: now,
    },
  });
  if (count === 0) return { ok: false, error: "It changed in the meantime. Reload the page." };
  await prisma.$transaction([
    prisma.marketListing.update({
      where: { id: claim.listingId },
      data: backOnMarket ? { status: "ACTIVE", deadlineWarnedAt: null } : { status: "WITHDRAWN" },
    }),
    prisma.marketClaimEvent.create({
      data: { claimId, at: now, kind: "cancelled", detail: reason, source: "seller" },
    }),
  ]);

  const outcome = await sendRecordedDm({
    recipientId: claim.buyerId,
    kind: "market_cancelled",
    entityId: claimId,
    content: claimCancelledDm({
      product: claim.listing,
      sellerName: viewer.displayName,
      sellerId: viewer.discordUserId,
      reason,
      // The buyer's own "Mark paid" counts here: they say the money left, so a refund is owed.
      feePaid: Boolean(claim.feePaidAt || claim.buyerPaidAt),
      url: siteUrl(`${MARKET_PATH}/claims/${claim.batchId}`),
    }),
  });
  refresh(claim.batchId);
  return {
    ok: true,
    message: `Cancelled${backOnMarket ? " and back on the market" : ""}. ${outcomeSentence(outcome, "the buyer")}`,
  };
}

const revealInput = z.object({ claimId: z.uuid() }).strict();

export type CardReveal = { ok: true; number: string; cvv: string } | { ok: false; error: string };

/**
 * The buyer's full card number and security code, for the seller to type in at checkout. Logged
 * before it's decrypted, like every other reveal; gone once the claim is ordered or cancelled, or
 * sits unordered for 14 days.
 *
 * The seller's ALONE -- not a full admin's either. The buyer handed their card to one person by
 * claiming, and the privacy page says so; an admin reading the claim sees brand and last four.
 */
export async function revealClaimCard(raw: unknown): Promise<CardReveal> {
  const viewer = await requireSeller();
  const parsed = revealInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };

  const claim = await prisma.marketClaim.findFirst({
    where: { id: parsed.data.claimId, listing: { sellerId: viewer.discordUserId } },
    select: { id: true, buyerId: true, cardNumberEnc: true, cardCvvEnc: true },
  });
  if (!claim) return { ok: false, error: "That claim isn't on one of your listings." };
  if (!claim.cardNumberEnc || !claim.cardCvvEnc) {
    return { ok: false, error: "The card's been erased: the claim was ordered or cancelled, or went 14 days without an order." };
  }

  await prisma.vaultReveal.create({
    data: {
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: claim.buyerId,
      entity: VaultEntity.MARKET_CLAIM,
      entityId: claim.id,
      field: "card",
      onBehalf: true,
    },
  });
  try {
    const card = openCard({ cardNumberEnc: claim.cardNumberEnc, cardCvvEnc: claim.cardCvvEnc }, "market_claim");
    return { ok: true, number: card.number, cvv: card.cvv };
  } catch {
    return { ok: false, error: "The card couldn't be decrypted. Ask the buyer to change the card on their claim." };
  }
}
