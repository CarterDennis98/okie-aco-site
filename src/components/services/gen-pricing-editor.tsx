"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Status } from "@/components/ui/status";
import {
  BUTTON_OUTLINE,
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  FIELD,
  LABEL,
  PANEL,
} from "@/components/ui/styles";
import {
  deleteGenSpecial,
  saveGenPricing,
  saveGenSpecial,
  type StaffResult,
} from "@/lib/services/staff-actions";
import {
  describeSpecial,
  type GenPrices,
  type GenSpecialRule,
  type SpecialKind,
} from "@/lib/services/pricing";

/**
 * The Services team's prices and specials. A change applies to requests sent from then on; a
 * request already sent keeps the quote it was sent with.
 */

const dollars = (cents: number) => (cents / 100).toFixed(2);

type Message = { tone: "ok" | "error"; text: string } | null;

function MessageLine({ message }: { message: Message }) {
  if (!message) return null;
  return (
    <p
      role={message.tone === "error" ? "alert" : "status"}
      className={`text-sm ${message.tone === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
    >
      {message.text}
    </p>
  );
}

export function GenPricingEditor({ prices, specials }: { prices: GenPrices; specials: GenSpecialRule[] }) {
  const router = useRouter();
  const [hme, setHme] = useState(dollars(prices.hmeCents));
  const [target, setTarget] = useState(dollars(prices.targetCents));
  const [pkc, setPkc] = useState(dollars(prices.pkcCents));
  const [maxEmails, setMaxEmails] = useState(String(prices.maxEmails));
  const [message, setMessage] = useState<Message>(null);
  const [saving, start] = useTransition();
  const [editing, setEditing] = useState<GenSpecialRule | "new" | null>(null);

  function savePrices() {
    setMessage(null);
    start(async () => {
      const result = await saveGenPricing({ hme, target, pkc, maxEmails });
      setMessage(result.ok ? { tone: "ok", text: result.message ?? "Saved." } : { tone: "error", text: result.error });
      if (result.ok) router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <div className={`${PANEL} px-5 py-5`}>
        <p className="text-sm font-semibold text-white">Prices</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <PriceField id="price-hme" label="iCloud HME, each" value={hme} onChange={setHme} />
          <PriceField id="price-target" label="Target account, each" value={target} onChange={setTarget} />
          <PriceField id="price-pkc" label="PKC sign-up, each" value={pkc} onChange={setPkc} />
          <div>
            <label htmlFor="price-max" className={LABEL}>
              Most emails per request
            </label>
            <input
              id="price-max"
              inputMode="numeric"
              value={maxEmails}
              onChange={(e) => setMaxEmails(e.target.value.replace(/[^\d]/g, "").slice(0, 4))}
              className={`${FIELD} w-full tabular-nums`}
            />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={savePrices} disabled={saving} className={BUTTON_PRIMARY}>
            {saving ? "Saving…" : "Save prices"}
          </button>
          <MessageLine message={message} />
        </div>
      </div>

      <div className={`${PANEL} px-5 py-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-white">Specials</p>
            <p className="mt-1 max-w-xl text-xs text-[var(--color-muted)]">
              A request that includes every service a special names, with at least its minimum
              emails, gets its price. Where several apply, the member gets the cheapest. Members
              see the active ones under the form.
            </p>
          </div>
          {editing === null && (
            <button type="button" onClick={() => setEditing("new")} className={BUTTON_OUTLINE}>
              Add a special
            </button>
          )}
        </div>

        {editing === "new" && (
          <SpecialForm
            special={null}
            maxEmails={prices.maxEmails}
            onDone={() => setEditing(null)}
          />
        )}

        {specials.length === 0 && editing !== "new" ? (
          <p className="mt-4 text-sm text-[var(--color-muted)]">No specials yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-[var(--color-edge)]">
            {specials.map((special) =>
              editing !== null && editing !== "new" && editing.id === special.id ? (
                <li key={special.id} className="py-3">
                  <SpecialForm special={special} maxEmails={prices.maxEmails} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <SpecialRow key={special.id} special={special} onEdit={() => setEditing(special)} disabled={editing !== null} />
              ),
            )}
          </ul>
        )}
      </div>
    </div>
  );
}

function PriceField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-[var(--color-muted)]">
          $
        </span>
        <input
          id={id}
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`${FIELD} w-full pl-6 tabular-nums`}
        />
      </div>
    </div>
  );
}

function SpecialRow({
  special,
  onEdit,
  disabled,
}: {
  special: GenSpecialRule;
  onEdit: () => void;
  disabled: boolean;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<Message>(null);
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState(false);

  const run = (action: () => Promise<StaffResult>) =>
    start(async () => {
      const result = await action();
      if (result.ok) {
        setMessage(null);
        router.refresh();
      } else setMessage({ tone: "error", text: result.error });
    });

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-white">{special.name}</p>
        <p className="text-xs text-[var(--color-muted)]">{describeSpecial(special)}</p>
        <MessageLine message={message} />
      </div>
      <Status tone={special.active ? "good" : "neutral"}>{special.active ? "Shown to members" : "Off"}</Status>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={pending || disabled}
          onClick={() =>
            run(() =>
              saveGenSpecial({
                id: special.id,
                name: special.name,
                requiresHme: special.requiresHme,
                requiresTarget: special.requiresTarget,
                requiresPkc: special.requiresPkc,
                minEmails: String(special.minEmails),
                kind: special.kind,
                value: special.kind === "PERCENT_OFF" ? String(special.value) : dollars(special.value),
                active: !special.active,
              }),
            )
          }
          className={BUTTON_OUTLINE_SM}
        >
          {special.active ? "Turn off" : "Turn on"}
        </button>
        <button type="button" disabled={pending || disabled} onClick={onEdit} className={BUTTON_OUTLINE_SM}>
          Edit
        </button>
        {!confirming ? (
          <button
            type="button"
            disabled={pending || disabled}
            onClick={() => setConfirming(true)}
            className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}
          >
            Delete
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => deleteGenSpecial({ id: special.id }))}
              className={`${BUTTON_QUIET} min-h-11 px-1 text-[var(--color-warn)] sm:min-h-0`}
            >
              Delete it
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}
            >
              Keep
            </button>
          </>
        )}
      </div>
    </li>
  );
}

