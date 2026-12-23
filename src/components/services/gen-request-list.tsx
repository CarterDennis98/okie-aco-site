import { GenClaimButton } from "@/components/services/gen-request-actions";
import { genNeedsReader, genStatusWord, type GenViewpoint } from "@/components/services/gen-status";
import { OpenRow } from "@/components/ui/open-row";
import type { GenRequestRow } from "@/db/queries/services";
import { relativeTime } from "@/lib/format";
import { money } from "@/lib/money";
import { requestSummary } from "@/lib/services/messages";

/**
 * A list of generation requests: a member's own on the Profiles page, or a slice of the queue on
 * the Services page. Each row opens the request's page, where everything happens.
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
  empty?: string;
  /** Show Claim on each row: the queue's open list. A reason blocks it (no payment info). */
  claim?: { blockedReason: string | null };
}) {
  if (rows.length === 0) {
    return <p className="text-sm text-[var(--color-muted)]">{empty}</p>;
  }
  const now = new Date();
  return (
    <ul>
      {rows.map((row) => (
        <OpenRow
          key={row.id}
          href={`/dashboard/services/${row.id}`}
          title={requestSummary(row, viewpoint === "member" ? "your" : "their")}
          detail={
            <>
              <span
                className={
                  genNeedsReader(row.status, viewpoint) ? "text-[var(--color-warn)]" : undefined
                }
              >
                {genStatusWord(row.status, viewpoint)}
              </span>
              {viewpoint === "staff" && <span>{row.memberName}</span>}
              <span>Sent {relativeTime(row.createdAt, now)}</span>
              {row.claimerName && row.status !== "OPEN" && (
                <span>Claimed by {row.claimerName}</span>
              )}
            </>
          }
          end={
            <div className="flex items-center gap-4">
              <span className="text-sm font-bold text-white tabular-nums">
                {money(row.totalCents)}
              </span>
              {claim && row.status === "OPEN" && (
                <GenClaimButton
                  id={row.id}
                  number={row.number}
                  blockedReason={claim.blockedReason}
                />
              )}
            </div>
          }
        />
      ))}
    </ul>
  );
}
