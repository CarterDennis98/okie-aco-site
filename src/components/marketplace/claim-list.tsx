import Link from "next/link";
import { ClaimStatusBadge, FeeBadge } from "@/components/marketplace/claim-status";
import { Fact, Facts } from "@/components/ui/facts";
import { Status } from "@/components/ui/status";
import { PANEL } from "@/components/ui/styles";
import type { ClaimRow } from "@/db/queries/marketplace";
import { checkoutLine, dueLine, winsLine } from "@/lib/marketplace/claim-lines";
import { marketSiteLabel, productTitle } from "@/lib/marketplace/listing-input";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * The buyer's claims on My claims, a claim batch to a row: the product, where it's at, and its
 * details one to a line -- how many, the site, the seller, any fee still owed, what it checks out
 * with, and when it's due.
 *
 * On a phone the status sits under the product's name and the details under that, each with the
 * row's whole width; until 2026-12-12 they shared one line of "·" that the status chips squeezed
 * into a narrow column. From `sm` up, the status sits to the right. No "use client".
 */
export function ClaimList({ claims }: { claims: ClaimRow[] }) {
  if (claims.length === 0) {
    return (
      <p className={`${PANEL} px-5 py-6 text-sm text-[var(--color-muted)]`}>
        You haven&rsquo;t claimed anything yet.
      </p>
    );
  }
  const batches = new Map<string, ClaimRow[]>();
  for (const claim of claims)
    batches.set(claim.batchId, [...(batches.get(claim.batchId) ?? []), claim]);
  return (
    <ul className={`${PANEL} divide-y divide-[var(--color-edge)] overflow-hidden`}>
      {[...batches.entries()].map(([batchId, rows]) => {
        const first = rows[0];
        const live = rows.filter((r) => r.status !== "CANCELLED");
        const owing = live.filter((r) => !r.feePaidAt);
        const unpaid = owing.reduce((sum, r) => sum + r.feeCents, 0);
        // Marked paid by the buyer, waiting on the seller to say it arrived.
        const sent = owing.length > 0 && owing.every((r) => r.buyerPaidAt);
        // Due by the listing's deadline, while the seller still has an order to place.
        const payBy =
          unpaid > 0 && !sent && live.some((r) => r.status === "CLAIMED")
            ? first.listing.deadline
            : null;
        // The furthest-behind live claim speaks for the batch: "Waiting" until all are ordered.
        const order = ["CLAIMED", "ORDERED", "SHIPPED", "DELIVERED"] as const;
        const status = live.length
          ? (order.find((s) => live.some((r) => r.status === s)) ?? "CANCELLED")
          : "CANCELLED";
        // Target's word, from its emails: whether it's a preorder, and when it's due.
        const preorder = live.some((r) => r.preorder);
        const estimate = live.find(
          (r) => (r.status === "ORDERED" || r.status === "SHIPPED") && r.estimate,
        )?.estimate;
        const due = estimate ? dueLine(estimate) : null;
        const site = marketSiteLabel(first.listing.siteKey);
        // What the seller checks out with: one for all, or a profile per win, Win 1's first
        // (rows come newest first; a batch's wins are made a millisecond apart, in order).
        const sources = [...(live.length ? live : rows)]
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map((r) => r.sourceLabel);
        return (
          <li
            key={batchId}
            className="grid gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:px-5"
          >
            <p className="min-w-0 sm:col-start-1 sm:row-start-1">
              <Link
                href={`/dashboard/marketplace/claims/${batchId}`}
                className="text-sm font-semibold text-white underline-offset-2 hover:underline"
              >
                {productTitle(first.listing)}
              </Link>
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:justify-end sm:self-start">
              <ClaimStatusBadge status={status} />
              {live.length > 0 && <FeeBadge paid={unpaid === 0} sent={sent} />}
              {preorder && <Status tone="neutral">Preorder</Status>}
            </div>
            <Facts className="text-xs sm:col-start-1 sm:row-start-2">
              <Fact label="Quantity">
                {winsLine(rows.length, first.listing.qty, rows.length - live.length)}
              </Fact>
              <Fact label="Site">{site}</Fact>
              <Fact label="Seller">{first.sellerName}</Fact>
              {unpaid > 0 && !sent && (
                <Fact label="Fee" warn>
                  <span className="tabular-nums">{money(unpaid)}</span> owed
                </Fact>
              )}
              {payBy && <Fact label="Pay by">{raffleTimeLabel(payBy)}</Fact>}
              <Fact label="Checkout">{checkoutLine(sources, site)}</Fact>
              {due && <Fact label={due.label}>{due.date}</Fact>}
            </Facts>
          </li>
        );
      })}
    </ul>
  );
}
