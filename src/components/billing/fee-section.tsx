import Link from "next/link";
import { Status } from "@/components/ui/status";
import { PANEL, SECTION_BAR, SECTION_TITLE, TABLE_HEAD } from "@/components/ui/styles";
import type { AdminFees, FeeFilter, FeeRow } from "@/db/queries/fees";
import { count } from "@/lib/format";
import { money } from "@/lib/money";

/**
 * /admin/charges' Generation and Marketplace fees, under the page's own payee, status, member
 * and date filters.
 *
 * Read-only: neither is a bill. Each is owed to whoever took the request or sold the win, and
 * that person confirms it on the request or the claim, so every row links there.
 *
 * No "use client": the page renders it below the PAS charges.
 */

const cell = "px-3 py-2.5 text-left align-middle";

const FEE_DAY: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", timeZone: "America/Chicago" };

/** "Dec 3": the day a fee became owed, in Central like every date on the site. */
function feeDay(date: Date): string {
  return new Intl.DateTimeFormat("en-US", FEE_DAY).format(date);
}

/** The member Charges list's words and tones: Unpaid, Sent (marked paid, not yet confirmed), Paid. */
function FeeStatus({ status }: { status: FeeRow["status"] }) {
  if (status === "paid") return <Status tone="good">Paid</Status>;
  if (status === "sent") return <Status tone="warn">Sent</Status>;
  return <Status tone="brand">Unpaid</Status>;
}

export function FeeSection({ fees, filter, viewerId }: { fees: AdminFees; filter: FeeFilter; viewerId: string }) {
  const { totals } = fees;
  return (
    <section className="mt-12">
      <h2 className={`${SECTION_TITLE} mb-2`}>
        <span aria-hidden className={SECTION_BAR} />
        Generation and Marketplace fees
      </h2>
      <p className="text-xs text-[var(--color-muted)]">
        Paid to whoever took the request or sold the win, and confirmed on its page.{" "}
        {totals.owedCount > 0 && (
          <>
            <span className="font-semibold text-white tabular-nums">{money(totals.owedCents)}</span> owed
            {totals.sentCount > 0 && (
              <>
                {" "}
                (<span className="text-[var(--color-warn)] tabular-nums">{money(totals.sentCents)}</span> marked sent)
              </>
            )}{" "}
            ·{" "}
          </>
        )}
        <span className="font-semibold text-white tabular-nums">{money(totals.paidCents)}</span> collected.
      </p>

      {fees.rows.length === 0 ? (
        <p className={`${PANEL} mt-4 px-5 py-8 text-center text-sm text-[var(--color-muted)]`}>
          {filter === "claimed"
            ? "Nothing marked sent. A Marketplace buyer who presses Mark paid shows up here."
            : "No fees match this filter."}
        </p>
      ) : (
        <div className={`${PANEL} mt-4 overflow-x-auto`}>
          <table className="w-full min-w-[46rem] text-sm">
            <thead>
              <tr className={`${TABLE_HEAD} border-b border-[var(--color-edge)]`}>
                <th className={cell}>Member</th>
                <th className={cell}>For</th>
                <th className={cell}>Owed to</th>
                <th className={cell}>Status</th>
                <th className={`${cell} text-right`}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {fees.rows.map((fee) => (
                <tr key={`${fee.kind}-${fee.id}`} className="border-b border-[var(--color-edge)] last:border-0">
                  <td className={`${cell} text-white`}>{fee.memberName}</td>
                  <td className={cell}>
                    <Link href={fee.href} className="text-white underline-offset-2 hover:underline">
                      {fee.title}
                    </Link>
                    <span className="block text-xs text-[var(--color-muted)]">
                      {fee.detail} · {feeDay(fee.date)}
                    </span>
                  </td>
                  <td className={`${cell} text-[var(--color-fg)]`}>{fee.payeeId === viewerId ? "You" : fee.payeeName}</td>
                  <td className={cell}>
                    <FeeStatus status={fee.status} />
                  </td>
                  <td className={`${cell} text-right font-semibold text-white tabular-nums`}>
                    {money(fee.status === "paid" ? fee.totalCents : fee.owedCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {fees.matching > fees.rows.length && (
        <p className="mt-2 text-xs text-[var(--color-muted)]">
          Showing the newest {count(fees.rows.length)} of {count(fees.matching)}.
        </p>
      )}
    </section>
  );
}
