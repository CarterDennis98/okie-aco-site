import Image from "next/image";
import { onTint, siteMonogram, siteStyle } from "@/lib/sites";

/**
 * Retailer label: logo + name, on the card's own surface.
 *
 * It used to sit on a low-alpha tint of the retailer's brand colour inside a pill. The style
 * guide's quieter drop card dropped the pill: the logo already says which retailer it is, and
 * a coloured lozenge in every card's corner competed with the numbers the card is for.
 *
 * `logo` is resolved on the SERVER (resolveSiteLogo in db/queries/public.ts) and passed
 * in. This renders inside the client-side carousel, so it must not touch the
 * filesystem -- doing so pulls node:fs into the browser bundle and Turbopack hard-fails.
 */
export function SiteChip({ site, logo }: { site: string | null; logo?: string | null }) {
  if (!site) return null;
  const style = siteStyle(site);

  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-[var(--color-muted)]">
      {logo ? (
        // Bare by default -- these are transparent PNGs and a white plate behind every
        // one looked pasted on. Only marks measured as illegible on the dark surface
        // get a tile (see needsLightBacking in lib/sites.ts).
        <span
          className={
            "grid h-4 w-5 shrink-0 place-items-center overflow-hidden rounded-[3px] " +
            (style.needsLightBacking ? "bg-white px-px" : "")
          }
        >
          <Image
            src={logo}
            alt=""
            width={style.width}
            height={style.height}
            sizes="40px"
            // Fixed box, not w-auto: with auto width the element collapses to 0 until
            // the image loads, so the icon is invisible then shifts layout on arrival.
            className="h-3.5 w-full object-contain"
          />
        </span>
      ) : (
        // A monogram in the retailer's colour; the label beside it carries the meaning, so
        // the tile is decoration and hidden from assistive tech.
        <span
          aria-hidden
          className="grid h-4 w-5 place-items-center rounded-[3px] text-[8px] font-bold"
          style={{ backgroundColor: style.tint, color: onTint(style.tint) }}
        >
          {siteMonogram(style.label)}
        </span>
      )}
      {style.label}
    </span>
  );
}
