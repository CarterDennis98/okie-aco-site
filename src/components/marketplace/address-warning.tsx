"use client";

import { useState } from "react";
import { WINS_PER_ADDRESS, crowdedSentence, type Crowded } from "@/lib/marketplace/address-limit";

/**
 * The per-address warning (address-limit.ts), as claiming and changing a claim's checkout both
 * ask it: what would go past the limit, and the box a buyer ticks to go on anyway.
 *
 * `choice` is what's picked, as text: another choice is counted afresh, and its box starts empty.
 * `known` is what the page can count for itself; the server counts again and can say more.
 */
export function useAddressLimit(choice: string, known: Crowded[] = []) {
  const [counted, setCounted] = useState<{ choice: string; crowded: Crowded[] } | null>(null);
  const [agreedTo, setAgreedTo] = useState<string | null>(null);
  const crowded = counted?.choice === choice ? counted.crowded : known;
  return {
    crowded,
    understood: crowded.length > 0 && agreedTo === choice,
    setUnderstood: (yes: boolean) => setAgreedTo(yes ? choice : null),
    /** The server stopped it: past the limit in a way the page didn't know. */
    stopped: (found: Crowded[]) => {
      setCounted({ choice, crowded: found });
      setAgreedTo(null);
    },
  };
}

export function AddressLimit({
  limit,
  sellerName,
}: {
  limit: ReturnType<typeof useAddressLimit>;
  sellerName: string;
}) {
  if (limit.crowded.length === 0) return null;
  return (
    <div role="status" className="mt-6 text-sm">
      {limit.crowded.map((entry) => (
        <p key={entry.key} className="text-[var(--color-warn)]">
          {crowdedSentence(entry)}
        </p>
      ))}
      <Check checked={limit.understood} onChange={limit.setUnderstood}>
        I understand wins past {WINS_PER_ADDRESS} per address are usually cancelled, and that{" "}
        {sellerName} decides whether to honor them
      </Check>
    </div>
  );
}

/** A box that has to be ticked before the form can be sent. */
export function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-3 text-sm">
      <input
        type="checkbox"
        required
        checked={checked}
        onChange={(event) => onChange(event.currentTarget.checked)}
        className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand)]"
      />
      <span>{children}</span>
    </label>
  );
}
