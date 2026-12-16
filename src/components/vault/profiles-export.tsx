"use client";

import { ExportPicker } from "@/components/vault/export-picker";
import { rememberedPerSite } from "@/components/vault/remembered-choice";
import {
  DEFAULT_PROFILE_FORMAT,
  isProfileFormat,
  profileFormatLabel,
  siteProfileFormats,
} from "@/lib/vault/profile-format";

/**
 * A profile export with the file's format picked right beside it: AYCD's JSON, or the CSV of
 * the bot that runs the retailer -- Hidden AIO's on Costco, Makebot's on Topps. See
 * profile-format.ts.
 *
 * Only where a retailer offers more than one format; everywhere else the page keeps its plain
 * AYCD link. REMEMBERED PER RETAILER, in this browser, and read by every profile link on the
 * page (the whole retailer, one member, the ticked members), exactly as AccountsExport keeps
 * the accounts line shape. See remembered-choice.ts.
 */

const { useChoice: useProfileFormat, save: saveProfileFormat } = rememberedPerSite(
  "okie:profiles:format",
  isProfileFormat,
);

export function ProfilesExport({
  href,
  siteKey,
  label,
  compact = false,
}: {
  /** The profile export URL, with no `format` -- this adds it. */
  href: string;
  siteKey: string;
  label: string;
  /** The bulk bar's version. See ExportPicker. */
  compact?: boolean;
}) {
  const formats = siteProfileFormats(siteKey);
  const remembered = useProfileFormat(siteKey, formats[0]);
  // A choice remembered for a format this retailer no longer offers falls back to its first.
  const format = formats.includes(remembered) ? remembered : formats[0];

  return (
    <ExportPicker
      // AYCD's leaves the URL exactly as it was before there was a choice.
      href={format === DEFAULT_PROFILE_FORMAT ? href : `${href}&format=${format}`}
      label={label}
      choice={format}
      choices={formats.map((key) => ({ key, label: profileFormatLabel(key) }))}
      onChoose={(next) => {
        if (isProfileFormat(next)) saveProfileFormat(siteKey, next);
      }}
      selectLabel={`${label}: file format`}
      title="Which bot loads the file. Remembered for this retailer, in this browser."
      compact={compact}
    />
  );
}
