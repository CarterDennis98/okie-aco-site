import Link from "next/link";
import { ClaimStatusBadge, FeeBadge } from "@/components/marketplace/claim-status";
import { FILTER, FILTER_GROUP, FILTER_OFF, FILTER_ON, PANEL, SECTION_BAR, SECTION_TITLE, TABLE_HEAD } from "@/components/ui/styles";
import type { OverseenClaimRow } from "@/db/queries/marketplace";
import { relativeTime } from "@/lib/format";
import { timeUntil } from "@/lib/marketplace/deadline";
import { marketSiteLabel, productTitle } from "@/lib/marketplace/listing-input";
import {
  CLAIM_STATES,
  durationLabel,
  inState,
  isOverdue,
  median,
  orderDelayMs,
  sellerStats,
  type ClaimState,
} from "@/lib/marketplace/oversight";
import { money } from "@/lib/money";

/**
 * The operator's All claims tab: every seller's numbers, then every claim, a claim batch to a
 * row, opening the claim's page (its admin view). The page shows it to the operator alone.
 */
export function AllClaims({
  claims,
  state,
  seller,
  now,
  hrefFor,
}: {
  claims: OverseenClaimRow[];
  state: ClaimState;
  seller: string;
  now: Date;
  hrefFor: (next: { state?: ClaimState; seller?: string }) => string;
}) {
  const stats = sellerStats(claims, now);
  const names = new Map(claims.map((claim) => [claim.sellerId, claim.sellerName]));
  const shown = claims.filter((claim) => (!seller || claim.sellerId === seller) && inState(claim, state, now));
  const batches = new Map<string, OverseenClaimRow[]>();
  for (const claim of shown) batches.set(claim.batchId, [...(batches.get(claim.batchId) ?? []), claim]);
  const sellerName = seller ? (names.get(seller) ?? seller) : null;

  return (
    <>
      <section className="mt-6">
        <h2 className={`${SECTION_TITLE} mb-1`}>
          <span aria-hidden className={SECTION_BAR} />
          Sellers
        </h2>
        <p className="mb-3 text-xs text-[var(--color-muted)]">
          Waiting: not ordered yet, deadline still ahead. Past deadline: not ordered by the raffle&rsquo;s
          checkout deadline. Time to order runs from the buyer marking the fee paid (or the seller
          confirming it) to the order; both times are medians.
        </p>
        {stats.length === 0 ? (
          <p className={`${PANEL} px-5 py-6 text-sm text-[var(--color-muted)]`}>Nobody has claimed anything yet.</p>
        ) : (
          <div className={`${PANEL} overflow-x-auto`}>
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr className={`${TABLE_HEAD} border-b border-[var(--color-edge)] text-left`}>
                  <th className="px-4 py-2">Seller</th>
                  <th className="px-2 py-2 text-right">Wins</th>
                  <th className="px-2 py-2 text-right">Waiting</th>
                  <th className="px-2 py-2 text-right">Past deadline</th>
                  <th className="px-2 py-2 text-right">Ordered</th>
                  <th className="px-2 py-2 text-right">Cancelled</th>
                  <th className="px-2 py-2 text-right">Time to order</th>
                  <th className="px-2 py-2 text-right">Confirms fee in</th>
                  <th className="px-4 py-2 text-right">Fees unconfirmed</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {stats.map((row) => (
                  <tr key={row.sellerId} className="border-b border-[var(--color-edge)] last:border-0">
                    <td className="px-4 py-2">
                      <Link
                        href={hrefFor({ seller: row.sellerId === seller ? "" : row.sellerId })}
                        aria-current={row.sellerId === seller ? "true" : undefined}
                        className={`underline-offset-2 hover:underline ${row.sellerId === seller ? "font-semibold text-white" : "text-[var(--color-fg)]"}`}
                      >
                        {names.get(row.sellerId) ?? row.sellerId}
                      </Link>
                    </td>
                    <td className="px-2 py-2 text-right">{row.wins}</td>
                    <td className="px-2 py-2 text-right">{row.waiting}</td>
                    <td className={`px-2 py-2 text-right ${row.overdue > 0 ? "font-semibold text-[var(--color-warn)]" : ""}`}>
                      {row.overdue}
                    </td>
                    <td className="px-2 py-2 text-right">{row.ordered}</td>
                    <td className="px-2 py-2 text-right">{row.cancelled}</td>
                    <td className="px-2 py-2 text-right">{row.medianOrderMs === null ? "—" : durationLabel(row.medianOrderMs)}</td>
                    <td className="px-2 py-2 text-right">{row.medianConfirmMs === null ? "—" : durationLabel(row.medianConfirmMs)}</td>
                    <td className="px-4 py-2 text-right">{row.unconfirmedCents > 0 ? money(row.unconfirmedCents) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="mt-8">
        <h2 className={`${SECTION_TITLE} mb-3`}>
          <span aria-hidden className={SECTION_BAR} />
          Claims
        </h2>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <nav aria-label="Filter claims" className={FILTER_GROUP}>
            {CLAIM_STATES.map((option) => (
              <Link
                key={option.key}
                href={hrefFor({ state: option.key })}
                aria-current={option.key === state ? "page" : undefined}
                className={`${FILTER} ${option.key === state ? FILTER_ON : FILTER_OFF}`}
              >
                {option.label}
              </Link>
            ))}
          </nav>
          {sellerName && (
            <p className="text-xs text-[var(--color-muted)]">
              {sellerName}&rsquo;s only ·{" "}
              <Link href={hrefFor({ seller: "" })} className="underline underline-offset-2 hover:text-[var(--color-fg)]">
                every seller
              </Link>
            </p>
          )}
        </div>

        {batches.size === 0 ? (
          <p className={`${PANEL} px-5 py-6 text-sm text-[var(--color-muted)]`}>No claims match.</p>
        ) : (
          <ul className={`${PANEL} divide-y divide-[var(--color-edge)] overflow-hidden`}>
            {[...batches.entries()].map(([batchId, rows]) => (
              <BatchRow key={batchId} batchId={batchId} rows={rows} now={now} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/** One claim batch: what, who from whom, and how it's going against the deadline. */
function BatchRow({ batchId, rows, now }: { batchId: string; rows: OverseenClaimRow[]; now: Date }) {
  const first = rows[0];
  const live = rows.filter((row) => row.status !== "CANCELLED");
  const owing = live.filter((row) => !row.feePaidAt);
  const sent = owing.length > 0 && owing.every((row) => row.buyerPaidAt);
  const order = ["CLAIMED", "ORDERED", "SHIPPED", "DELIVERED"] as const;
  const status = live.length ? (order.find((s) => live.some((row) => row.status === s)) ?? "CANCELLED") : "CANCELLED";
  const overdue = live.some((row) => isOverdue(row, now));
  const waiting = live.some((row) => row.status === "CLAIMED");
  const delay = median(rows.map((row) => orderDelayMs(row)).filter((ms): ms is number => ms !== null));
  const until = timeUntil(first.deadline, now);

  const timing = overdue
    ? `Past deadline ${relativeTime(first.deadline, now)}, not ordered`
    : waiting
      ? `Deadline ${until ?? "now"}`
      : delay !== null
        ? `Ordered in ${durationLabel(delay)}`
        : first.cancelReason
          ? `Cancelled: ${first.cancelReason}`
          : null;

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
      <div className="min-w-[14rem] flex-1">
        <Link
          href={`/dashboard/marketplace/claims/${batchId}`}
          className="text-sm font-semibold text-white underline-offset-2 hover:underline"
        >
          {rows.length > 1 ? `${rows.length} wins of ` : ""}
          {first.listing.qty > 1 ? `${first.listing.qty} × ` : ""}
          {productTitle(first.listing)}
        </Link>
        <p className="mt-0.5 text-xs text-[var(--color-muted)]">
          {first.buyerName} from {first.sellerName} · {marketSiteLabel(first.listing.siteKey)} · claimed{" "}
          {relativeTime(first.createdAt, now)}
        </p>
        {timing && (
          <p className={`mt-0.5 text-xs ${overdue ? "font-medium text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}>
            {timing}
          </p>
        )}
      </div>
      {/* Together, so on a phone they drop below the text as one line. */}
      <div className="flex items-center gap-4">
        {live.length > 0 && <FeeBadge paid={owing.length === 0} sent={sent} />}
        <ClaimStatusBadge status={status} />
      </div>
    </li>
  );
}
