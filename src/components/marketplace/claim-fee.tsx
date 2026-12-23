import { MarkClaimPaid, MarkFeesPaidButton } from "@/components/marketplace/claim-tools";
import { Fact, Facts } from "@/components/ui/facts";
import { PANEL } from "@/components/ui/styles";
import type { ClaimBatch } from "@/db/queries/marketplace";
import { relativeTime } from "@/lib/format";
import { isDue } from "@/lib/marketplace/deadline";
import { claimSummary } from "@/lib/marketplace/claim-lines";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";
import { staffMethodLabel, type StaffPaymentInfo } from "@/lib/staff/payment";

/**
 * A claim's fee while it's owed: to the buyer, how much, by when and how to pay it; to the
 * seller, whether it's been sent, and the button that says it arrived. The page leaves it out
 * once it's paid, or when every win was cancelled. No "use client".
 */
export function ClaimFee({
  batch,
  payment,
  now,
}: {
  batch: ClaimBatch;
  /** How the seller takes payment, for the buyer. */
  payment: StaffPaymentInfo | null;
  now: Date;
}) {
  const { viewerIs, sellerName, buyerName, claims } = batch;
  const { fee, owedCents, status } = claimSummary(claims);
  const owed = claims.filter((claim) => claim.status !== "CANCELLED" && !claim.feePaidAt);
  const total = money(owedCents);
  const sentAt = fee === "sent" ? owed[0].buyerPaidAt : null;
  const sent = sentAt && relativeTime(sentAt, now);
  const { deadline } = claims[0].listing;
  // Due by the listing's deadline, while the seller still has an order to place.
  const due = !sentAt && status === "CLAIMED" && (
    <p className={`mt-1 text-sm ${isDue(deadline, now) ? "text-[var(--color-warn)]" : ""}`}>
      by {raffleTimeLabel(deadline)}
    </p>
  );

  return (
    <section className={`${PANEL} w-full shrink-0 px-5 py-5 lg:w-96`}>
      {viewerIs === "buyer" ? (
        <>
          <h2 className="text-xl font-bold tracking-tight text-white">
            {sent ? `You sent ${sellerName} ${total}` : `Pay ${sellerName} ${total}`}
          </h2>
          {due}
          {sent ? (
            <p className="mt-1 text-sm">
              Marked paid {sent}. {sellerName} orders once it arrives.
            </p>
          ) : (
            <>
              <div className="mt-4 mb-5">
                {payment && payment.handles.length > 0 ? (
                  <Facts className="text-sm">
                    {payment.handles.map((handle) => (
                      <Fact
                        key={`${handle.method}:${handle.value}`}
                        label={staffMethodLabel(handle.method)}
                      >
                        <span className="select-all">{handle.value}</span>
                      </Fact>
                    ))}
                  </Facts>
                ) : (
                  <p className="text-sm">Message {sellerName} for how they take payment.</p>
                )}
                {payment?.note && <p className="mt-2 text-sm break-words">{payment.note}</p>}
              </div>
              <MarkClaimPaid claimBatchId={batch.batchId} total={total} sellerName={sellerName} />
            </>
          )}
        </>
      ) : (
        <>
          <h2 className="text-xl font-bold tracking-tight text-white">
            {sent ? `${buyerName} sent ${total}` : `${buyerName} owes ${total}`}
          </h2>
          {sent ? <p className="mt-1 text-sm">Marked paid {sent}</p> : due}
          {viewerIs === "seller" && (
            <div className="mt-5">
              <MarkFeesPaidButton claimIds={owed.map((claim) => claim.id)} total={total} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
