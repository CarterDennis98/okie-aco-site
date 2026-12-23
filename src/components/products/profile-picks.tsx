"use client";

import { useId, type ReactNode } from "react";
import { qtyIn, sharedQty, type PickDraft } from "@/lib/products/pick-draft";
import { QTY_OPTIONS, overLimit } from "@/lib/products/qty";

export type PickProfile = {
  id: string;
  name: string;
  active: boolean;
  /** Target's: a login with no address or card, named by its email, for raffles alone. */
  raffleOnly?: boolean;
};

/** FIELD_SM written out: the edge has to swap, and an appended border colour wouldn't win. */
const qtySelect = (over: boolean) =>
  "h-11 w-20 shrink-0 rounded-control border bg-[var(--color-ink)] px-2 text-base text-[var(--color-fg)] sm:h-8 sm:text-sm " +
  (over ? "border-[var(--color-warn)]" : "border-[var(--color-edge-strong)]");

/**
 * Which of a member's profiles a product runs on, or a raffle is entered with, and how many each
 * buys. The first row is all of them at once, any added later included.
 */
export function ProfilePicks({
  title,
  profiles,
  draft,
  onChange,
  limit,
}: {
  title: string;
  /** The ones switched on. */
  profiles: PickProfile[];
  draft: PickDraft;
  onChange: (draft: PickDraft) => void;
  /** Offers a qty, and warns past the retailer's limit where it posts one. */
  limit?: { maxQty: number | null; retailer: string };
}) {
  const headingId = useId();
  const warningId = useId();
  const { all, picked } = draft;
  const shared = sharedQty(draft);
  const over = (qty: number | null) => overLimit(qty, limit?.maxQty);

  const select = (label: string, value: number | null, set: (qty: number) => void) => (
    <select
      value={value ?? ""}
      onChange={(event) => set(Number(event.currentTarget.value))}
      aria-label={label}
      aria-describedby={over(value) ? warningId : undefined}
      className={qtySelect(over(value))}
    >
      {value === null && (
        <option value="" disabled>
          Mixed
        </option>
      )}
      {QTY_OPTIONS.map((qty) => (
        <option key={qty}>{qty}</option>
      ))}
    </select>
  );
  const row = (profile: PickProfile) => {
    const ticked = picked.includes(profile.id);
    return (
      <PickRow
        key={profile.id}
        label={profile.name}
        checked={ticked}
        onChange={() =>
          onChange({
            ...draft,
            all: false,
            picked: ticked ? picked.filter((id) => id !== profile.id) : [...picked, profile.id],
          })
        }
        end={
          limit &&
          ticked &&
          select(`Qty for ${profile.name}`, qtyIn(draft, profile.id), (qty) =>
            onChange({ ...draft, own: { ...draft.own, [profile.id]: qty } }),
          )
        }
      />
    );
  };
  const raffleOnly = profiles.filter((p) => p.raffleOnly);

  return (
    <section aria-labelledby={headingId} className="mt-7">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h3 id={headingId} className="text-base font-semibold text-white">
          {title}
        </h3>
        {limit && (
          <span
            data-tip="How many each checkout buys"
            className="w-20 shrink-0 text-xs font-medium text-[var(--color-muted)]"
          >
            Qty
          </span>
        )}
      </div>
      <ul>
        <PickRow
          label="All profiles, and any I add later"
          checked={all}
          some={!all && picked.length > 0}
          onChange={() =>
            onChange({ ...draft, all: !all, picked: all ? [] : profiles.map((p) => p.id) })
          }
          end={
            limit &&
            picked.length !== 1 &&
            (all || picked.length > 0) &&
            select("Qty for every profile", shared, (qty) => onChange({ ...draft, qty, own: {} }))
          }
        />
        {profiles.filter((p) => !p.raffleOnly).map(row)}
        {raffleOnly.length > 0 && (
          <li className="pt-4 pb-1 text-sm font-semibold text-white">Raffle only</li>
        )}
        {raffleOnly.map(row)}
      </ul>
      {/* Always there, so a screen reader hears the warning the moment a qty brings it in. */}
      <p id={warningId} aria-live="polite" className="mt-2 text-sm text-[var(--color-warn)]">
        {limit &&
          picked.some((id) => over(qtyIn(draft, id))) &&
          `${limit.retailer}’s limit is ${limit.maxQty}. More may cause problems at checkout.`}
      </p>
    </section>
  );
}

export function PickRow({
  label,
  checked,
  some = false,
  onChange,
  end,
}: {
  label: string;
  checked: boolean;
  /** Some, not all, of what it stands for: neither on nor off. */
  some?: boolean;
  onChange: () => void;
  end?: ReactNode;
}) {
  return (
    <li className="flex min-h-13 items-center gap-3 sm:min-h-10">
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 self-stretch text-sm">
        <input
          type="checkbox"
          checked={checked}
          ref={(el) => {
            if (el) el.indeterminate = some;
          }}
          onChange={onChange}
          className="size-5 shrink-0 accent-[var(--color-brand)] sm:size-4"
        />
        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      </label>
      {end}
    </li>
  );
}
