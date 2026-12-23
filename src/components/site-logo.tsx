import Image from "next/image";
import { siteStyle } from "@/lib/sites";

/**
 * A retailer's logo standing in for its name: the name is the image's alt text and its
 * tooltip. A retailer with no artwork yet shows its name instead.
 *
 * `logo` is resolved on the SERVER (lib/site-logo.ts) and passed in, because this also renders
 * inside client components, which must not touch the filesystem.
 *
 * The width is worked out from the artwork's own proportions, so the space is held before the
 * image loads and logos of different shapes still share one height.
 */
export function SiteLogo({
  site,
  logo,
  height,
}: {
  site: string;
  logo: string | null;
  height: number;
}) {
  const style = siteStyle(site);
  if (!logo) return <span className="text-sm font-medium">{style.label}</span>;

  const width = Math.round((height * style.width) / style.height);
  return (
    <Image
      src={logo}
      alt={style.label}
      data-tip={style.label}
      width={width}
      height={height}
      style={{ width, height }}
      // Kept in proportion where a column is narrower than a wide logo. Only the marks measured
      // as illegible on the dark page get a plate (lib/sites.ts).
      className={`object-contain ${style.needsLightBacking ? "rounded-control bg-white" : ""}`}
    />
  );
}
