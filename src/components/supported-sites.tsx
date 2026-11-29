import { existsSync } from "node:fs";
import path from "node:path";
import Image from "next/image";
import { onTint, siteMonogram, supportedSites } from "@/lib/sites";
import { SECTION_BAR, SECTION_TITLE } from "@/components/ui/styles";

/**
 * The retailers Okie ACO can check out on.
 *
 * Driven by the site config rather than by checkout data, so a retailer we support but
 * haven't hit recently still advertises. Logos are resolved from disk at render time --
 * this is a server component, so the filesystem check is fine here (unlike SiteChip,
 * which renders inside the client carousel).
 */
export function SupportedSites() {
  const sites = supportedSites().map((site) => ({
    ...site,
    hasLogo: existsSync(path.join(process.cwd(), "public", site.logo.replace(/^\//, ""))),
  }));

  if (sites.length === 0) return null;

  return (
    <section className="mt-16">
      <h2 className={`${SECTION_TITLE} mb-4`}>
        <span aria-hidden className={SECTION_BAR} />
        Supported sites
      </h2>

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {sites.map((site) => (
          <li
            key={site.key}
            // `reveal`: rises as it scrolls into view (globals.css).
            className="reveal flex flex-col items-center gap-3 rounded-panel border border-[var(--color-edge)] bg-[var(--color-surface)] px-4 py-5 transition-colors hover:border-[var(--color-edge-strong)]"
          >
            {site.hasLogo ? (
              // Bare on the card surface -- the logos are transparent PNGs. Only marks
              // measured as illegible on dark get a plate (see lib/sites.ts).
              <span
                className={
                  "grid h-12 w-full place-items-center overflow-hidden rounded-control px-3 " +
                  (site.needsLightBacking ? "bg-white" : "")
                }
              >
                <Image
                  src={site.logo}
                  alt=""
                  width={site.width}
                  height={site.height}
                  sizes="160px"
                  className="h-9 w-full object-contain"
                />
              </span>
            ) : (
              <span
                aria-hidden
                className="grid h-12 w-full place-items-center rounded-control text-lg font-bold"
                style={{ backgroundColor: site.tint, color: onTint(site.tint) }}
              >
                {siteMonogram(site.label)}
              </span>
            )}
            <span className="text-center text-sm font-medium text-[var(--color-fg)]">
              {site.label}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
