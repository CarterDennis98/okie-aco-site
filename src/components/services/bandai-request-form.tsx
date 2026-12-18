"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  BUTTON_OUTLINE,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  FIELD,
  LABEL,
  PANEL,
} from "@/components/ui/styles";
import { money } from "@/lib/money";
import { submitBandaiRequest } from "@/lib/services/actions";
import { BANDAI_PRICES, bandaiQuote } from "@/lib/services/pricing";
import { MAX_NOTE_LENGTH } from "@/lib/services/request-input";

/**
 * Asking peacemaker for Premium Bandai accounts: how many, and a note. He brings the email
 * accounts they're made on, so there's nothing else to give -- no inbox, no list.
 *
 * The total is the same `bandaiQuote()` the action works out, and the action refuses a total
 * that doesn't match, as the other form's does.
 */

type Sent = { id: string; number: number };

export function BandaiRequestForm({ makerName }: { makerName: string }) {
  const router = useRouter();
  const [count, setCount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [sending, startSending] = useTransition();

  const typed = /^\d+$/.test(count.trim()) ? Number(count.trim()) : 0;
  const overCap = typed > BANDAI_PRICES.maxAccounts;
  const priced = bandaiQuote(overCap ? 0 : typed);

  function reset() {
    setCount("");
    setNote("");
    setError(null);
    setSent(null);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startSending(async () => {
      const result = await submitBandaiRequest({
        count,
        note,
        expectedTotalCents: priced.totalCents,
      });
      if (result.ok) {
        setSent({ id: result.id, number: result.number });
        router.refresh();
        return;
      }
      setError(result.error);
      if (result.totalCents !== undefined) router.refresh();
    });
  }

  if (sent) {
    return (
      <div className={`${PANEL} max-w-4xl px-5 py-4 motion-safe:animate-reveal`} role="status">
        <p className="text-sm font-semibold text-white">Request #{sent.number} sent</p>
        <p className="mt-1 text-sm text-[var(--color-muted)]">
          {makerName} has been told. When he claims it, the Okie bot DMs you how to pay him —
          nothing starts until you&rsquo;ve paid.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Link href={`/dashboard/services/${sent.id}`} className={`${BUTTON_OUTLINE} inline-flex`}>
            Open request #{sent.number}
          </Link>
          <button
            type="button"
            onClick={reset}
            className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}
          >
            Ask for more
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className={`${PANEL} max-w-4xl px-5 py-5`}>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <div>
          <label htmlFor="bandai-count" className={LABEL}>
            How many accounts?
          </label>
          <input
            id="bandai-count"
            inputMode="numeric"
            autoComplete="off"
            value={count}
            onChange={(e) => setCount(e.target.value.replace(/[^\d]/g, "").slice(0, 4))}
            placeholder={String(BANDAI_PRICES.bulkFrom)}
            aria-describedby="bandai-prices"
            className={`${FIELD} w-32 tabular-nums`}
          />
        </div>
        <p id="bandai-prices" className="pb-2 text-sm text-[var(--color-muted)]">
          {money(BANDAI_PRICES.unitCents)} each, or{" "}
          <span className="text-[var(--color-fg)]">{money(BANDAI_PRICES.bulkUnitCents)} each</span>{" "}
          for {BANDAI_PRICES.bulkFrom} or more · up to {BANDAI_PRICES.maxAccounts} a request
        </p>
      </div>

      <div className="mt-5">
        <label htmlFor="bandai-note" className={LABEL}>
          Anything {makerName} should know? (optional)
        </label>
        <textarea
          id="bandai-note"
          rows={2}
          maxLength={MAX_NOTE_LENGTH}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={`${FIELD} w-full`}
        />
      </div>

      <div className="mt-5 rounded-control border border-[var(--color-edge)] bg-[var(--color-ink)]/50 px-4 py-3">
        {priced.count === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">
            {overCap
              ? `One request makes at most ${BANDAI_PRICES.maxAccounts} accounts. Split it in two.`
              : "Enter how many accounts to see the total."}
          </p>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              <tr>
                <td className="py-0.5 text-[var(--color-muted)]">
                  Premium Bandai accounts{" "}
                  <span className="tabular-nums">
                    · {priced.count} × {money(priced.unitCents)}
                  </span>
                  {priced.bulk && (
                    <span className="text-[var(--color-good)]">
                      {" "}
                      · {BANDAI_PRICES.bulkFrom}+ price
                    </span>
                  )}
                </td>
                <td className="py-0.5 text-right tabular-nums">{money(priced.totalCents)}</td>
              </tr>
              <tr className="border-t border-[var(--color-edge)]">
                <td className="pt-2 font-semibold text-white">Total</td>
                <td className="pt-2 text-right text-base font-bold tabular-nums text-white">
                  {money(priced.totalCents)}
                </td>
              </tr>
            </tbody>
          </table>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="mt-4 rounded-panel border border-[var(--color-brand)]/40 bg-[var(--color-brand)]/10 px-3 py-2 text-sm text-[var(--color-fg)]"
        >
          {error}
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="submit" disabled={sending || priced.count === 0} className={BUTTON_PRIMARY}>
          {sending
            ? "Sending…"
            : priced.count
              ? `Send request · ${money(priced.totalCents)}`
              : "Send request"}
        </button>
        <p className="text-xs text-[var(--color-muted)]">
          Nothing is charged now. When {makerName} claims it, you pay him directly.
        </p>
      </div>
    </form>
  );
}
