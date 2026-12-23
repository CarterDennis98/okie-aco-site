"use client";

import { rememberedPerSite } from "@/components/vault/remembered-choice";
import { plural } from "@/lib/format";
import {
  DEFAULT_SELLER_FORMAT,
  exportHref,
  isSellerFormat,
  SELLER_FORMATS,
} from "@/lib/marketplace/claim-export";

/**
 * A seller's export of claims with the bot it's for picked right beside it -- AYCD, Valor or
 * Shikari -- on a claim's own page and on Open claims. See SELLER_FORMATS.
 *
 * REMEMBERED PER RETAILER, in this browser, and shared by both pages: a seller runs a retailer's
 * wins on the same bot every time. See remembered-choice.ts.
 *
 * Drawn as one outlined button with the select as a segment of it behind a divider. Each half
 * rounds its own outer corners rather than the box clipping them with overflow-hidden, which
 * also clipped the focus ring off both halves.
 *
 * Nothing here decides what may be exported: the route checks who is asking.
 */

const { useChoice: useSellerFormat, save: saveSellerFormat } = rememberedPerSite(
  "okie:marketplace:format",
  isSellerFormat,
);

const HALF =
  "inline-flex min-h-11 items-center rounded-l-control px-3 py-1.5 text-sm font-semibold text-[var(--color-fg)] sm:min-h-0";

export function ClaimsExport({
  siteKey,
  batchIds,
  profiles,
}: {
  siteKey: string;
  /** The claims to export. None: the button is off, and the bot can still be picked. */
  batchIds: readonly string[];
  /** How many profiles that makes, a win each. */
  profiles: number;
}) {
  const format = useSellerFormat(siteKey, DEFAULT_SELLER_FORMAT);
  const label =
    profiles > 0 ? `Export ${profiles} ${plural(profiles, "profile")}` : "Export profiles";
  return (
    <span className="inline-flex items-stretch rounded-control border border-[var(--color-edge-strong)]">
      {batchIds.length === 0 ? (
        <button type="button" disabled className={`${HALF} cursor-not-allowed opacity-60`}>
          {label}
        </button>
      ) : (
        <a
          // A file, not another page. With no `download` on it, because a refusal is worth
          // reading (whose card couldn't be opened, or that it's all ordered) and the browser
          // would show one as a failed download. The file downloads by its own header.
          href={exportHref(batchIds, format)}
          className={`${HALF} transition-colors hover:bg-[var(--color-elevated)] hover:text-white`}
        >
          {label}
        </a>
      )}
      {/* A field, so 16px on a phone like every other (FIELD). */}
      <select
        aria-label="Bot"
        value={format}
        onChange={(event) => {
          const next = event.currentTarget.value;
          if (isSellerFormat(next)) saveSellerFormat(siteKey, next);
        }}
        className="rounded-r-control border-l border-[var(--color-edge-strong)] bg-[var(--color-ink)] px-2 text-base font-medium text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)] focus:text-[var(--color-fg)] sm:text-sm"
      >
        {Object.entries(SELLER_FORMATS).map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </span>
  );
}
