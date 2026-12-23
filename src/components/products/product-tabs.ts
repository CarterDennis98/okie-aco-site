import type { PageTab } from "@/components/ui/page-tabs";
import { hasRaffles } from "@/db/queries/raffles";
import type { Viewer } from "@/lib/auth/guard";
import { RAFFLES_PATH, TARGET_PRODUCTS_PATH } from "@/lib/products/paths";

/** Products and Raffles, with Raffles left out while there's nothing on it for this viewer. */
export async function productTabs(
  viewer: Viewer,
  current: "products" | "raffles",
): Promise<PageTab[]> {
  const raffles =
    current === "raffles" || viewer.isAdmin || (await hasRaffles(viewer.discordUserId));
  return [
    { href: TARGET_PRODUCTS_PATH, label: "Products", current: current === "products" },
    ...(raffles ? [{ href: RAFFLES_PATH, label: "Raffles", current: current === "raffles" }] : []),
  ];
}
