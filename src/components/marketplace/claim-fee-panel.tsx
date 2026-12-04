import { FeeBadge } from "@/components/marketplace/claim-status";
import { MarkClaimPaid, MarkFeesPaidButton } from "@/components/marketplace/claim-tools";
import { PANEL } from "@/components/ui/styles";
import type { ClaimRow } from "@/db/queries/marketplace";
import { relativeTime } from "@/lib/format";
import { timeUntil } from "@/lib/marketplace/deadline";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * A claim's fee, at the top of its page. Owed from the moment of claiming and due by the
 * listing's deadline -- the raffle's own, so the seller still has time to check out. "Sent" once
 * the buyer presses Mark paid (which DMs the seller), paid once the seller says it arrived.
 *
 * The buyer gets the seller's payment info and Mark paid; the seller gets "I've received"; an
 * admin reads it without either. No "use client": the two buttons are its client parts.
 */
export function ClaimFeePanel({
  viewerIs,
  batchId,
  sellerName,
  buyerName,
  claims,
  deadline,
  now,
  paymentLine,
  paymentNote,
}: {
  viewerIs: "buyer" | "seller" | "admin";
  batchId: string;
  sellerName: string;
  buyerName: string;
  claims: Pick<ClaimRow, "id" | "status" | "feeCents" | "feePaidAt" | "buyerPaidAt">[];
  /** The listing's, which every claim made together shares. */
  deadline: Date;
  now: Date;
  /** How the seller takes payment, for the buyer: "Venmo @chess · Zelle …". Null if they haven't said. */
  paymentLine: string | null;
  paymentNote: string | null;
}) {
  const isBuyer = viewerIs === "buyer";
  const isSeller = viewerIs === "seller";
  const live = claims.filter((c) => c.status !== "CANCELLED");
  const unpaid = live.filter((c) => !c.feePaidAt);
  const owed = unpaid.reduce((sum, c) => sum + c.feeCents, 0);
  // The buyer's "Mark paid" covers every unpaid claim here at once; the seller's "I've
  // received" is what makes it paid.
  const sentAt = unpaid.length > 0 && unpaid.every((c) => c.buyerPaidAt) ? unpaid[0].buyerPaidAt : null;
  // Not ordered yet: the deadline still matters to someone.
  const pending = claims.some((c) => c.status === "CLAIMED");

  return (
    <section className={`${PANEL} space-y-2 px-5 py-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-white">
          {live.length === 0
            ? "Nothing owed — every claim here was cancelled."
            : owed === 0
              ? `Fee paid — ${money(live.reduce((s, c) => s + c.feeCents, 0))}`
              : `${money(owed)} fee ${sentAt ? "sent" : isBuyer ? "owed" : "to collect"}`}
        </p>
        {live.length > 0 && <FeeBadge paid={owed === 0} sent={Boolean(sentAt)} />}
      </div>
      {/* The buyer's is to pay by it; once they have, it's the seller's to check out by. */}
      {pending && (owed > 0 || !isBuyer) && !(isBuyer && sentAt) && (
        <Deadline
          label={owed > 0 && !sentAt ? (isBuyer ? "Pay by" : "Due by") : "Check out by"}
          deadline={deadline}
          now={now}
        />
      )}
      {isBuyer && owed > 0 && (
        <>
          {!sentAt && (
            <p className="text-sm text-[var(--color-fg)]">
              Pay {sellerName}: {paymentLine ?? "DM them for how they take payment"}
              {paymentNote && <span className="block text-xs text-[var(--color-muted)]">{paymentNote}</span>}
            </p>
          )}
          <MarkClaimPaid
            claimBatchId={batchId}
            total={money(owed)}
            sellerName={sellerName}
            sentWhen={sentAt ? relativeTime(sentAt, now) : null}
          />
        </>
      )}
      {!isBuyer && owed > 0 && (
        <>
          <p className="text-xs text-[var(--color-muted)]">
            {sentAt
              ? `${buyerName} marked it paid ${relativeTime(sentAt, now)}.${isSeller ? " Check it arrived, then check out." : ""}`
              : isSeller
                ? `${buyerName} has your payment info. You'll get a DM when they mark it paid.`
                : `${buyerName} hasn't marked it paid yet.`}
          </p>
          {isSeller && <MarkFeesPaidButton claimIds={unpaid.map((c) => c.id)} total={money(owed)} />}
        </>
      )}
    </section>
  );
}

/**
 * "Pay by Fri, Dec 4, 11:59 PM CT · in 7h". Warn-coloured inside the last hour, and after.
 */
function Deadline({ label, deadline, now }: { label: string; deadline: Date; now: Date }) {
  const soon = deadline.getTime() - now.getTime() < 3_600_000;
  return (
    <p className="text-sm text-[var(--color-fg)]">
      {label} {raffleTimeLabel(deadline)}
      <span className={soon ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}>
        {" "}
        · {timeUntil(deadline, now) ?? "passed"}
      </span>
    </p>
  );
}
