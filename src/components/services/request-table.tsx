import Link from "next/link";
import type { ReactNode } from "react";
import { Chevron } from "@/components/ui/chevron";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { LIST_ROW, LIST_ROW_OFF } from "@/components/ui/styles";
import type { GenRequestRow } from "@/db/queries/services";
import { relativeTime } from "@/lib/format";
import { money } from "@/lib/money";
import { requestSummary } from "@/lib/services/messages";
import { statusWord } from "@/lib/services/status";

/**
 * Account requests, a row each: a member's own on the Profiles page, or part of the queue on the
 * Services page. Each opens the request's page. No "use client".
 */

const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(18rem,3fr)_minmax(7rem,1fr)_minmax(8rem,1fr)_minmax(5rem,.6fr)_minmax(6rem,.8fr)_1rem] lg:gap-x-6";

const HEADS = { member: "Member", claimer: "Claimed by", sent: "Sent" };

export function RequestTable({
  rows,
  mine = false,
  columns,
  first,
  now,
  action,
}: {
  rows: GenRequestRow[];
  /** The reader's own requests, so theirs to pay. */
  mine?: boolean;
  /** The two columns between what was asked for and what it costs. */
  columns: [keyof typeof HEADS, keyof typeof HEADS];
  /** How many show before "Show more". */
  first: number;
  now: Date;
  /** Something to press on each row, in place of its status. */
  action?: (row: GenRequestRow) => ReactNode;
}) {
  const cell = (row: GenRequestRow, column: keyof typeof HEADS) =>
    column === "member"
      ? row.memberName
      : column === "claimer"
        ? row.claimerName
        : relativeTime(row.createdAt, now);
  return (
    <>
      <div
        aria-hidden
        className={`hidden h-11 items-center text-xs font-semibold text-[var(--color-muted)] ${COLUMNS}`}
      >
        <span>Request</span>
        <span>{HEADS[columns[0]]}</span>
        <span>{HEADS[columns[1]]}</span>
        <span className="text-right">Total</span>
        {!action && <span>Status</span>}
      </div>
      <ShowMoreList
        first={first}
        step={first * 2}
        label="Show more"
        rows={rows.map((row) => {
          const status = statusWord(row, mine);
          const tone =
            mine && row.status === "CLAIMED"
              ? "text-[var(--color-warn)]"
              : row.status === "CANCELLED"
                ? "text-[var(--color-muted)]"
                : "";
          return (
            <li
              key={row.id}
              className={`${LIST_ROW} ${LIST_ROW_OFF} min-h-[4.5rem] py-2 lg:min-h-13 lg:py-1 ${COLUMNS}`}
            >
              <div className="min-w-0 flex-1">
                <Link
                  href={`/dashboard/services/${row.id}`}
                  className="font-semibold break-words text-white after:absolute after:inset-0"
                >
                  {requestSummary(row, mine ? "your" : "their")}
                </Link>
                <p className="text-xs text-[var(--color-muted)] lg:hidden">
                  {!mine && `${row.memberName}, `}
                  {action ? (
                    `sent ${relativeTime(row.createdAt, now)}`
                  ) : (
                    <span className={tone}>{mine ? status : status.toLowerCase()}</span>
                  )}
                </p>
              </div>
              <span className="hidden min-w-0 break-words lg:block">{cell(row, columns[0])}</span>
              <span className="hidden min-w-0 break-words lg:block">{cell(row, columns[1])}</span>
              <span className="text-right tabular-nums">{money(row.totalCents)}</span>
              {action ? (
                // Above the row's link.
                <div className="relative z-10 empty:hidden lg:empty:block">{action(row)}</div>
              ) : (
                <span className={`hidden lg:block ${tone}`}>{status}</span>
              )}
              <Chevron className="text-[var(--color-muted)]" />
            </li>
          );
        })}
      />
    </>
  );
}
