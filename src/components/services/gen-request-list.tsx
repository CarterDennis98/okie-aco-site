import Link from "next/link";
import { GenClaimButton } from "@/components/services/gen-request-actions";
import { GenStatusBadge, type GenViewpoint } from "@/components/services/gen-status";
import { PANEL } from "@/components/ui/styles";
import type { GenRequestRow } from "@/db/queries/services";
import { relativeTime } from "@/lib/format";
import { money } from "@/lib/money";
import { requestSummary } from "@/lib/services/messages";

/**
 * A list of generation requests: a member's own on the profiles page, or a slice of the queue on
 * the Services page. Each row links to the request's page, where everything happens.
 *
 * No "use client"; the Claim button inside is the only interactive part.
 */
export function GenRequestList({
  rows,
  viewpoint,
  empty,
  claim,
}: {
  rows: GenRequestRow[];
  viewpoint: GenViewpoint;
  empty: string;
  /** Show Claim on each row: the queue's open list. A reason blocks it (no payment info). */
  claim?: { blockedReason: string | null };
}) {
  if (rows.length === 0) {
    return <p className="text-sm text-[var(--color-muted)]">{empty}</p>;
  }
  const now = new Date();
  return (
    <ul className={`${PANEL} divide-y divide-[var(--color-edge)] overflow-hidden`}>
      {rows.map((row) => {
        const summary = requestSummary(
          {
            kind: row.kind,
            emailSource: row.emailSource,
            emailCount: row.emailCount,
            wantsTarget: row.wantsTarget,
            wantsPkc: row.wantsPkc,
          },
          viewpoint === "member" ? "your" : "their",
        );
        const meta = [
          viewpoint === "staff" ? row.memberName : null,
          `sent ${relativeTime(row.createdAt, now)}`,
          row.claimerName && row.status !== "OPEN" ? `claimed by ${row.claimerName}` : null,
          row.specialName,
        ].filter(Boolean);
        return (
          <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1">
              <Link
                href={`/dashboard/services/${row.id}`}
                className="text-sm font-semibold text-white underline-offset-2 hover:underline"
              >
                #{row.number} · {summary}
              </Link>
              <p className="mt-0.5 text-xs text-[var(--color-muted)]">{meta.join(" · ")}</p>
            </div>
            <span className="text-sm font-semibold tabular-nums text-[var(--color-fg)]">
              {money(row.totalCents)}
            </span>
            <GenStatusBadge status={row.status} viewpoint={viewpoint} />
            {claim && row.status === "OPEN" && (
              <GenClaimButton id={row.id} number={row.number} blockedReason={claim.blockedReason} />
            )}
          </li>
        );
      })}
    </ul>
  );
}
