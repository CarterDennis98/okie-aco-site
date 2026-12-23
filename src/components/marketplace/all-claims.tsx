import Link from "next/link";
import { Chevron } from "@/components/ui/chevron";
import { ShowMoreList } from "@/components/ui/show-more-list";
import {
  LIST_HEAD,
  LIST_ROW,
  LIST_ROW_OFF,
  LIST_ROW_ON,
  SECTION_TITLE,
  TABLE_HEAD,
  TILE,
  TILE_OFF,
  TILE_ON,
} from "@/components/ui/styles";
import type { OverseenClaimRow } from "@/db/queries/marketplace";
import { claimSummary, ORDER_WORDS, winsLine } from "@/lib/marketplace/claim-lines";
import { productTitle } from "@/lib/marketplace/listing-input";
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
import { raffleTimeLabel } from "@/lib/raffles/time";

/** How many claims show before "Show more". */
const FIRST = 30;

const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(11.5rem,2.8fr)_minmax(5rem,.8fr)_minmax(5rem,.8fr)_minmax(6.5rem,.8fr)_minmax(7.5rem,.8fr)_minmax(11.5rem,1.5fr)_minmax(4.5rem,.5fr)_1rem] lg:gap-x-4";

/** The sellers' table, and what each number counts. */
const HEADINGS: { label: string; tip?: string }[] = [
  { label: "Not ordered", tip: "Claimed, with the deadline still ahead" },
  { label: "Past deadline", tip: "Not ordered by the listing’s deadline" },
  { label: "Ordered" },
  { label: "Cancelled" },
  { label: "Time to order", tip: "Median, from the fee being paid to the order" },
  { label: "Time to confirm fee", tip: "Median, from the buyer marking it paid" },
  { label: "Fees not confirmed" },
];

