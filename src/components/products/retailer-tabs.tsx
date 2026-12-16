import Link from "next/link";
import { NAV_LINK, NAV_LINK_OFF, NAV_LINK_ON } from "@/components/ui/styles";
import { SKU_LISTS, type SkuSite } from "@/lib/products/sku-lists";
import { siteStyle } from "@/lib/sites";

/**
 * The SKU pages' own row: back to the dashboard, and between the retailers members sign up
 * for -- Target's products and raffles, then each retailer with a SKU page of its own. The
 * dashboard keeps its one "SKUs" link, to Target's, so its row of links stays short.
 */
export function RetailerTabs({ current }: { current: "target" | SkuSite }) {
  const items = [
    { key: "target", href: "/dashboard/products" },
    ...Object.values(SKU_LISTS).map((list) => ({ key: list.site, href: list.path })),
  ];
  return (
    // -mx-3 lines the first label up with the page's left edge, as on the admin row.
    <nav aria-label="SKU pages" className="-mx-3 flex flex-wrap items-center gap-1">
      <Link href="/dashboard" className={`${NAV_LINK} ${NAV_LINK_OFF}`}>
        ← Dashboard
      </Link>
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
