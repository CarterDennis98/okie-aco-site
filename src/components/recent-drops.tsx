"use client";

import { useState } from "react";
import Image from "next/image";
import { SiteLogo } from "@/components/site-logo";
import { BUTTON_OUTLINE, SECTION_TITLE } from "@/components/ui/styles";
import type { Drop } from "@/db/queries/public";
import { count } from "@/lib/format";

/** One row of three on a laptop. */
const SHOWN_FIRST = 3;

const DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "America/Chicago",
});

/** The latest drops, newest first: where, when, and how many of each product. */
export function RecentDrops({ drops }: { drops: Drop[] }) {
  const [showAll, setShowAll] = useState(false);
  if (drops.length === 0) return null;

  return (
    <section aria-labelledby="recent-drops" className="mt-16">
      <h2 id="recent-drops" className={SECTION_TITLE}>
        Recent drops
      </h2>

      {/* grid-cols-1 is load-bearing: an implicit column is auto-sized, and would grow to its
          longest product name and overflow the page. */}
      <div className="mt-6 grid grid-cols-1 gap-x-12 gap-y-12 md:grid-cols-2 lg:grid-cols-3">
        {(showAll ? drops : drops.slice(0, SHOWN_FIRST)).map((drop) => (
          <DropSummary key={drop.id} drop={drop} />
        ))}
      </div>

      {!showAll && drops.length > SHOWN_FIRST && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className={`${BUTTON_OUTLINE} mt-10 min-h-11 sm:min-h-0`}
        >
          Show more drops
        </button>
      )}
    </section>
  );
}

function DropSummary({ drop }: { drop: Drop }) {
  return (
    <article>
      <h3 className="flex items-center gap-3 text-base font-bold text-white">
        {drop.site && (
          // As wide as the product photos under it, so the date lines up with their names.
          <span className="grid min-w-12 place-items-center">
            <SiteLogo site={drop.site} logo={drop.siteLogo} height={24} />
          </span>
        )}
        {DATE_FORMAT.format(drop.startedAt)}
      </h3>

      <ul className="mt-4 flex flex-col gap-3">
        {drop.topItems.map((item) => (
          <li key={item.id} className="flex items-center gap-3 text-sm">
            {item.imageUrl ? (
              <Image
                src={item.imageUrl}
                alt=""
                width={48}
                height={48}
                className="size-12 shrink-0 rounded-control bg-white object-contain"
              />
            ) : (
              <span
                aria-hidden
                className="size-12 shrink-0 rounded-control bg-[var(--color-elevated)]"
              />
            )}
            <span title={item.label} className="line-clamp-2 min-w-0 flex-1">
              {item.label}
            </span>
            <span className="shrink-0 font-semibold text-white tabular-nums">
              ×{count(item.units)}
            </span>
          </li>
        ))}
      </ul>
    </article>
  );
}
