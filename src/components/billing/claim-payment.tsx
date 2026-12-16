"use client";

import { useActionState, useState } from "react";
import { keepFields } from "@/components/ui/keep-fields";
import {
  BUTTON_OUTLINE,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  FIELD,
  LABEL,
  PANEL,
} from "@/components/ui/styles";
import { claimBillPaid, unclaimBillPaid, type BillingResult } from "@/lib/billing/actions";
import { PAYMENT_METHODS, methodLabel } from "@/lib/billing/methods";
import { money } from "@/lib/money";

/**
 * "I've sent this" — the member's half of the paid workflow.
 *
 * Says what it does and what it doesn't: recording a claim tells the operator to go and
 * look, it does not clear the balance. A control that read "Mark as paid" and then left
 * the charge showing Unpaid would look broken; the copy here is what stops that.
 *
 * Three states: nothing claimed, claim pending confirmation, confirmed received.
 */

export function ClaimPayment({
  billId,
  totalCents,
  paidCents,
  paidAt,
  claimedAt,
  claimedCents,
  claimedMethod,
  claimedNote,
}: {
  billId: string;
  totalCents: number;
  paidCents: number;
  paidAt: Date | null;
  claimedAt: Date | null;
  claimedCents: number | null;
  claimedMethod: string | null;
  claimedNote: string | null;
}) {
  // What is actually left. Everything below talks about this rather than the bill total,
  // so a member who has already part-paid is asked for the remainder, not the whole thing
  // again.
  const remaining = Math.max(0, totalCents - paidCents);
  const [open, setOpen] = useState(false);

  const [claimState, claimAction, claiming] = useActionState(
    async (_previous: BillingResult | null, formData: FormData) => {
      const result = await claimBillPaid(formData);
      if (result.ok) setOpen(false);
      return result;
    },
    null,
  );
  const [undoState, undoAction, undoing] = useActionState(
    async (_previous: BillingResult | null, formData: FormData) => unclaimBillPaid(formData),
    null,
  );

  if (paidAt) {
    return (
      <div className={`${PANEL} mt-6 px-5 py-4`}>
        <p className="text-sm font-semibold text-white">Payment received</p>
        <p className="mt-1 text-xs text-[var(--color-muted)]">
          Confirmed on {paidAt.toLocaleDateString("en-US")}
          {claimedMethod ? ` · ${methodLabel(claimedMethod)}` : ""}. Nothing further owed on this
          charge.
        </p>
      </div>
    );
  }

  const partPaid =
    paidCents > 0 ? (
      <p className="mt-1 text-xs text-[var(--color-muted)]">
        {money(paidCents)} of {money(totalCents)} received so far — {money(remaining)} still
        outstanding.
      </p>
    ) : null;

  if (claimedAt) {
    return (
      <div className={`${PANEL} mt-6 px-5 py-4`}>
        <p className="text-sm font-semibold text-white">Waiting on confirmation</p>
        {partPaid}
        <p className="mt-1 text-xs text-[var(--color-muted)]">
          You marked {claimedCents === null ? "this" : money(claimedCents)} sent on{" "}
          {claimedAt.toLocaleDateString("en-US")} via {methodLabel(claimedMethod)}
          {claimedNote ? ` — “${claimedNote}”` : ""}. It stays listed as unpaid until the payment is
          confirmed on our end.
        </p>
        <form action={undoAction} className="mt-3 flex items-center gap-3">
          <input type="hidden" name="billId" value={billId} />
          <button
            type="submit"
            disabled={undoing}
            className={`${BUTTON_QUIET} inline-flex min-h-11 items-center sm:min-h-0`}
          >
            {undoing ? "Undoing…" : "I haven't sent it yet"}
          </button>
          {undoState && !undoState.ok && (
            <span className="text-xs text-[var(--color-warn)]">{undoState.error}</span>
          )}
        </form>
      </div>
    );
  }

  return (
    <div className={`${PANEL} mt-6 px-5 py-4`}>
      <p className="text-sm font-semibold text-white">Already sent this?</p>
      {partPaid}
      <p className="mt-1 text-xs text-[var(--color-muted)]">
        Let us know and we&rsquo;ll confirm it against the account. This doesn&rsquo;t clear the
        balance on its own — the charge stays unpaid until the payment is confirmed.
      </p>

      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className={`${BUTTON_OUTLINE} mt-3`}>
          I&rsquo;ve sent this
        </button>
      ) : (
        <form
          action={claimAction}
          onSubmit={keepFields(claimAction)}
          className="mt-3 flex flex-wrap items-end gap-3 motion-safe:animate-reveal"
        >
          <input type="hidden" name="billId" value={billId} />
          <div>
            <label htmlFor="amount" className={LABEL}>
              How much?
            </label>
            {/* Prefilled with the whole remaining balance, which is what almost everyone
                sends. Editing it down is how a part payment gets claimed. */}
            <input
              id="amount"
              name="amount"
              inputMode="decimal"
              defaultValue={(remaining / 100).toFixed(2)}
              className={`${FIELD} w-28`}
              aria-describedby="amount-hint"
            />
            <span id="amount-hint" className="sr-only">
              Leave as is if you sent the full amount
            </span>
          </div>
          <div>
            <label htmlFor="method" className={LABEL}>
              How did you send it?
            </label>
            <select id="method" name="method" defaultValue="" className={FIELD} required>
              <option value="" disabled>
                Pick one
              </option>
              {PAYMENT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-56 flex-1">
            <label htmlFor="note" className={LABEL}>
              Reference <span className="font-normal">(optional)</span>
            </label>
            <input
              id="note"
              name="note"
              maxLength={140}
              placeholder="Your cashtag, handle, or what the note said"
              className={`${FIELD} w-full`}
            />
          </div>
          <button
            type="submit"
            disabled={claiming}
            className={`${BUTTON_PRIMARY} inline-flex min-h-11 items-center sm:min-h-0`}
          >
            {claiming ? "Saving…" : "Submit"}
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className={`${BUTTON_QUIET} inline-flex min-h-11 items-center px-1 sm:min-h-0`}
          >
            Cancel
          </button>
          {claimState && !claimState.ok && (
            <p role="alert" className="w-full text-xs text-[var(--color-warn)]">
              {claimState.error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
