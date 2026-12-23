"use client";

import { useState } from "react";
import { Field, SelectField } from "@/components/ui/field";
import { PanelForm } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE, BUTTON_PRIMARY } from "@/components/ui/styles";
import { MessageLine, OFFLINE, useRun } from "@/components/ui/use-run";
import { claimBillPaid, unclaimBillPaid } from "@/lib/billing/actions";
import { PAYMENT_METHODS } from "@/lib/billing/methods";
import { money } from "@/lib/money";

/**
 * The member's word that they've paid a charge, and taking it back. Neither settles it: whoever
 * it's owed to confirms the money arrived (lib/billing/actions.ts).
 */

const TALL = "inline-flex min-h-11 items-center sm:min-h-10";

/** The Discord payment channel, in a new tab: it would replace the amount they came to pay. */
function PayInDiscord({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={`${BUTTON_PRIMARY} ${TALL}`}>
      Pay in Discord
    </a>
  );
}

export function MarkPaid({
  billId,
  cents,
  payUrl,
}: {
  billId: string;
  /** What's left, which is what nearly everyone sends. Less than it is a part payment. */
  cents: number;
  payUrl: string | null;
}) {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <div className="flex flex-wrap gap-3">
        {payUrl && <PayInDiscord url={payUrl} />}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`${payUrl ? BUTTON_OUTLINE : BUTTON_PRIMARY} ${TALL}`}
        >
          {payUrl ? "I’ve paid" : `I’ve paid ${money(cents)}`}
        </button>
      </div>
    );
  }

  return (
    <PanelForm
      action={(form) => {
        form.set("billId", billId);
        return claimBillPaid(form).catch(() => OFFLINE);
      }}
      onDone={() => setOpen(false)}
      submit="Mark paid"
      onCancel={() => setOpen(false)}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field
          name="amount"
          label="Amount"
          inputMode="decimal"
          defaultValue={(cents / 100).toFixed(2)}
          maxLength={12}
          required
        />
        <SelectField name="method" label="Paid with" defaultValue="" required autoFocus>
          <option value="" disabled>
            Choose
          </option>
          {PAYMENT_METHODS.map((method) => (
            <option key={method.value} value={method.value}>
              {method.label}
            </option>
          ))}
        </SelectField>
      </div>
      <Field name="note" label="Name on the payment (optional)" maxLength={140} />
    </PanelForm>
  );
}

export function MarkUnpaid({ billId, payUrl }: { billId: string; payUrl: string | null }) {
  const { pending, message, run } = useRun();
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        {payUrl && <PayInDiscord url={payUrl} />}
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            const form = new FormData();
            form.set("billId", billId);
            run(() => unclaimBillPaid(form));
          }}
          className={`${BUTTON_OUTLINE} ${TALL}`}
        >
          {pending ? "Saving…" : "Mark unpaid"}
        </button>
      </div>
      <MessageLine message={message} />
    </div>
  );
}