const KINDS: { value: SpecialKind; label: string }[] = [
  { value: "BUNDLE_PRICE", label: "Set price for the lot" },
  { value: "PERCENT_OFF", label: "Percent off" },
  { value: "AMOUNT_OFF", label: "Amount off" },
];

function SpecialForm({
  special,
  maxEmails,
  onDone,
}: {
  special: GenSpecialRule | null;
  maxEmails: number;
  onDone: () => void;
}) {
  const router = useRouter();
  // A new one starts as Carter's example: the max request with every service.
  const [name, setName] = useState(special?.name ?? "Max bundle");
  const [requiresHme, setRequiresHme] = useState(special?.requiresHme ?? true);
  const [requiresTarget, setRequiresTarget] = useState(special?.requiresTarget ?? true);
  const [requiresPkc, setRequiresPkc] = useState(special?.requiresPkc ?? true);
  const [minEmails, setMinEmails] = useState(String(special?.minEmails ?? maxEmails));
  const [kind, setKind] = useState<SpecialKind>(special?.kind ?? "BUNDLE_PRICE");
  const [value, setValue] = useState(
    special ? (special.kind === "PERCENT_OFF" ? String(special.value) : dollars(special.value)) : "",
  );
  const [active, setActive] = useState(special?.active ?? true);
  const [message, setMessage] = useState<Message>(null);
  const [saving, start] = useTransition();

  // The preview reads the typed value the way the action will.
  const typedValue =
    kind === "PERCENT_OFF"
      ? Number(value.replace(/%/g, "").trim()) || 0
      : Math.round((Number(value.replace(/[$,\s]/g, "")) || 0) * 100);
  const preview = describeSpecial({
    id: "preview",
    name,
    requiresHme,
    requiresTarget,
    requiresPkc,
    minEmails: Number(minEmails) || 1,
    kind,
    value: typedValue,
    active,
  });

  function save() {
    setMessage(null);
    start(async () => {
      const result = await saveGenSpecial({
        id: special?.id ?? null,
        name,
        requiresHme,
        requiresTarget,
        requiresPkc,
        minEmails,
        kind,
        value,
        active,
      });
      if (!result.ok) {
        setMessage({ tone: "error", text: result.error });
        return;
      }
      router.refresh();
      onDone();
    });
  }

  return (
    <div className="mt-4 space-y-4 rounded-control border border-[var(--color-edge)] bg-[var(--color-ink)]/50 px-4 py-4 motion-safe:animate-reveal">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="special-name" className={LABEL}>
            Name members see
          </label>
          <input
            id="special-name"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            className={`${FIELD} w-full`}
          />
        </div>
        <div>
          <label htmlFor="special-min" className={LABEL}>
            At least this many emails
          </label>
          <input
            id="special-min"
            inputMode="numeric"
            value={minEmails}
            onChange={(e) => setMinEmails(e.target.value.replace(/[^\d]/g, "").slice(0, 4))}
            className={`${FIELD} w-full tabular-nums`}
          />
        </div>
      </div>

      <fieldset>
        <legend className={LABEL}>Needs all of</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {(
            [
              ["iCloud HMEs", requiresHme, setRequiresHme],
              ["Target accounts", requiresTarget, setRequiresTarget],
              ["PKC sign-ups", requiresPkc, setRequiresPkc],
            ] as const
          ).map(([label, checked, set]) => (
            <label key={label} className="flex cursor-pointer items-center gap-2 text-sm text-[var(--color-fg)]">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => set(e.target.checked)}
                className="size-4 accent-[var(--color-brand)]"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="special-kind" className={LABEL}>
            Deal
          </label>
          <select
            id="special-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as SpecialKind)}
            className={`${FIELD} w-full`}
          >
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="special-value" className={LABEL}>
            {kind === "PERCENT_OFF" ? "Percent" : kind === "BUNDLE_PRICE" ? "Price for the lot ($)" : "Amount off ($)"}
          </label>
          <input
            id="special-value"
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={kind === "PERCENT_OFF" ? "20" : "700"}
            className={`${FIELD} w-full tabular-nums`}
          />
        </div>
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--color-fg)]">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="size-4 accent-[var(--color-brand)]"
        />
        Show it to members now
      </label>

      <p className="text-xs text-[var(--color-muted)]">
        Members will see: <span className="text-[var(--color-fg)]">{name || "…"}</span> — {preview}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={saving} className={BUTTON_PRIMARY}>
          {saving ? "Saving…" : special ? "Save special" : "Add special"}
        </button>
        <button type="button" onClick={onDone} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
          Cancel
        </button>
        <MessageLine message={message} />
      </div>
    </div>
  );
}
