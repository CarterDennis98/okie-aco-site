import Link from "next/link";
import { NAV_LINK, NAV_LINK_OFF, NAV_LINK_ON } from "@/components/ui/styles";
import { SKU_LISTS, type SkuSite } from "@/lib/products/sku-lists";
import { siteStyle } from "@/lib/sites";

/**
 * The product pages' own row: Target's products and raffles, then each retailer with a page of
 * its own. The menu has one "Products" link, to Target's.
 */
export function RetailerTabs({ current }: { current: "target" | SkuSite }) {
  const items = [
    { key: "target", href: "/dashboard/products" },
    ...Object.values(SKU_LISTS).map((list) => ({ key: list.site, href: list.path })),
  ];
  return (
    // -mx-3 lines the first label up with the page's left edge.
    <nav aria-label="Retailers" className="-mx-3 flex flex-wrap items-center gap-1">
      {items.map((item) => {
        const here = item.key === current;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={here ? "page" : undefined}
            className={`${NAV_LINK} ${here ? NAV_LINK_ON : NAV_LINK_OFF}`}
          >
            {siteStyle(item.key).label}
          </Link>
        );
      })}
    </nav>
  );
}
