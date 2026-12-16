"use client";

import { ExportPicker } from "@/components/vault/export-picker";
import { rememberedPerSite } from "@/components/vault/remembered-choice";
import { plural } from "@/lib/format";
import {
  DEFAULT_SELLER_FORMAT,
  exportHref,
  isSellerFormat,
  SELLER_FORMATS,
  type SellerFormat,
} from "@/lib/marketplace/claim-export";

/**
 * A seller's export of claims with the bot it's for picked right beside it -- AYCD, Valor or
 * Shikari -- on a claim's own page and on Open claims. See SELLER_FORMATS.
 *
 * REMEMBERED PER RETAILER, in this browser, and shared by both pages: a seller runs a retailer's
 * wins on the same bot every time. See remembered-choice.ts.
 */

const { useChoice: useSellerFormat, save: saveSellerFormat } = rememberedPerSite(
  "okie:marketplace:format",
  isSellerFormat,
);

const CHOICES = (Object.keys(SELLER_FORMATS) as SellerFormat[]).map((key) => ({
  key,
  label: SELLER_FORMATS[key],
}));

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
  return (
    <ExportPicker
      href={batchIds.length > 0 ? exportHref(batchIds, format) : null}
      label={profiles > 0 ? `Export ${profiles} ${plural(profiles, "profile")}` : "Export profiles"}
      choice={format}
      choices={CHOICES}
      onChoose={(next) => {
        if (isSellerFormat(next)) saveSellerFormat(siteKey, next);
      }}
      selectLabel="Export profiles: which bot they're for"
      title="Which bot loads the file. Remembered for this retailer, in this browser."
      compact
      // A refusal here is worth reading: whose card couldn't be opened, or that it's all ordered.
      download={false}
    />
  );
}
