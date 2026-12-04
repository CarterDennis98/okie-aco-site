"use client";

import { ADDRESS_LIMIT_RISK, WINS_PER_ADDRESS, crowdedSentence, type Crowded } from "@/lib/marketplace/address-limit";

/**
 * The per-address warning (address-limit.ts), as the claim dialog and a claim's "Change card or
 * address" show it, and the checkbox a buyer ticks to go on anyway.
 */

export function AddressWarning({ crowded, hint }: { crowded: Crowded[]; hint?: string }) {
  if (crowded.length === 0) return null;
  return (
    <div role="status" className="rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-3 py-2 text-sm">
      {crowded.map((entry) => (
        <p key={entry.key} className="font-medium text-[var(--color-warn)]">
          {crowdedSentence(entry)}
        </p>
      ))}
      <p className="mt-1 text-xs text-[var(--color-fg)]">
        {ADDRESS_LIMIT_RISK}
        {hint ? ` ${hint}` : ""}
      </p>
    </div>
  );
}

export function AddressLimitCheck({
  checked,
  onChange,
  sellerName,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  sellerName: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand)]"
      />
      <span>
        I understand wins past {WINS_PER_ADDRESS} per address may be cancelled, and that it&rsquo;s up to {sellerName}{" "}
        whether to honor them.
      </span>
    </label>
  );
}
