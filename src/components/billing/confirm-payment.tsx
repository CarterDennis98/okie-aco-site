"use client";

import { Fragment, useActionState, useState } from "react";
import { keepFields } from "@/components/ui/keep-fields";
import { BUTTON_PRIMARY_SM, BUTTON_QUIET, FIELD_SM } from "@/components/ui/styles";
import { confirmBillPaid, reopenBill, type BillingResult } from "@/lib/billing/actions";
import { PAYMENT_METHODS } from "@/lib/billing/methods";

/**
 * The operator's half: confirm money arrived, or reverse a confirmation made in error.
 *
 * Confirming is one click when the member already said how they sent it -- the method
 * carries over -- with the select there only to correct them. Reversing asks first,
 * because it moves a charge back onto someone's balance.
 *
 * The amount is prefilled with whatever is still outstanding, so the common case stays a
 * single click. Typing less records a PART payment: the charge keeps the remainder and
 * stays on the member's balance.
 */

export function ConfirmPayment({
  billId,
  totalCents,
  paidCents,
  claimedCents,
  claimedMethod,
}: {
  billId: string;
  totalCents: number;
  paidCents: number;
  claimedCents: number | null;
  claimedMethod: string | null;
}) {
  const remaining = Math.max(0, totalCents - paidCents);
  const [state, formAction, pending] = useActionState(
    async (_previous: BillingResult | null, formData: FormData) => confirmBillPaid(formData),
    null,
  );

  return (
    <form
      action={formAction}
      onSubmit={keepFields(formAction)}
      className="flex flex-wrap items-center justify-end gap-2"
    >
      <input type="hidden" name="billId" value={billId} />
      {/* Keyed on what has been paid: recording a part payment starts these over with what is
          left, and a refused one leaves them as they were typed. */}
      <Fragment key={paidCents}>
        {/* Defaults to what the member SAID they sent when that was less than the balance,
            otherwise to the whole remainder -- so the operator is agreeing with the claim
            in front of them rather than retyping it. */}
        <input
          name="amount"
          inputMode="decimal"
          defaultValue={((claimedCents ?? remaining) / 100).toFixed(2)}
          aria-label="Amount received"
          className={`${FIELD_SM} w-20`}
        />
        <select
          name="method"
          defaultValue={claimedMethod ?? ""}
          aria-label="Payment method"
          className={FIELD_SM}
        >
          <option value="">Method…</option>
          {PAYMENT_METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </Fragment>
      <button type="submit" disabled={pending} className={BUTTON_PRIMARY_SM}>
        {pending ? "Saving…" : "Mark received"}
      </button>
      {state && !state.ok && (
        <span className="text-xs text-[var(--color-warn)]">{state.error}</span>
      )}
    </form>
  );
}

export function ReopenBill({ billId }: { billId: string }) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useActionState(
    async (_previous: BillingResult | null, formData: FormData) => {
      const result = await reopenBill(formData);
      if (result.ok) setConfirming(false);
      return result;
    },
    null,
  );

  if (!confirming) {
    return (
      // Quiet text, not BUTTON_DANGER: it sits on every paid row, where a column of
      // red-edged buttons would shout about the rarest thing on the page. The step it opens
      // is where the weight goes.
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className={`${BUTTON_QUIET} inline-flex min-h-11 items-center sm:min-h-0`}
      >
        Reverse
      </button>
    );
  }

  return (
    <form action={formAction} className="flex items-center justify-end gap-2">
      <input type="hidden" name="billId" value={billId} />
      <span className="text-xs text-[var(--color-muted)]">
        {state && !state.ok ? state.error : "Put this back on their balance?"}
      </span>
      <button type="submit" disabled={pending} className={BUTTON_PRIMARY_SM}>
        Yes
      </button>
      <button
        type="button"
        onClick={() => setConfirming(false)}
        className={`${BUTTON_QUIET} inline-flex min-h-11 items-center px-1 sm:min-h-0`}
      >
        No
      </button>
    </form>
  );
}
