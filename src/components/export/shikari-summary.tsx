"use client";

import { useState } from "react";
import {
  detail,
  extras,
  gather,
  headline,
  summarySections,
  summaryText,
  type SummarySection,
  type SummaryTone,
} from "@/lib/shikari/summary";
import type { BuildReport, ProfileLine } from "@/lib/shikari/types";
import { Status } from "@/components/ui/status";
import { BUTTON_QUIET, type Tone } from "@/components/ui/styles";

/**
 * The short version of what an export changes -- which profiles are new, activated,
 * updated, deactivated or removed, and what else was cleared out -- shown above each
 * instance's full review, and on its own once the files are downloaded. The words come from
 * lib/shikari/summary.ts, which is also what Copy puts on the clipboard.
 */

/** Past this many names, a heading's names are folded away behind their count. */
const FOLD = 12;

/**
 * Each heading is a status -- a dot and its word -- coloured by where its profiles end up:
 * green for still running (new, activated, and updated, which keep running with fresh
 * details), amber for deactivated, which stop, and grey for removed, which are gone.
 */
const TONES: Record<SummaryTone, Tone> = {
  good: "good",
  fg: "good",
  warn: "warn",
  muted: "neutral",
};

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard is permission-gated. The summary is on screen either way.
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      className={`${BUTTON_QUIET} inline-flex min-h-11 items-center px-2 sm:min-h-0`}
    >
      {copied ? "Copied" : label}
    </button>
  );
}

function Names({ lines, withWhy }: { lines: ProfileLine[]; withWhy: boolean }) {
  const text = lines.map((l) => (withWhy && l.why ? `${l.name} (${l.why})` : l.name)).join(", ");
  if (lines.length <= FOLD) return <span className="text-[var(--color-fg)]">{text}</span>;
  return (
    <details className="inline">
      {/* Left at the list's 12px: it sits mid-line among the names it unfolds. */}
      <summary className="inline cursor-pointer text-[var(--color-muted)] hover:text-[var(--color-fg)]">
        Show {lines.length}
      </summary>
      <span className="block text-[var(--color-fg)]">{text}</span>
    </details>
  );
}

function SectionView({ section }: { section: SummarySection }) {
  if (section.lines.length === 0) return null;
  return (
    <div>
      {/* A flex row: as inline text, the status would take its baseline from the dot and sit
          low. */}
      <p className="flex">
        <Status tone={TONES[section.tone]}>
          {section.title} <span className="font-normal tabular-nums">({section.lines.length})</span>
        </Status>
      </p>
      {section.by === "line" ? (
        <ul className="mt-0.5 max-h-60 space-y-0.5 overflow-y-auto">
          {section.lines.map((line, i) => {
            const more = detail(line);
            return (
              <li key={`${line.name}-${i}`}>
                <span className="text-white">{line.name}</span>
                {line.owner && <span className="text-[var(--color-muted)]"> · {line.owner}</span>}
                {more && <span className="text-[var(--color-muted)]"> — {more}</span>}
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="mt-0.5 space-y-0.5">
          {gather(section).map(([label, lines]) => (
            <li key={label}>
              <span className="text-[var(--color-muted)]">
                {label} ({lines.length}):
              </span>{" "}
              <Names lines={lines} withWhy={section.by === "group"} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ChangeSummary({
  position,
  fileName,
  report,
}: {
  position: number;
  fileName: string;
  report: BuildReport;
}) {
  const also = extras(report);
  return (
    <div className="rounded-panel border border-[var(--color-edge)] bg-[var(--color-ink)]/40 px-4 py-3 text-xs">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="text-sm">
          <span className="font-semibold text-white">Profiles</span>{" "}
          <span className="text-[var(--color-fg)]">{headline(report)}</span>
        </p>
        <CopyButton text={summaryText(position, fileName, report)} label="Copy summary" />
      </div>
      <div className="mt-2 space-y-2">
        {summarySections(report).map((section) => (
          <SectionView key={section.title} section={section} />
        ))}
      </div>
      {also.length > 0 && (
        <p className="mt-2 text-[var(--color-muted)]">Also taken out: {also.join(", ")}.</p>
      )}
    </div>
  );
}
