"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { BUTTON_OUTLINE, BUTTON_PRIMARY, BUTTON_QUIET, FIELD, LABEL, PANEL } from "@/components/ui/styles";
import { money } from "@/lib/money";
import { submitGenRequest } from "@/lib/services/actions";
import {
  describeSpecial,
  quote,
  type GenPrices,
  type GenSource,
  type GenSpecialRule,
} from "@/lib/services/pricing";
import { MAX_NOTE_LENGTH, parseEmailList } from "@/lib/services/request-input";

/**
 * The member's request form: where the emails come from, what to do with them, and the
 * running total.
 *
 * The total is worked out with the same `quote()` the action uses, from the prices and
 * specials the page was rendered with. The action works it out again from the database and
 * refuses if the two differ, so a price changed mid-visit is shown, never charged blind.
 */

type Sent = { id: string; number: number };

export function GenRequestForm({
  prices,
  specials,
}: {
  prices: GenPrices;
  specials: GenSpecialRule[];
}) {
  const router = useRouter();
  const [source, setSource] = useState<GenSource>("HME");
  const [count, setCount] = useState("");
  const [ownEmails, setOwnEmails] = useState("");
  const [target, setTarget] = useState(false);
  const [pkc, setPkc] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [sending, startSending] = useTransition();

  // Parsing a pasted list of 750 addresses on every keystroke is cheap, but not free.
  const ownList = useMemo(
    () => (source === "OWN" ? parseEmailList(ownEmails) : null),
    [source, ownEmails],
  );

  const typedCount = /^\d+$/.test(count.trim()) ? Number(count.trim()) : 0;
  const emailCount = source === "HME" ? Math.min(typedCount, prices.maxEmails) : (ownList?.emails.length ?? 0);
  const priced = quote({ source, emailCount, target, pkc }, prices, specials);
  const overCap =
    (source === "HME" && typedCount > prices.maxEmails) ||
    (source === "OWN" && (ownList?.emails.length ?? 0) > prices.maxEmails);
  const needsService = source === "OWN" && !target && !pkc;

  function reset() {
    setCount("");
    setOwnEmails("");
    setTarget(false);
    setPkc(false);
    setNote("");
    setError(null);
    setSent(null);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startSending(async () => {
      const result = await submitGenRequest({
        source,
        count,
        ownEmails: source === "OWN" ? ownEmails : "",
        target,
        pkc,
        note,
        expectedTotalCents: priced.totalCents,
      });
      if (result.ok) {
        setSent({ id: result.id, number: result.number });
        router.refresh();
        return;
      }
      setError(result.error);
      // The price moved: re-render with the prices as they are now, so the total shown is
      // the one the next press will be charged.
      if (result.totalCents !== undefined) router.refresh();
    });
  }

  if (sent) {
    return (
      <div className={`${PANEL} px-5 py-4 motion-safe:animate-reveal`} role="status">
        <p className="text-sm font-semibold text-white">Request #{sent.number} sent</p>
        <p className="mt-1 text-sm text-[var(--color-muted)]">
          The team has been told. When someone claims it, the Okie bot DMs you who they are and how
          to pay them — nothing starts until you&rsquo;ve paid.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Link href={`/dashboard/services/${sent.id}`} className={`${BUTTON_OUTLINE} inline-flex`}>
            Open request #{sent.number}
          </Link>
          <button type="button" onClick={reset} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
            Ask for something else
          </button>
        </div>
      </div>
    );
  }

  const unit = (cents: number) => `${money(cents)} each`;

  return (
    <form onSubmit={submit} className={`${PANEL} px-5 py-5`}>
      <fieldset>
        <legend className="text-sm font-semibold text-white">Emails</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <SourceChoice
            checked={source === "HME"}
            onSelect={() => setSource("HME")}
            title="Make iCloud HMEs for me"
            detail={`${unit(prices.hmeCents)}, up to ${prices.maxEmails}`}
          />
          <SourceChoice
            checked={source === "OWN"}
            onSelect={() => setSource("OWN")}
            title="I'll use my own emails"
            detail="Paste your list; no HME charge"
          />
        </div>

        {source === "HME" ? (
          <div className="mt-4">
            <label htmlFor="gen-count" className={LABEL}>
              How many HMEs?
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                id="gen-count"
                inputMode="numeric"
                autoComplete="off"
                value={count}
                onChange={(e) => setCount(e.target.value.replace(/[^\d]/g, "").slice(0, 5))}
                placeholder={String(prices.maxEmails)}
                className={`${FIELD} w-32 tabular-nums`}
              />
              <button
                type="button"
                onClick={() => setCount(String(prices.maxEmails))}
                className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}
              >
                Max ({prices.maxEmails})
              </button>
            </div>
            <p className="mt-2 max-w-xl text-xs text-[var(--color-muted)]">
              HMEs are made on your own iCloud+ account. Whoever claims your request will DM you to
              sort that out — don&rsquo;t put Apple ID details in this form.
            </p>
          </div>
        ) : (
          <div className="mt-4">
            <label htmlFor="gen-own" className={LABEL}>
              Your emails, one per line
            </label>
            <textarea
              id="gen-own"
              rows={6}
              value={ownEmails}
              onChange={(e) => setOwnEmails(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              placeholder={"name1@example.com\nname2@example.com"}
              className={`${FIELD} w-full font-mono`}
            />
            {ownList && (ownList.emails.length > 0 || ownList.invalid.length > 0) && (
              <p className="mt-1 text-xs text-[var(--color-muted)]">
                <span className="tabular-nums text-[var(--color-fg)]">{ownList.emails.length}</span>{" "}
                {ownList.emails.length === 1 ? "email" : "emails"}
                {ownList.duplicates > 0 && ` · ${ownList.duplicates} repeated, counted once`}
                {ownList.invalid.length > 0 && (
                  <span className="text-[var(--color-warn)]">
                    {" "}
                    · not an email: {ownList.invalid.slice(0, 3).join(", ")}
                    {ownList.invalid.length > 3 ? "…" : ""}
                  </span>
                )}
              </p>
            )}
          </div>
        )}
      </fieldset>

      <fieldset className="mt-6">
        <legend className="text-sm font-semibold text-white">
          {source === "HME" ? "Also on those HMEs (optional)" : "What to do with them"}
        </legend>
        <div className="mt-2 space-y-2">
          <ServiceCheck
            checked={target}
            onChange={setTarget}
            title="Target accounts"
            detail={`${unit(prices.targetCents)} — one account per email, handed back as email:password`}
          />
          <ServiceCheck
            checked={pkc}
            onChange={setPkc}
            title="Pokémon Center newsletter sign-ups"
            detail={`${unit(prices.pkcCents)} — each email signed up to the newsletter`}
          />
        </div>
        {needsService && (
          <p className="mt-2 text-xs text-[var(--color-warn)]">
            With your own emails, pick Target accounts, Pokémon Center sign-ups, or both.
          </p>
        )}
      </fieldset>

      <div className="mt-6">
        <label htmlFor="gen-note" className={LABEL}>
          Anything the team should know? (optional)
        </label>
        <textarea
          id="gen-note"
          rows={2}
          maxLength={MAX_NOTE_LENGTH}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={`${FIELD} w-full`}
        />
      </div>

      {/* The running total. */}
      <div className="mt-6 rounded-control border border-[var(--color-edge)] bg-[var(--color-ink)]/50 px-4 py-3">
        {priced.lines.length === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">
            {source === "HME" ? "Enter how many HMEs to see the total." : "Paste your emails and pick a service to see the total."}
          </p>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {priced.lines.map((line) => (
                <tr key={line.key}>
                  <td className="py-0.5 text-[var(--color-muted)]">
                    {line.label}{" "}
                    <span className="tabular-nums">
                      · {line.qty} × {money(line.unitCents)}
                    </span>
                  </td>
                  <td className="py-0.5 text-right tabular-nums">{money(line.cents)}</td>
                </tr>
              ))}
              {priced.special && (
                <tr>
                  <td className="py-0.5 text-[var(--color-good)]">{priced.special.name}</td>
                  <td className="py-0.5 text-right tabular-nums text-[var(--color-good)]">
                    −{money(priced.special.discountCents)}
                  </td>
                </tr>
              )}
              <tr className="border-t border-[var(--color-edge)]">
                <td className="pt-2 font-semibold text-white">Total</td>
                <td className="pt-2 text-right text-base font-bold tabular-nums text-white">
                  {priced.special && (
                    <span className="mr-2 text-sm font-normal text-[var(--color-muted)] line-through">
                      {money(priced.subtotalCents)}
                    </span>
                  )}
                  {money(priced.totalCents)}
                </td>
              </tr>
            </tbody>
          </table>
        )}
      </div>

      {specials.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-medium text-[var(--color-muted)]">Specials</p>
          <ul className="mt-1 space-y-0.5 text-xs text-[var(--color-muted)]">
            {specials.map((special) => (
              <li key={special.id} className={priced.special?.id === special.id ? "text-[var(--color-good)]" : ""}>
                {priced.special?.id === special.id ? "✓ " : ""}
                <span className="font-medium text-[var(--color-fg)]">{special.name}</span> —{" "}
                {describeSpecial(special)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {overCap && (
        <p className="mt-4 text-sm text-[var(--color-warn)]">
          One request takes at most {prices.maxEmails} emails.
          {source === "OWN" ? " Split your list over two requests." : ""}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="mt-4 rounded-panel border border-[var(--color-brand)]/40 bg-[var(--color-brand)]/10 px-3 py-2 text-sm text-[var(--color-fg)]"
        >
          {error}
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="submit"
          disabled={sending || priced.lines.length === 0 || overCap || needsService}
          className={BUTTON_PRIMARY}
        >
          {sending ? "Sending…" : priced.lines.length ? `Send request · ${money(priced.totalCents)}` : "Send request"}
        </button>
        <p className="text-xs text-[var(--color-muted)]">
          Nothing is charged now. When someone on the team claims it, you pay them directly.
        </p>
      </div>
    </form>
  );
}

function SourceChoice({
  checked,
  onSelect,
  title,
  detail,
}: {
  checked: boolean;
  onSelect: () => void;
  title: string;
  detail: string;
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-control border px-3 py-2.5 transition-colors ${
        checked
          ? "border-[var(--color-edge-strong)] bg-[var(--color-elevated)]"
          : "border-[var(--color-edge)] hover:bg-[var(--color-elevated)]/60"
      }`}
    >
      <input
        type="radio"
        name="gen-source"
        checked={checked}
        onChange={onSelect}
        className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand)]"
      />
      <span>
        <span className="block text-sm font-semibold text-white">{title}</span>
        <span className="block text-xs text-[var(--color-muted)]">{detail}</span>
      </span>
    </label>
  );
}

function ServiceCheck({
  checked,
  onChange,
  title,
  detail,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  title: string;
  detail: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand)]"
      />
      <span>
        <span className="block text-sm font-medium text-[var(--color-fg)]">{title}</span>
        <span className="block text-xs text-[var(--color-muted)]">{detail}</span>
      </span>
    </label>
  );
}
