import Link from "next/link";
import { MemberHeader } from "@/components/member-header";
import type { ProductSite } from "@/components/products/product-panel";
import { productTabs } from "@/components/products/product-tabs";
import { ProductsView } from "@/components/products/products-view";
import { SiteFooter } from "@/components/site-shell";
import { MEMBER_PAGE } from "@/components/ui/styles";
import {
  getCatalog,
  getMemberChoices,
  getPickTotals,
  getPickableProfiles,
  getProductLines,
  getSelectionCounts,
  getSetDetails,
  getSetOrder,
} from "@/db/queries/products";
import { vaultScopeFor } from "@/lib/auth/admin-scope";
import type { Viewer } from "@/lib/auth/guard";
import { SKU_LISTS, mayPostSkus, type SkuSite } from "@/lib/products/sku-lists";
import { resolveSiteLogo } from "@/lib/site-logo";
import { siteStyle } from "@/lib/sites";
import { profilesHref } from "@/lib/vault/profile-tabs";

const RETAILERS: ProductSite[] = ["target", ...(Object.keys(SKU_LISTS) as SkuSite[])];

/**
 * A retailer's products, and which of them a member wants to be run for. What's switched on here
 * is what the operator's exports put on their checkout tasks.
 *
 * Whoever posts the products -- full admins, and the retailer's runners where they keep the list
 * themselves (mayPostSkus) -- also sees how many members each runs for: a runner, their own.
 *
 * The page that renders this has called `requireMember()` and hands over who it let in.
 */
export async function ProductsPage({ site, viewer }: { site: ProductSite; viewer: Viewer }) {
  const list = site === "target" ? null : SKU_LISTS[site];
  const canPost = list ? mayPostSkus(viewer, list) : viewer.isAdmin;

  const [tabs, catalog, choices, profiles, counts, picks, setOrder, setDetails, lines] =
    await Promise.all([
      productTabs(viewer, "products"),
      getCatalog(site, { includeRetired: canPost }),
      getMemberChoices(viewer.discordUserId, site),
      getPickableProfiles(viewer.discordUserId, site),
      canPost
        ? getSelectionCounts(site, viewer.isAdmin ? undefined : vaultScopeFor(viewer).scope)
        : null,
      canPost && list ? getPickTotals(site) : null,
      // Only Target's sets are arranged, and put in product lines.
      list ? [] : getSetOrder(site),
      list ? {} : getSetDetails(site),
      list ? [] : getProductLines(site),
    ]);
  const { label } = siteStyle(site);

  return (
    <>
      <MemberHeader viewer={viewer} />
      <main className={MEMBER_PAGE}>
        <ProductsView
          site={site}
          tabs={tabs}
          retailers={RETAILERS.map((key) => ({ site: key, logo: resolveSiteLogo(key) }))}
          products={catalog.filter((p) => p.active)}
          retired={catalog.filter((p) => !p.active)}
          profiles={profiles}
          initialChoices={choices}
          canPost={canPost}
          counts={counts}
          ownCounts={!viewer.isAdmin}
          picks={picks}
          setOrder={setOrder}
          setDetails={setDetails}
          lines={lines}
          notice={
            !profiles.some((p) => p.active) && (
              <p className="mt-5 text-sm text-[var(--color-warn)]">
                Nothing here will run for you until you{" "}
                <Link href={profilesHref({ site })} className="underline underline-offset-2">
                  {profiles.length > 0 ? `turn on a ${label} profile` : `add a ${label} profile`}
                </Link>
                .
              </p>
            )
          }
        />
      </main>
      <SiteFooter />
    </>
  );
}
