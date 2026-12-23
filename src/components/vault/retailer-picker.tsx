"use client";

import { SiteLogo } from "@/components/site-logo";
import { LABEL } from "@/components/ui/styles";

/** A retailer as a logo to press: a filter above the list, or a choice in a form. */
export const TILE =
  "inline-flex h-12 min-w-16 shrink-0 items-center justify-center gap-2 rounded-control border px-4 text-sm font-semibold whitespace-nowrap transition-colors";
export const TILE_ON = "border-[var(--color-fg)] bg-[var(--color-elevated)] text-white";
export const TILE_OFF =
  "border-[var(--color-edge)] text-[var(--color-fg)] hover:border-[var(--color-edge-strong)] hover:bg-[var(--color-elevated)]";
/** A logo's height in one. */
export const TILE_LOGO = 26;

/** Which retailer a form is for. The form sends its own `siteKey`. */
export function RetailerPicker({
  siteKeys,
  logos,
  value,
  onChange,
}: {
  siteKeys: string[];
  logos: Record<string, string | null>;
  value: string | null;
  onChange: (siteKey: string) => void;
}) {
  return (
    <fieldset className="mb-7">
      <legend className={LABEL}>Retailer</legend>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {siteKeys.map((key) => (
          <label
            key={key}
            className={`${TILE} relative cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-focus)] ${key === value ? TILE_ON : TILE_OFF}`}
          >
            <input
              type="radio"
              name="retailer"
              value={key}
              checked={key === value}
              onChange={() => onChange(key)}
              required
              className="absolute size-0 opacity-0"
            />
            <SiteLogo site={key} logo={logos[key] ?? null} height={TILE_LOGO} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
