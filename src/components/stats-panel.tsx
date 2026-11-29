"use client";

import { useState } from "react";
import type { Drop, RangeStats, StatsRange } from "@/db/queries/public";
import { DropsCarousel } from "@/components/drops-carousel";
import { CountTo } from "@/components/ui/count-to";
import { FILTER, FILTER_GROUP, FILTER_OFF, FILTER_ON, PANEL } from "@/components/ui/styles";

/**
 * Headline numbers are STAT TILES, not a chart -- three values with no time dimension
 * is exactly the case the form heuristic says isn't a chart. Proportional figures
 * (not tabular) because tabular-nums gives every digit the width of a zero, which
 * reads loose at display sizes; tabular is for aligned columns.
 *
 * The figure counts to its new value when the range toggle changes it (CountTo), so 312
 * turning into 4,180 reads as a change rather than a different page.
 */
function StatTile({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex-1 px-4 py-5 text-center sm:px-5">
      <div className="text-3xl font-bold text-white sm:text-4xl">
        <CountTo value={value} />
      </div>
      <div className="mt-1.5 text-xs font-medium text-[var(--color-muted)]">{label}</div>
    </div>
  );
}

export type StatsPanelData = { stats: RangeStats; drops: Drop[] };

export function StatsPanel({ recent, all }: { recent: StatsPanelData; all: StatsPanelData }) {
  const [range, setRange] = useState<StatsRange>("recent");
  const { stats, drops } = range === "recent" ? recent : all;

  const options: { value: StatsRange; label: string }[] = [
    { value: "recent", label: "Last 30 days" },
    { value: "all", label: "All time" },
  ];

  return (
    <section aria-label="Checkout activity">
      {/* Filters in one row above the data -- the same shape as every other filter on the
          site: a neutral fill and a short red underline on the selected one. */}
      <div role="group" aria-label="Time range" className={`${FILTER_GROUP} mb-3`}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => setRange(option.value)}
            aria-pressed={range === option.value}
            className={`${FILTER} ${range === option.value ? FILTER_ON : FILTER_OFF}`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className={`${PANEL} flex divide-x divide-[var(--color-edge)]`}>
        <StatTile value={stats.checkouts} label="Checkouts" />
        <StatTile value={stats.units} label="Units" />
        <StatTile value={stats.members} label="Members" />
      </div>

      <DropsCarousel drops={drops} />
    </section>
  );
}
