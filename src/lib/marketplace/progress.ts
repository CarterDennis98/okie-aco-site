import "server-only";

import type { Prisma } from "@/generated/prisma/client";

/**
 * Moving a claim along -- ordered, shipped, delivered -- one way only. Shared by the seller's
 * own updates (seller-actions.ts) and the ones read from their order emails (tracking.ts), so
 * both follow the same rules:
 *
 *   - It never goes backwards, and a cancelled claim doesn't move at all. A step it's already
 *     at can be saved again, to correct a number.
 *   - Each step's timestamp is set once, the first time the claim reaches it (or passes it:
 *     a claim first heard of as shipped was ordered too).
 *   - The buyer's card is erased the moment it's ordered. The seller has no more use for it.
 *   - The seller's typing replaces what's there; an email only fills what's blank, so a
 *     number the seller corrected by hand isn't put back by the next read of the inbox.
 *
 * The claim row is locked for the change, so two of these at once (the hourly read and a
 * seller's click) can't interleave.
 */

export const PROGRESS_RANK = { CLAIMED: 0, ORDERED: 1, SHIPPED: 2, DELIVERED: 3 } as const;
export type ProgressStep = "ORDERED" | "SHIPPED" | "DELIVERED";

export type ProgressChange = {
  to: ProgressStep;
  /** When it happened: now for the seller's click, the email's date for one read from mail. */
  at: Date;
  orderNumber?: string | null;
  /** What the order came to, tax and shipping included. */
  orderTotalCents?: number | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  overwrite: boolean;
};

export type ProgressOutcome =
  | { ok: true; from: keyof typeof PROGRESS_RANK; to: keyof typeof PROGRESS_RANK }
  | { ok: false; reason: "missing" | "cancelled" | "backwards" };

type Locked = {
  status: string;
  order_number: string | null;
  order_total_cents: number | null;
  carrier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  ordered_at: Date | null;
  shipped_at: Date | null;
  delivered_at: Date | null;
  card_erased_at: Date | null;
};

export async function progressClaim(
  tx: Prisma.TransactionClient,
  claimId: string,
  change: ProgressChange,
): Promise<ProgressOutcome> {
  const [row] = await tx.$queryRaw<Locked[]>`
    SELECT status, order_number, order_total_cents, carrier, tracking_number, tracking_url,
           ordered_at, shipped_at, delivered_at, card_erased_at
    FROM market_claims WHERE id = ${claimId}
    FOR UPDATE`;
  if (!row) return { ok: false, reason: "missing" };
  if (row.status === "CANCELLED") return { ok: false, reason: "cancelled" };
  const from = row.status as keyof typeof PROGRESS_RANK;
  const goingBack = PROGRESS_RANK[change.to] < PROGRESS_RANK[from];
  // The seller's click is refused outright; an email that's simply late (a confirmation read
  // after the shipping notice) still fills in what it knows.
  if (goingBack && change.overwrite) return { ok: false, reason: "backwards" };
  const to = goingBack ? from : change.to;

  const data: Prisma.MarketClaimUpdateInput = { status: to };
  const fill = (current: string | null, next: string | null | undefined) =>
    next && (change.overwrite || !current) ? next : undefined;
  const orderNumber = fill(row.order_number, change.orderNumber);
  const carrier = fill(row.carrier, change.carrier);
  const trackingNumber = fill(row.tracking_number, change.trackingNumber);
  const trackingUrl = fill(row.tracking_url, change.trackingUrl);
  if (orderNumber) data.orderNumber = orderNumber;
  if (change.orderTotalCents && (change.overwrite || row.order_total_cents === null)) {
    data.orderTotalCents = change.orderTotalCents;
  }
  if (carrier) data.carrier = carrier;
  if (trackingNumber) data.trackingNumber = trackingNumber;
  if (trackingUrl) data.trackingUrl = trackingUrl;
  // A corrected tracking number makes the link read from the old one wrong.
  else if (trackingNumber && trackingNumber !== row.tracking_number) data.trackingUrl = null;

  const rank = PROGRESS_RANK[to];
  if (rank >= PROGRESS_RANK.ORDERED) {
    if (!row.ordered_at) data.orderedAt = change.at;
    if (!row.card_erased_at) {
      data.cardNumberEnc = null;
      data.cardCvvEnc = null;
      data.cardErasedAt = new Date();
    }
  }
  if (rank >= PROGRESS_RANK.SHIPPED && !row.shipped_at) data.shippedAt = change.at;
  if (rank >= PROGRESS_RANK.DELIVERED && !row.delivered_at) data.deliveredAt = change.at;

  await tx.marketClaim.update({ where: { id: claimId }, data });
  return { ok: true, from, to };
}
