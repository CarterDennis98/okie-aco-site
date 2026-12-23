import { MarkPaid, MarkUnpaid } from "@/components/billing/mark-paid";
import { PayTo } from "@/components/staff/pay-to";
import { PANEL } from "@/components/ui/styles";
import type { MemberChargeDetail } from "@/db/queries/member";
import { leftCents, payeeName, sentCents } from "@/lib/billing/balance";
import { paidWith } from "@/lib/billing/methods";
import { otherPayee } from "@/lib/billing/payees";
import { relativeTime } from "@/lib/format";
import { money } from "@/lib/money";

const PAYMENT_URL = process.env.DISCORD_PAYMENT_URL ?? null;

/**
 * What's left on a charge: who to pay, how much and how, and the button that says it's sent.
 * The page leaves it out once nothing is left. No "use client".
 */
export function ChargePayment({ charge }: { charge: MemberChargeDetail }) {
  const payee = otherPayee(charge.payeeId);
  const to = payeeName(charge.payeeId);
  const sent = sentCents(charge);
  // What they still have to send: a payment on its way isn't asked for twice.
  const toSend = leftCents(charge) - sent;
  // The operator is paid through the Discord channel; anyone else, wherever they take payment.
  const payUrl = payee || toSend === 0 ? null : PAYMENT_URL;

  return (
    <section
      className={`${PANEL} px-5 py-5 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start`}
    >
      <h2 className="text-xl font-bold tracking-tight break-words text-white">
        {sent > 0 ? `You sent ${to} ${money(sent)}` : `Pay ${to} ${money(toSend)}`}
      </h2>
      {sent > 0 && charge.paidClaimedAt && (
        <p className="mt-1 text-sm">
          Marked paid {relativeTime(charge.paidClaimedAt)}
          {paidWith(charge.paidClaimedMethod)}, not confirmed
        </p>
      )}
      {sent > 0 && toSend > 0 && (
        <p className="mt-4 text-sm font-semibold text-white">{money(toSend)} left to pay</p>
      )}
      {payee && toSend > 0 && (
        <div className={sent > 0 ? "mt-1" : "mt-4"}>
          <PayTo name={to} payment={{ handles: payee.handles, note: null }} />
        </div>
      )}
      <div className="mt-5">
        {sent > 0 ? (
          <MarkUnpaid billId={charge.id} payUrl={payUrl} />
        ) : (
          <MarkPaid billId={charge.id} cents={toSend} payUrl={payUrl} />
        )}
      </div>
    </section>
  );
}
