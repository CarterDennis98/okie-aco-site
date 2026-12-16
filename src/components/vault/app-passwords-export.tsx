"use client";

import { ExportPicker } from "@/components/vault/export-picker";
import { rememberedPerSite } from "@/components/vault/remembered-choice";
import {
  DEFAULT_MAILBOX_FORMAT,
  MAILBOX_FORMATS,
  isMailboxFormat,
  siteMailboxFormats,
} from "@/lib/vault/profile-format";

/**
 * A runner's app-password export, with how each mailbox is written picked beside it: the lines
 * Makebot takes on Topps, or the CSV. See MAILBOX_FORMATS.
 *
 * Only where a retailer offers both; everywhere else the page keeps its plain CSV link.
 * REMEMBERED PER RETAILER, in this browser, like the other two exports' choices.
 */

const { useChoice: useMailboxFormat, save: saveMailboxFormat } = rememberedPerSite(
  "okie:imap:format",
  isMailboxFormat,
);

export function AppPasswordsExport({
  href,
  siteKey,
  label,
}: {
  /** The export URL, with `format=imap` and no `lines` -- this adds it. */
  href: string;
  siteKey: string;
  label: string;
}) {
  const formats = siteMailboxFormats(siteKey);
  const remembered = useMailboxFormat(siteKey, formats[0]);
  const format = formats.includes(remembered) ? remembered : formats[0];

  return (
    <ExportPicker
      href={format === DEFAULT_MAILBOX_FORMAT ? href : `${href}&lines=${format}`}
      label={label}
      choice={format}
      choices={formats.map((key) => ({ key, label: MAILBOX_FORMATS[key] }))}
      onChoose={(next) => {
        if (isMailboxFormat(next)) saveMailboxFormat(siteKey, next);
      }}
      selectLabel={`${label}: file format`}
      title="Which bot loads the file. Remembered for this retailer, in this browser."
    />
  );
}
