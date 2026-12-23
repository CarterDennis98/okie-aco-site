"use client";

import { useState } from "react";
import type { Instance } from "@/components/export/instance";
import { Chevron } from "@/components/ui/chevron";
import { ShowMoreList } from "@/components/ui/show-more-list";
import {
  BUTTON_QUIET,
  LIST_HEAD,
  LIST_LINE,
  LIST_PAD,
  LIST_ROW,
  LIST_ROW_OFF,
  SECTION_TITLE,
} from "@/components/ui/styles";
import type { ChangeRow, ProfileChange } from "@/lib/export/changes";

/** Everything on this tab sits on these columns: name, what happened, more about it. */
const COLUMNS = "lg:grid lg:grid-cols-[minmax(0,1fr)_8rem_minmax(0,1.5fr)_1rem] lg:gap-x-6";

/** What a build changes in the backup, to read before downloading it. */
export function ChangesTab({ instance }: { instance: Instance }) {
  const { build, current, hasBackup, bot, working } = instance;
  if (!build) {
    return hasBackup || working ? null : (
      <p className="mt-5 text-sm">
        Add this instance’s {bot} backup ({bot === "Shikari" ? ".bak" : ".zip"}) to see what will
        change.
      </p>
    );
  }
  const { checks, profiles, sections, text } = build.changes;

  return (
    // Kept in view while it's out of date, but plainly not what would download.
    <div className={`mt-5 ${current ? "" : "opacity-50"}`}>
      {checks.length > 0 && (
        <ul className="mb-5 space-y-2 text-sm text-[var(--color-warn)]">
          {checks.map((check) => (
            <li key={check}>{check}</li>
          ))}
        </ul>
      )}
      {profiles.map(({ title, rows }, index) => (
        <section key={title} className="mt-8 first:mt-0">
          <div className="flex items-center justify-between gap-4">
            <h3 className={SECTION_TITLE}>{title}</h3>
            {index === 0 && text && <CopyText label="Copy summary" text={text} />}
          </div>
          {rows.length > 0 ? <Profiles rows={rows} /> : <p className="mt-2 text-sm">No changes</p>}
        </section>
      ))}
      {sections.map(({ title, rows }) => (
        <section key={title} className="mt-8">
          <h3 className={SECTION_TITLE}>{title}</h3>
          <ShowMoreList
            panel
            first={12}
            step={50}
            label="Show more"
            rows={rows.map((row) => (
              <Row key={row.label} row={row} />
            ))}
          />
        </section>
      ))}
    </div>
  );
}

function Profiles({ rows }: { rows: ProfileChange[] }) {
  return (
    <ShowMoreList
      head={
        <div className={`hidden h-11 ${LIST_HEAD} ${COLUMNS}`}>
          <span>Profile</span>
          <span>Change</span>
          <span>Details</span>
        </div>
      }
      first={12}
      step={50}
      label="Show more profiles"
      rows={rows.map(({ name, change, details }, index) => (
        <li key={index} className={`${LIST_ROW} min-h-12 py-2 ${COLUMNS}`}>
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <p className="font-semibold text-white">{name}</p>
            {details && <p className="text-xs text-[var(--color-muted)] lg:hidden">{details}</p>}
          </div>
          <span>{change}</span>
          <span className="hidden lg:block">{details}</span>
        </li>
      ))}
    />
  );
}

function Row({ row: { label, value, names } }: { row: ChangeRow }) {
  const line = (
    <>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-white lg:col-span-2">
        {label}
      </span>
      <span className="max-w-1/2 text-right lg:max-w-none lg:text-left">{value}</span>
    </>
  );
  if (names.length === 0) {
    return (
      <li className={`${LIST_ROW} min-h-12 py-2 ${COLUMNS}`}>
        {line}
        {/* Where a line that opens has its chevron, so the values stay in line. */}
        <span className="w-4 lg:hidden" />
      </li>
    );
  }
  return (
    <li className={LIST_LINE}>
      <details className="group">
        <summary
          className={`flex min-h-12 cursor-pointer list-none items-center gap-x-3 py-2 text-sm transition-colors ${LIST_PAD} ${LIST_ROW_OFF} ${COLUMNS} [&::-webkit-details-marker]:hidden`}
        >
          {line}
          <Chevron className="text-[var(--color-muted)] transition-transform group-open:rotate-90" />
        </summary>
        <dl className={`space-y-2 pt-1 pb-4 text-sm ${LIST_PAD}`}>
          {names.map(({ label: which, items }) => (
            <div key={which ?? ""}>
              {which && <dt className="text-xs text-[var(--color-muted)]">{which}</dt>}
              <dd className="[overflow-wrap:anywhere]">{items.join(", ")}</dd>
            </div>
          ))}
        </dl>
      </details>
    </li>
  );
}

function CopyText({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard is permission-gated. What it says is on screen either way.
    }
  }
  return (
    <button type="button" onClick={copy} className={`${BUTTON_QUIET} min-h-11 sm:min-h-9`}>
      {copied ? "Copied" : label}
    </button>
  );
}
