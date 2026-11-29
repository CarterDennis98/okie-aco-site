import Image from "next/image";
import type { Drop } from "@/db/queries/public";
import { count, plural } from "@/lib/format";
import { SiteChip } from "@/components/site-chip";
import { PANEL } from "@/components/ui/styles";

/**
 * One drop, with its top items as a horizontal bar chart.
 *
 * Chart decisions follow the dataviz method: product names are nominal, so every bar
 * wears the SAME hue rather than being shaded by value -- bar length already encodes
 * magnitude, and colouring by it would spend the identity channel twice. One series,
 * so no legend. Values live in an aligned right-hand column instead of at the bar tip
 * so a 2-unit bar can never collide with or clip its own label next to a 288-unit one.
 *
 * The quieter card from the style guide: one outer edge (the metric strip sits on the card
 * surface, keeping only its column dividers), 12px sentence-case metric labels under bigger
 * figures, and 3px bars in Okie red at 70% over a solid #2D2D2D track.
 *
 * The bars grow from zero when a card arrives, a beat apart down the card and across the row
 * (`index` is the card's place in the carousel page), so the biggest seller reads first.
 */

const DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  timeZone: "America/Chicago",
};

function ItemThumb({ src }: { src: string | null }) {
  if (!src) {
    return (
      <div
        aria-hidden
        className="size-8 shrink-0 rounded-control border border-[var(--color-edge)] bg-[var(--color-elevated)]"
      />
    );
  }
  return (
    <Image
      src={src}
      alt=""
      width={32}
      height={32}
      className="size-8 shrink-0 rounded-control border border-[var(--color-edge)] bg-white object-contain"
    />
  );
}

export function DropCard({ drop, index = 0 }: { drop: Drop; index?: number }) {
  const max = Math.max(...drop.topItems.map((i) => i.units), 1);
  const date = new Intl.DateTimeFormat("en-US", DATE_FORMAT).format(drop.startedAt);

  return (
    <article className={`${PANEL} p-5`}>
      <header className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="text-base font-bold text-white">{date}</h3>
        <SiteChip site={drop.site} logo={drop.siteLogo} />
      </header>

      <dl className="mb-4 flex divide-x divide-[var(--color-edge)] border-b border-[var(--color-edge)] pb-3">
        {[
          { label: "Checkouts", value: drop.checkouts },
          { label: "Units", value: drop.units },
          { label: "Members", value: drop.members },
        ].map((stat) => (
          // column-reverse puts the figure on top while the markup keeps dt before dd.
          <div key={stat.label} className="flex flex-1 flex-col-reverse px-2 py-1 text-center">
            <dt className="mt-0.5 text-xs text-[var(--color-muted)]">{stat.label}</dt>
            <dd className="text-xl font-bold text-white">{count(stat.value)}</dd>
          </div>
        ))}
      </dl>

      <ul className="flex flex-col gap-3">
        {drop.topItems.map((item, row) => (
          <li key={item.id} className="flex items-center gap-3">
            <ItemThumb src={item.imageUrl} />
            <div className="min-w-0 flex-1">
              <p className="mb-1.5 truncate text-xs text-[var(--color-fg)]">{item.label}</p>
              <div
                className="h-[3px] overflow-hidden rounded-full bg-[var(--color-elevated)]"
                role="img"
                aria-label={`${item.units} ${plural(item.units, "unit")}`}
              >
                <div
                  className="h-full origin-left rounded-full bg-[var(--color-brand)] opacity-70 motion-safe:animate-grow-x"
                  style={{
                    // min-width keeps a tiny bar visible beside a dominant one without
                    // overstating it
                    width: `max(3px, ${(item.units / max) * 100}%)`,
                    // After the page's own entrance has started, then down and across.
                    animationDelay: `${200 + index * 80 + row * 60}ms`,
                  }}
                />
              </div>
            </div>
            {/* Aligned column of numbers -- where tabular-nums belongs. The unit sits
                in muted text so the figure still reads first. */}
            <span className="w-16 shrink-0 text-right text-sm font-semibold text-white tabular-nums">
              {count(item.units)}
              <span className="ml-1 text-xs font-normal text-[var(--color-muted)]">qty</span>
            </span>
          </li>
        ))}
      </ul>

      {drop.otherItems > 0 && (
        <p className="mt-3 text-xs text-[var(--color-muted)]">
          + {drop.otherItems} more {plural(drop.otherItems, "product")}
        </p>
      )}
    </article>
  );
}
