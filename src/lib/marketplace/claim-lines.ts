import type { FeeStatus } from "@/db/queries/fees";
import type { ClaimStatus } from "@/generated/prisma/enums";
import { unitCount } from "@/lib/marketplace/listing-input";
import { money } from "@/lib/money";

/** How a claim is worded wherever it's listed: My claims, Selling, All claims and its own page. */

/** Where the order is. */
export const ORDER_WORDS: Record<ClaimStatus, string> = {
  CLAIMED: "Not ordered yet",
  ORDERED: "Ordered",
  SHIPPED: "Shipped",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

const PROGRESS = ["CLAIMED", "ORDERED", "SHIPPED", "DELIVERED"] as const;

type Win = {
  status: ClaimStatus;
  feeCents: number;
  /** The seller's word that the fee arrived. */
  feePaidAt: Date | null;
  /** The buyer's word that they sent it. */
  buyerPaidAt: Date | null;
};

/**
 * Wins claimed together, summed up in one line: how many are left once cancelled ones are set
 * aside, where the order is, and the fee.
 */
export function claimSummary(wins: readonly Win[]) {
  const live = wins.filter((win) => win.status !== "CANCELLED");
  const unpaid = live.filter((win) => !win.feePaidAt);
  const total = (some: Win[]) => some.reduce((sum, win) => sum + win.feeCents, 0);
  const fee: FeeStatus | null =
    live.length === 0
      ? null
      : unpaid.length === 0
        ? "paid"
        : unpaid.every((win) => win.buyerPaidAt)
          ? "sent"
          : "unpaid";
  return {
    wins: live.length,
    cancelled: wins.length - live.length,
    /** The furthest behind speaks for them all: not ordered yet until every one is. */
    status: PROGRESS.find((s) => live.some((win) => win.status === s)) ?? ("CANCELLED" as const),
    /** Null when every win was cancelled: nothing is owed. */
    fee,
    /** What's still owed, sent or not. */
    owedCents: total(unpaid),
    feeCents: total(live),
  };
}

/**
 * What the retailer charges for every order together, tax and shipping included. Null for a
 * single order, whose own total says it, and until each one's total is known: a sum of some of
 * them would read as all.
 */
export function ordersTotal(
  wins: readonly { status: ClaimStatus; orderTotalCents: number | null }[],
): number | null {
  const live = wins.filter((win) => win.status !== "CANCELLED");
  if (live.length < 2) return null;
  let total = 0;
  for (const win of live) {
    if (win.orderTotalCents === null) return null;
    total += win.orderTotalCents;
  }
  return total;
}

/**
 * How many wins, and what each one buys: "2 wins", "2 wins, 2 units each", "2 units". Empty for
 * one win of one unit, which goes without saying.
 */
export function winsLine(wins: number, qty: number): string {
  if (wins <= 1) return qty > 1 ? unitCount(qty) : "";
  return qty > 1 ? `${wins} wins, ${unitCount(qty)} each` : `${wins} wins`;
}

/** What the retailer charges the buyer's card, before tax and shipping: "$49.99 per unit". */
export function retailPrice(priceCents: number, units: number): string {
  return units > 1 ? `${money(priceCents)} per unit` : money(priceCents);
}

/**
 * What a win checks out with, as its claim names it. A profile's label is kept with its retailer
 * ("Target · jint4ma"), left off where that's the listing's own; an address and a card's is
 * "Home · Visa 4242".
 */
export function sourceName(label: string, siteLabel: string): string {
  const own = `${siteLabel} · `;
  return label.startsWith(own) ? label.slice(own.length) : label.replace(" · ", ", ");
}

/**
 * When it's due, under an "Arrives" heading: the order emails' "Arrives Thu, Dec 24" is
 * "Thu, Dec 24". A preorder's "Releases Fri, Dec 11" keeps its word.
 */
export function arrival(estimate: string): string {
  return estimate.trim().replace(/^Arrives\s+/, "");
}
