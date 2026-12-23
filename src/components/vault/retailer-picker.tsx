"use client";

import { SiteLogo } from "@/components/site-logo";
import { LABEL, TILE, TILE_LOGO, TILE_OFF, TILE_ON } from "@/components/ui/styles";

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
