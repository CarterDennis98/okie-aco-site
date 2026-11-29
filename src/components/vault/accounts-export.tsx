"use client";

import { rememberedPerSite } from "@/components/vault/remembered-choice";
import {
  ACCOUNT_FORMAT_KEYS,
  DEFAULT_ACCOUNT_FORMAT,
  accountFormatLabel,
  isAccountFormat,
} from "@/lib/vault/account-format";

/**
 * The accounts export, with the line shape picked right beside it: `email:password`,
 * `email:::password` or `email;password`, whichever the bot loading the file reads. See
 * account-format.ts.
 *
 * REMEMBERED PER RETAILER, in this browser, and read by every accounts link on the page (the
 * whole retailer, one member, the ticked members), so changing it beside one changes them all.
 * See remembered-choice.ts.
 *
 * Nothing here decides what may be exported. The route checks who is asking, and refuses a
 * separator it doesn't know.
 *
 * Drawn as one outlined tool -- BUTTON_OUTLINE_SM's edge, corner, type and neutral hover
 * (components/ui/styles.ts) -- with the select as a segment of it behind a divider. Each half
 * rounds its own outer corners rather than the box clipping them with overflow-hidden, which
 * also clipped the focus ring off both halves.
 */

const { useChoice: useAccountFormat, save: saveAccountFormat } = rememberedPerSite(
  "okie:accounts:format",
  isAccountFormat,
);

export function AccountsExport({
  href,
  siteKey,
  label,
  compact = false,
}: {
  /** The export URL, ending in `format=accounts`, with no `sep` -- this adds it. */
  href: string;
  siteKey: string;
  label: string;
  /** The bulk bar's version: a phone-sized touch height, and a surface fill to sit on its tint. */
  compact?: boolean;
}) {
  const format = useAccountFormat(siteKey, DEFAULT_ACCOUNT_FORMAT);
  // The default leaves the URL exactly as it was before there was a choice.
  const target = format === DEFAULT_ACCOUNT_FORMAT ? href : `${href}&sep=${format}`;

  return (
    <span
      className={
        "inline-flex items-stretch rounded-control border border-[var(--color-edge-strong)] " +
        (compact ? "bg-[var(--color-surface)]" : "")
      }
    >
      <a
        href={target}
        // Plain anchor with `download`, not a Link: this is a file, not a route transition.
        download
        className={
          "inline-flex items-center rounded-l-control px-3 py-1.5 text-sm font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-elevated)] hover:text-white " +
          (compact ? "min-h-11 sm:min-h-0" : "")
        }
      >
        {label}
      </a>
      {/* A field, so 16px on a phone like every other (FIELD). */}
      <select
        aria-label={`${label}: line format`}
        title="What your bot splits each line on. Remembered for this retailer, in this browser."
        value={format}
        onChange={(event) => {
          const next = event.currentTarget.value;
          if (isAccountFormat(next)) saveAccountFormat(siteKey, next);
        }}
        className="rounded-r-control border-l border-[var(--color-edge-strong)] bg-[var(--color-ink)] px-2 font-mono text-base font-medium text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)] focus:text-[var(--color-fg)] sm:text-sm"
      >
        {ACCOUNT_FORMAT_KEYS.map((key) => (
          <option key={key} value={key}>
            {accountFormatLabel(key)}
          </option>
        ))}
      </select>
    </span>
  );
}
