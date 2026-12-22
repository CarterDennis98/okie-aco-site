import { SiteLogo } from "@/components/site-logo";
import { SECTION_TITLE } from "@/components/ui/styles";
import { resolveSiteLogo } from "@/lib/site-logo";
import { supportedSites } from "@/lib/sites";

/**
 * The retailers Okie ACO can check out on, as their logos.
 *
 * Driven by the site config rather than by checkout data, so a retailer we support but
 * haven't hit recently is still here.
 */
export function SupportedSites() {
  return (
    <section aria-labelledby="supported-retailers">
      <h2 id="supported-retailers" className={SECTION_TITLE}>
        Supported retailers
      </h2>
      <ul className="mt-6 flex flex-wrap items-center gap-x-10 gap-y-6 lg:justify-between lg:gap-x-6">
        {supportedSites().map((site) => (
          <li key={site.key}>
            <SiteLogo site={site.key} logo={resolveSiteLogo(site.key)} height={40} />
          </li>
        ))}
      </ul>
    </section>
  );
}
