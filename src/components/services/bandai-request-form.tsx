"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { RequestTotal } from "@/components/services/request-total";
import { Field } from "@/components/ui/field";
import { PanelForm } from "@/components/ui/side-panel";
import { money } from "@/lib/money";
import { submitBandaiRequest, type SubmitResult } from "@/lib/services/actions";
import { BANDAI_LABEL, BANDAI_PRICES, bandaiQuote } from "@/lib/services/pricing";
import { MAX_NOTE_LENGTH } from "@/lib/services/request-input";

/**
 * Asking peacemaker for Premium Bandai accounts: how many, and a note. They're made on email
 * accounts he brings, so there's nothing else to give -- no inbox, no list.
 *
 * The total is the same `bandaiQuote()` the action works out, and the action refuses a total
 * that doesn't match, as the other form's does.
 */
export function BandaiRequestForm({
  before,
  onCancel,
}: {
  before: ReactNode;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [count, setCount] = useState("");

  const typed = /^\d+$/.test(count) ? Number(count) : 0;
  const overCap = typed > BANDAI_PRICES.maxAccounts;
  const priced = bandaiQuote(overCap ? 0 : typed);

  async function send(form: FormData): Promise<SubmitResult> {
    const result = await submitBandaiRequest({
      count,
      note: String(form.get("note") ?? ""),
      expectedTotalCents: priced.totalCents,
    });
    if (!result.ok && result.totalCents !== undefined) router.refresh();
    return result;
  }

  return (
    <PanelForm
      action={send}
      onDone={(sent) => router.push(`/dashboard/services/${sent.id}`)}
      submit={priced.count ? `Send request for ${money(priced.totalCents)}` : "Send request"}
      submitting="Sending…"
      onCancel={onCancel}
    >
      {before}
      <div className="flex flex-col gap-3">
        <Field
          label={`How many, up to ${BANDAI_PRICES.maxAccounts}`}
          inputMode="numeric"
          value={count}
          onChange={(e) => setCount(e.currentTarget.value.replace(/\D/g, "").slice(0, 4))}
          required
          problem={overCap ? `Ask for at most ${BANDAI_PRICES.maxAccounts} at a time.` : undefined}
        />
        <p className="text-sm text-[var(--color-muted)]">
          You get each account&rsquo;s login, and the login for the email account it&rsquo;s on.
        </p>
        <Field name="note" label="Note (optional)" maxLength={MAX_NOTE_LENGTH} />
      </div>
      <RequestTotal
        lines={
          priced.count
            ? [
                {
                  label: BANDAI_LABEL,
                  qty: priced.count,
                  unitCents: priced.unitCents,
                  cents: priced.totalCents,
                },
              ]
            : []
        }
        totalCents={priced.totalCents}
      />
    </PanelForm>
  );
}
