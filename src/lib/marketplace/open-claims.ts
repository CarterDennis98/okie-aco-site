import type { FeeStatus } from "@/db/queries/fees";
import type { ClaimStatus } from "@/generated/prisma/enums";
import { claimSummary } from "@/lib/marketplace/claim-lines";
import { productTitle } from "@/lib/marketplace/listing-input";

/**
 * A seller's OPEN claims: wins waiting to be ordered, and ordered ones whose fee isn't confirmed.
 * How the Selling tab lists them, and which it starts with ticked. Exporting is claim-export.ts.
 *
 * Pure: the rows come from getOpenClaims, and the list is a client component.
 */

/** One purchase: the wins a buyer claimed together that still need the seller. */
export type OpenClaim = {
  /** The claim batch: its page, and what an export asks for it by. */
  batchId: string;
  buyerId: string;
  buyerName: string;
  /** What the exported profiles are named after, so shown wherever it isn't the name itself. */
  buyerUsername: string;
  siteKey: string;
  product: string;
  /** Units in each win. */
  qty: number;
  /** Wins still to be ordered. None once only the fee is outstanding. */
  toOrder: number;
  /** The wins its fee is for. */
  wins: number;
  /** Of the ones to order, those whose card is still held: the profiles an export of it holds. */
  profiles: number;
  fee: FeeStatus;
  /** What's still owed, or what was paid once it all has been. */
  feeCents: number;
  deadline: Date;
  /** Paid for, in time, and exportable: what starts ticked. */
  ready: boolean;
};

type OpenWin = {
  batchId: string;
  buyerId: string;
  status: ClaimStatus;
  feeCents: number;
  feePaidAt: Date | null;
  buyerPaidAt: Date | null;
  cardErasedAt: Date | null;
  buyer: { username: string; globalName: string | null };
  listing: {
    siteKey: string;
    name: string;
    setName: string | null;
    qty: number;
    deadline: Date;
  };
};

/**
 * Open wins, oldest first, as the list shows them: a row per purchase.
 *
 * The soonest deadline comes first. After those, the ones whose deadline has passed, the latest
 * first: the retailer's window to buy has closed, so they have most likely been ordered already
 * and never marked. They can still be ticked, but never start that way -- an old buyer's card in
 * this week's file is a wrong charge. Last, the ones whose card has been erased (14 days
 * unordered), which have nothing to export until the buyer picks one again.
 */
export function openClaims(rows: readonly OpenWin[], now: Date): OpenClaim[] {
  const batches = new Map<string, OpenWin[]>();
  for (const row of rows) {
    const batch = batches.get(row.batchId);
    if (batch) batch.push(row);
    else batches.set(row.batchId, [row]);
  }

  const claims = [...batches.values()].map((wins): OpenClaim => {
    // Claimed together, so one buyer and one listing's terms (claimListings).
    const { batchId, buyerId, buyer, listing } = wins[0];
    const { fee, owedCents, feeCents } = claimSummary(wins);
    const toOrder = wins.filter((win) => win.status === "CLAIMED");
    const profiles = toOrder.filter((win) => !win.cardErasedAt).length;
    return {
      batchId,
      buyerId,
      buyerName: buyer.globalName ?? buyer.username,
      buyerUsername: buyer.username,
      siteKey: listing.siteKey,
      product: productTitle(listing),
      qty: listing.qty,
      toOrder: toOrder.length,
      wins: wins.length,
      profiles,
      // Cancelled wins are never among them, so there's always a fee.
      fee: fee ?? "paid",
      feeCents: owedCents || feeCents,
      deadline: listing.deadline,
      ready: fee === "paid" && profiles > 0 && listing.deadline > now,
    };
  });

  const place = (claim: OpenClaim) => (claim.profiles === 0 ? 2 : claim.deadline > now ? 0 : 1);
  return claims.sort((a, b) => {
    if (place(a) !== place(b)) return place(a) - place(b);
    const sooner = a.deadline.getTime() - b.deadline.getTime();
    return place(a) === 0 ? sooner : -sooner;
  });
}
