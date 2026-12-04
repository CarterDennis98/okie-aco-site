import Link from "next/link";
import { FeeBadge } from "@/components/marketplace/claim-status";
import {
  COUNT_WARN,
  FILTER,
  FILTER_GROUP,
  FILTER_OFF,
  FILTER_ON,
  PANEL,
  SECTION_BAR,
  SECTION_TITLE,
} from "@/components/ui/styles";
import type { FeeFilter, FeeList } from "@/db/queries/fees";
import { count } from "@/lib/format";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * A seller's Marketplace fees, on their Selling tab: what buyers owe them for the wins they
 * claimed, and what's been paid.
 *
 * Read-only, like every fee list. The seller confirms a fee arrived on the claim itself, beside
 * the order, so every row opens its claim. A fee the buyer has marked sent is the one waiting on
 * the seller, so its filter carries the count.
 *
 * No "use client": the Marketplace page renders it, filter links and all.
 */

/** The filters as a seller reads them. Owed comes first: it's the default. */
export const SELLER_FEE_FILTERS: readonly { key: FeeFilter; label: string }[] = [
  { key: "unpaid", label: "Owed" },
  { key: "claimed", label: "To confirm" },
  { key: "paid", label: "Paid" },
  { key: "all", label: "Everything" },
];

const EMPTY: Record<FeeFilter, string> = {
  unpaid: "Nobody owes you anything right now.",
  claimed: "Nothing to confirm. When a buyer presses Mark paid, it shows up here.",
  paid: "No fees paid yet.",
  all: "No fees yet. Each claim on your wins adds one here.",
};

/** "Dec 3": the day it became owed, in Central like every date on the site. */
const DAY: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  timeZone: "America/Chicago",
};

export function SellerFees({
  fees,
  filter,
  hrefFor,
}: {
  fees: FeeList;
  filter: FeeFilter;
  /** The Selling tab under another filter, everything else kept. */
  hrefFor: (filter: FeeFilter) => string;
}) {
  const { totals } = fees;
  return (
    <section className="mt-8">
      <h2 className={`${SECTION_TITLE} mb-2`}>
        <span aria-hidden className={SECTION_BAR} />
        Fees owed to you
      </h2>
      <p className="text-xs text-[var(--color-muted)]">
        Buyers pay you directly; open a claim to confirm its fee arrived.{" "}
        <span className="font-semibold text-white tabular-nums">{money(totals.owedCents)}</span>{" "}
        owed
        {totals.sentCount > 0 && (
          <>
            {" "}
            (
            <span className="text-[var(--color-warn)] tabular-nums">
              {money(totals.sentCents)}
            </span>{" "}
            marked sent)
          </>
        )}{" "}
        · <span className="font-semibold text-white tabular-nums">{money(totals.paidCents)}</span>{" "}
        paid.
      </p>

      <nav aria-label="Fees" className={`${FILTER_GROUP} mt-3`}>
        {SELLER_FEE_FILTERS.map((f) => (
          <Link
            key={f.key}
            href={hrefFor(f.key)}
            scroll={false}
            aria-current={filter === f.key ? "page" : undefined}
            className={`${FILTER} ${filter === f.key ? FILTER_ON : FILTER_OFF}`}
          >
            {f.label}
            {f.key === "claimed" && totals.sentCount > 0 && (
              <>
                <span aria-hidden className={COUNT_WARN}>
                  {totals.sentCount}
                </span>
                <span className="sr-only">, {totals.sentCount} waiting on you</span>
              </>
            )}
          </Link>
        ))}
      </nav>

      {fees.rows.length === 0 ? (
        <p className={`${PANEL} mt-3 px-5 py-6 text-sm text-[var(--color-muted)]`}>
          {EMPTY[filter]}
        </p>
      ) : (
        <ul className={`${PANEL} mt-3 divide-y divide-[var(--color-edge)] overflow-hidden`}>
          {fees.rows.map((fee) => (
            <li key={fee.id}>
              <Link
                href={fee.href}
                className="group flex items-center gap-4 px-4 py-3 transition-colors hover:bg-[var(--color-elevated)]/40 sm:px-5"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                    {fee.title}
                    <FeeBadge paid={fee.status === "paid"} sent={fee.status === "sent"} />
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                    {fee.memberName} · {new Intl.DateTimeFormat("en-US", DAY).format(fee.date)}
                    {fee.status === "sent"
                      ? " · confirm it arrived"
                      : fee.status === "unpaid" && fee.dueAt
                        ? ` · due ${raffleTimeLabel(fee.dueAt)}`
                        : ""}
                  </p>
                </div>
                <span className="text-base font-bold text-white tabular-nums">
                  {money(fee.status === "paid" ? fee.totalCents : fee.owedCents)}
                </span>
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-4 shrink-0 text-[var(--color-muted)] transition-[color,transform] duration-200 group-hover:text-[var(--color-fg)] motion-safe:group-hover:translate-x-0.5"
                >
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {fees.matching > fees.rows.length && (
        <p className="mt-2 text-xs text-[var(--color-muted)]">
          Showing the newest {count(fees.rows.length)} of {count(fees.matching)}.
        </p>
      )}
    </section>
  );
}
