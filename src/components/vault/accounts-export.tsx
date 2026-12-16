"use client";

import { ExportPicker } from "@/components/vault/export-picker";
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
  /** The bulk bar's version. See ExportPicker. */
  compact?: boolean;
}) {
  const format = useAccountFormat(siteKey, DEFAULT_ACCOUNT_FORMAT);

  return (
    <ExportPicker
      // The default leaves the URL exactly as it was before there was a choice.
      href={format === DEFAULT_ACCOUNT_FORMAT ? href : `${href}&sep=${format}`}
      label={label}
      choice={format}
      choices={ACCOUNT_FORMAT_KEYS.map((key) => ({ key, label: accountFormatLabel(key) }))}
      onChoose={(next) => {
        if (isAccountFormat(next)) saveAccountFormat(siteKey, next);
      }}
      selectLabel={`${label}: line format`}
      title="What your bot splits each line on. Remembered for this retailer, in this browser."
      mono
      compact={compact}
    />
  );
}
