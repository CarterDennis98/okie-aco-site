/**
 * The operator's view of every claim (the Marketplace's "All claims" tab): how quickly each
 * seller confirms fees and places orders, and which wins are past their deadline unordered.
 *
 * Pure, so the numbers can be tested without a database.
 */

import type { ClaimStatus } from "@/generated/prisma/enums";

/** One claim (win), with what the numbers here need. */
export type OverseenClaim = {
  status: ClaimStatus;
  feeCents: number;
  createdAt: Date;
  buyerPaidAt: Date | null;
  feePaidAt: Date | null;
  orderedAt: Date | null;
  sellerId: string;
  /** The listing's "claim and pay by": the raffle's own checkout deadline. */
  deadline: Date;
};

/** The statuses that mean the seller placed the order. */
const ORDERED: readonly ClaimStatus[] = ["ORDERED", "SHIPPED", "DELIVERED"];

export function isOrdered(claim: Pick<OverseenClaim, "status">): boolean {
  return ORDERED.includes(claim.status);
}

/** Still waiting on the seller's order with the raffle's deadline gone: likely missed. */
export function isOverdue(claim: Pick<OverseenClaim, "status" | "deadline">, now: Date): boolean {
  return claim.status === "CLAIMED" && claim.deadline.getTime() <= now.getTime();
}

/**
 * How long the seller took to order once paid: from when the buyer said they paid (or the seller
 * confirmed it, whichever came first), or from the claim when nobody marked it paid. Null until
 * it's ordered. Never below zero: a seller who orders before confirming the fee took no time.
 */
export function orderDelayMs(claim: OverseenClaim): number | null {
  if (!claim.orderedAt) return null;
  const paid = [claim.buyerPaidAt, claim.feePaidAt].filter((at): at is Date => at !== null);
  const start = paid.length > 0 ? Math.min(...paid.map((at) => at.getTime())) : claim.createdAt.getTime();
  return Math.max(0, claim.orderedAt.getTime() - start);
}

/** How long the seller took to confirm a fee the buyer marked paid. Null until both happened. */
export function confirmDelayMs(claim: OverseenClaim): number | null {
  if (!claim.buyerPaidAt || !claim.feePaidAt) return null;
  return Math.max(0, claim.feePaidAt.getTime() - claim.buyerPaidAt.getTime());
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export type SellerStats = {
  sellerId: string;
  /** Every claimed win, cancelled ones included. */
  wins: number;
  /** Claimed, not ordered yet, deadline still ahead. */
  waiting: number;
  /** Claimed, not ordered, deadline gone. */
  overdue: number;
  ordered: number;
  cancelled: number;
  /** Fees on wins not cancelled that the seller hasn't confirmed receiving. */
  unconfirmedCents: number;
  medianOrderMs: number | null;
  medianConfirmMs: number | null;
};

/** Each seller's numbers, the most overdue first, then the most wins. */
export function sellerStats(claims: OverseenClaim[], now: Date): SellerStats[] {
  const by = new Map<string, OverseenClaim[]>();
  for (const claim of claims) by.set(claim.sellerId, [...(by.get(claim.sellerId) ?? []), claim]);
  return [...by.entries()]
    .map(([sellerId, rows]) => {
      const live = rows.filter((row) => row.status !== "CANCELLED");
      return {
        sellerId,
        wins: rows.length,
        waiting: live.filter((row) => row.status === "CLAIMED" && !isOverdue(row, now)).length,
        overdue: live.filter((row) => isOverdue(row, now)).length,
        ordered: live.filter(isOrdered).length,
        cancelled: rows.length - live.length,
        unconfirmedCents: live.filter((row) => !row.feePaidAt).reduce((sum, row) => sum + row.feeCents, 0),
        medianOrderMs: median(rows.map(orderDelayMs).filter((ms): ms is number => ms !== null)),
        medianConfirmMs: median(rows.map(confirmDelayMs).filter((ms): ms is number => ms !== null)),
      };
    })
    .sort((a, b) => b.overdue - a.overdue || b.wins - a.wins || a.sellerId.localeCompare(b.sellerId));
}

/** "under a minute", "45m", "3h 20m", "2d 4h". */
export function durationLabel(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

/** The All claims tab's filter. */
export const CLAIM_STATES = [
  { key: "all", label: "All" },
  { key: "open", label: "Not ordered" },
  { key: "overdue", label: "Past deadline" },
  { key: "ordered", label: "Ordered" },
  { key: "cancelled", label: "Cancelled" },
] as const;

export type ClaimState = (typeof CLAIM_STATES)[number]["key"];

export function inState(claim: Pick<OverseenClaim, "status" | "deadline">, state: ClaimState, now: Date): boolean {
  switch (state) {
    case "all":
      return true;
    case "open":
      return claim.status === "CLAIMED";
    case "overdue":
      return isOverdue(claim, now);
    case "ordered":
      return isOrdered(claim);
    case "cancelled":
      return claim.status === "CANCELLED";
  }
}
