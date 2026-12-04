import Link from "next/link";
import { Status } from "@/components/ui/status";
import type { FeeRow } from "@/db/queries/fees";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * A Generation or Marketplace fee in the member's Charges list: the same row as a PAS charge,
 * opening the request or the claim, where it's paid and confirmed. It always says who it goes
 * to: a person, never the operator's payment channel.
 *
 * No "use client": the dashboard renders it inside its own list.
 */

const DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "America/Chicago",
};

export function FeeChargeRow({ fee }: { fee: FeeRow }) {
  return (
    <li>
      <Link
        href={fee.href}
        className="group flex items-center gap-4 px-5 py-4 transition-colors hover:bg-[var(--color-elevated)]/40"
      >
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
            {fee.title}
            {/* The PAS row's words and tones: Unpaid, Sent (marked paid, not yet confirmed), Paid. */}
            {fee.status === "paid" ? (
              <Status tone="good">Paid</Status>
            ) : fee.status === "sent" ? (
              <Status tone="warn" title={`You marked this sent — waiting on ${fee.payeeName}`}>
                Sent
              </Status>
            ) : (
              <Status tone="brand">Unpaid</Status>
            )}
            <span className="text-xs font-medium text-[var(--color-muted)]">to {fee.payeeName}</span>
          </p>
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            {new Intl.DateTimeFormat("en-US", DATE_FORMAT).format(fee.date)} · {fee.detail}
            {fee.status === "unpaid" && fee.dueAt ? ` · pay by ${raffleTimeLabel(fee.dueAt)}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-lg font-bold text-white tabular-nums">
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
        </div>
      </Link>
    </li>
  );
}
