import Link from "next/link";
import { SiteLogo } from "@/components/site-logo";
import { Chevron } from "@/components/ui/chevron";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { SECTION_TITLE } from "@/components/ui/styles";
import type { ChargeRow } from "@/lib/billing/balance";
import { shortDate } from "@/lib/format";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";
import { resolveSiteLogo } from "@/lib/site-logo";

/** With nothing to pay, a few of the latest, so the section isn't only a button. */
const PAID_FIRST = 3;

/** The member's charges: everything unpaid, then the paid ones behind a button. */
export function ChargeList({ rows }: { rows: ChargeRow[] }) {
  const unpaid = rows.filter((row) => !row.paid).length;

  return (
    <section>
      <h2 className={`${SECTION_TITLE} mb-2 min-h-9`}>Charges</h2>
      <ShowMoreList
        rows={rows.map((row) => (
          <Charge key={row.key} row={row} />
        ))}
        first={unpaid || PAID_FIRST}
        step={10}
        label={unpaid ? "Show paid charges" : "Show more charges"}
      />
    </section>
  );
}

function Charge({ row }: { row: ChargeRow }) {
  return (
    <li>
      <Link
        href={row.href}
        className="-mx-3 flex min-h-16 items-center gap-3.5 rounded-control px-3 py-2 transition-colors hover:bg-[var(--color-surface)]"
      >
        <span className="flex w-8 shrink-0 justify-center">
          {row.site && <SiteLogo site={row.site} logo={resolveSiteLogo(row.site)} height={24} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-white">{row.title}</span>
          <span className="flex flex-wrap gap-x-3.5 text-xs text-[var(--color-muted)]">
            {!row.titleHasDate && <span>{shortDate(row.date)}</span>}
            <span>{row.status}</span>
            {row.dueAt && (
              <span className="text-[var(--color-warn)]">Due {raffleTimeLabel(row.dueAt)}</span>
            )}
          </span>
        </span>
        <span
          className={`font-bold tabular-nums ${row.paid ? "text-[var(--color-muted)]" : "text-white"}`}
        >
          {money(row.cents)}
        </span>
        <Chevron className="text-[var(--color-muted)]" />
      </Link>
    </li>
  );
}
