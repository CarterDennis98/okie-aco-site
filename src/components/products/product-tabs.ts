import type { PageTab } from "@/components/ui/page-tabs";
import { hasRaffles } from "@/db/queries/raffles";
import type { Viewer } from "@/lib/auth/guard";
import { RAFFLES_PATH, TARGET_PRODUCTS_PATH } from "@/lib/products/paths";

/** Products and Active Raffles, which only an admin sees while there are none. */
export async function productTabs(
  viewer: Viewer,
  current: "products" | "raffles",
): Promise<PageTab[]> {
  const raffles = current === "raffles" || viewer.isAdmin || (await hasRaffles());
  return [
    { href: TARGET_PRODUCTS_PATH, label: "Products", current: current === "products" },
    ...(raffles
      ? [{ href: RAFFLES_PATH, label: "Active Raffles", current: current === "raffles" }]
      : []),
  ];
}
