import Link from "next/link";
import { MemberHeader } from "@/components/member-header";
import { RetailerTabs } from "@/components/products/retailer-tabs";
import { SkuProducts } from "@/components/products/sku-products";
import { SiteFooter } from "@/components/site-shell";
import { PAGE_WIDTH, PANEL } from "@/components/ui/styles";
import {
  getCatalog,
  getMemberChoices,
  getPickTotals,
  getPickableProfiles,
  getSelectionCounts,
} from "@/db/queries/products";
import { vaultScopeFor } from "@/lib/auth/admin-scope";
import type { Viewer } from "@/lib/auth/guard";
import { SKU_LISTS, mayPostSkus, type SkuSite } from "@/lib/products/sku-lists";
import { siteStyle } from "@/lib/sites";
import { profilesHref } from "@/lib/vault/profile-tabs";

/**
 * A retailer's SKU page: what's posted for a drop, and which a member wants to be run for -- on
 * every profile they hold there, or only some. Pokémon Center's and Topps's.
 *
 * Works like Target's Live Raffles: each SKU is posted, and a member switches it on, the switch
 * saving the moment it's flipped. No qty: each bot buys what its own tasks are set to.
 *
 * Whoever posts here -- full admins, and the retailer's runners where they keep the list
 * themselves (mayPostSkus) -- signs up their own profiles like anyone else, and also posts,
 * edits, retires and deletes SKUs, and sees how many members and profiles each would run on. A
 * runner's counts are their own members', the ones they run.
 *
 * The page that renders this has called `requireMember()` and hands over who it let in.
 */
export async function SkuPage({ site, viewer }: { site: SkuSite; viewer: Viewer }) {
  const list = SKU_LISTS[site];
  const { label } = siteStyle(site);
  const canPost = mayPostSkus(viewer, list);

  const [catalog, choices, profiles, counts, picks] = await Promise.all([
    getCatalog(site, { includeRetired: canPost }),
    getMemberChoices(viewer.discordUserId, site),
    getPickableProfiles(viewer.discordUserId, site),
    canPost
      ? getSelectionCounts(site, viewer.isAdmin ? undefined : vaultScopeFor(viewer).scope)
      : Promise.resolve(null),
    canPost ? getPickTotals(site) : Promise.resolve(null),
  ]);
  const products = catalog.filter((p) => p.active);
  const retired = catalog.filter((p) => !p.active);
  const running = profiles.filter((p) => p.active).length;

  return (
    <>
      <MemberHeader viewer={viewer} />

      <main className={`mx-auto ${PAGE_WIDTH} px-5 py-10 sm:py-14`}>
        <RetailerTabs current={site} />

        <h1 className="mt-5 text-2xl font-bold tracking-tight text-white">{label} Products</h1>
        <p className="mt-3 max-w-2xl text-[var(--color-muted)]">
          {products.length === 0
            ? `No SKUs are posted for a drop right now. Until some are, your ${label} profiles run as they always have.`
            : "Switch on the SKUs you want us to run for you. While SKUs are posted here, only what you switch on is run."}
        </p>

        {running === 0 ? (
          <p className="mt-4 max-w-2xl rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-4 py-3 text-sm text-[var(--color-fg)]">
            You don&rsquo;t have an active {label} profile, so nothing here can run yet.{" "}
            <Link href={profilesHref({ site })} className="underline underline-offset-2">
              Add one on your profiles page
            </Link>
            .
          </p>
        ) : (
          products.length > 0 && (
            <p className={`${PANEL} mt-4 max-w-2xl px-4 py-3 text-sm text-[var(--color-muted)]`}>
              {running === 1 ? (
                `A SKU you switch on runs on your ${label} profile, and on any you add later.`
              ) : (
                <>
                  A SKU you switch on runs on{" "}
                  <strong className="text-[var(--color-fg)]">
                    all {running} of your {label} profiles
                  </strong>
                  , including any you add later. To run it on only some of them, choose &ldquo;Only
                  some&rdquo; under it.
                </>
              )}
            </p>
          )
        )}

        <SkuProducts
          site={site}
          products={products}
          retired={retired}
          profiles={profiles}
          initialChoices={Object.fromEntries(
            Object.entries(choices).map(([id, c]) => [
              id,
              { all: c.all, profileIds: c.profileIds },
            ]),
          )}
          canPost={canPost}
          counts={counts}
          ownCounts={!viewer.isAdmin}
          picks={picks}
        />
      </main>

      <SiteFooter />
    </>
  );
}