/**
 * The operator's All claims tab: every seller's numbers, then every claim, each opening its page.
 * A seller's row narrows the claims to theirs. The page shows it to the operator alone.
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
  if (claims.length === 0) {
    return (
      <p className="py-20 text-center text-xl font-bold tracking-tight text-white">No claims yet</p>
    );
  }
  const names = new Map(claims.map((claim) => [claim.sellerId, claim.sellerName]));
  const batches = new Map<string, OverseenClaimRow[]>();
  for (const claim of claims) {
    if ((seller && claim.sellerId !== seller) || !inState(claim, state, now)) continue;
    batches.set(claim.batchId, [...(batches.get(claim.batchId) ?? []), claim]);
  }

  return (
    <>
      <section className="mt-6">
        <h2 className={`${SECTION_TITLE} min-h-11`}>Sellers</h2>
        {/* From `lg` it fits, and a box that scrolls sideways would keep its header from sticking. */}
        <div className="-mx-5 overflow-x-auto px-5 lg:overflow-visible">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className={TABLE_HEAD}>
              <tr className="h-11 text-right">
                <th scope="col" className="text-left">
                  Seller
                </th>
                {HEADINGS.map(({ label, tip }) => (
                  <th key={label} scope="col" data-tip={tip} className="pl-4">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sellerStats(claims, now).map((row) => {
                const picked = row.sellerId === seller;
                const cells: [string, string | number | null][] = [
                  ["waiting", row.waiting || null],
                  ["overdue", row.overdue || null],
                  ["ordered", row.ordered || null],
                  ["cancelled", row.cancelled || null],
                  ["order", row.medianOrderMs === null ? null : durationLabel(row.medianOrderMs)],
                  [
                    "confirm",
                    row.medianConfirmMs === null ? null : durationLabel(row.medianConfirmMs),
                  ],
                  ["fees", row.unconfirmedCents ? money(row.unconfirmedCents) : null],
                ];
                return (
                  <tr
                    key={row.sellerId}
                    className={`relative h-13 border-b border-[var(--color-edge)] text-right tabular-nums transition-colors ${picked ? LIST_ROW_ON : LIST_ROW_OFF}`}
                  >
                    <th scope="row" className="text-left font-semibold text-white">
                      <Link
                        href={hrefFor({ seller: picked ? "" : row.sellerId })}
                        scroll={false}
                        aria-current={picked ? "true" : undefined}
                        className="underline decoration-[var(--color-edge-strong)] underline-offset-4 after:absolute after:inset-0"
                      >
                        {names.get(row.sellerId)}
                      </Link>
                    </th>
                    {cells.map(([key, value]) => (
                      <td
                        key={key}
                        className={`pl-4 ${key === "overdue" ? "text-[var(--color-warn)]" : ""}`}
                      >
                        {value}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-10">
        <div className="flex min-h-11 flex-wrap items-center gap-x-5">
          <h2 className={SECTION_TITLE}>
            {names.has(seller) ? `${names.get(seller)}’s claims` : "Claims"}
          </h2>
          {seller && (
            <Link
              href={hrefFor({ seller: "" })}
              scroll={false}
              className="inline-flex min-h-11 items-center text-sm underline decoration-[var(--color-edge-strong)] underline-offset-2 hover:text-white"
            >
              Show every seller
            </Link>
          )}
        </div>
        <nav aria-label="Which claims" className="mt-2 flex flex-wrap gap-2">
          {CLAIM_STATES.map((option) => (
            <Link
              key={option.key}
              href={hrefFor({ state: option.key })}
              scroll={false}
              aria-current={option.key === state ? "page" : undefined}
              className={`${TILE} ${option.key === state ? TILE_ON : TILE_OFF}`}
            >
              {option.label}
            </Link>
          ))}
        </nav>

        {batches.size === 0 ? (
          <p role="status" className="py-14 text-center text-sm text-[var(--color-muted)]">
            No claims here
          </p>
        ) : (
          <>
            <div aria-hidden className={`mt-2 hidden h-12 ${LIST_HEAD} ${COLUMNS}`}>
              <span>Product</span>
              <span>Buyer</span>
              <span>Seller</span>
              <span>Fee</span>
              <span>Order</span>
              <span>Order by</span>
              <span>Ordered in</span>
            </div>
            <div className="mt-4 lg:mt-0">
              <ShowMoreList
                // The rest start folded again under another filter.
                key={`${seller}:${state}`}
                first={FIRST}
                step={FIRST}
                label="Show more"
                rows={[...batches.values()].map((wins) => (
                  <Row key={wins[0].batchId} wins={wins} now={now} />
                ))}
              />
            </div>
          </>
        )}
      </section>
    </>
  );
}

/** Wins claimed together: what, who from whom, and how it's going against the deadline. */
function Row({ wins, now }: { wins: OverseenClaimRow[]; now: Date }) {
  const { batchId, buyerName, sellerName, listing, deadline } = wins[0];
  const { fee, owedCents, feeCents, status, wins: live } = claimSummary(wins);
  const count = winsLine(live || wins.length, listing.qty);
  const late = wins.some((win) => isOverdue(win, now));
  const took = median(wins.map(orderDelayMs).filter((ms) => ms !== null));
  const by = status === "CLAIMED" ? `${late ? "Was due " : ""}${raffleTimeLabel(deadline)}` : null;
  const tone = late ? "text-[var(--color-warn)]" : "";
  return (
    <li
      className={`${LIST_ROW} ${LIST_ROW_OFF} min-h-[4.75rem] py-2 lg:min-h-13 lg:py-1 ${COLUMNS}`}
    >
      <div className="min-w-0 flex-1">
        <Link
          href={`/dashboard/marketplace/claims/${batchId}`}
          className="font-semibold break-words text-white after:absolute after:inset-0"
        >
          {productTitle(listing)}
        </Link>
        {count && <span className="ml-2 text-[var(--color-muted)]">{count}</span>}
        <p className="text-xs text-[var(--color-muted)] lg:hidden">
          {buyerName} from {sellerName}
        </p>
        <p className={`text-xs lg:hidden ${tone || "text-[var(--color-muted)]"}`}>
          {by ?? ORDER_WORDS[status]}
        </p>
      </div>
      <span className="hidden truncate lg:block">{buyerName}</span>
      <span className="hidden truncate lg:block">{sellerName}</span>
      <span className="hidden tabular-nums lg:block">
        {fee && `${money(owedCents || feeCents)} ${fee}`}
      </span>
      <span className="hidden lg:block">{ORDER_WORDS[status]}</span>
      <span className={`hidden lg:block ${tone}`}>{by}</span>
      <span className="hidden lg:block">{took === null ? "" : durationLabel(took)}</span>
      <Chevron className="text-[var(--color-muted)]" />
    </li>
  );
}
