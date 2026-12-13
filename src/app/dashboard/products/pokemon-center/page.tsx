import Link from "next/link";
import { PkcProducts } from "@/components/products/pkc-products";
import { RetailerTabs } from "@/components/products/retailer-tabs";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { PAGE_WIDTH, PANEL } from "@/components/ui/styles";
import {
  getCatalog,
  getMemberChoices,
  getPickTotals,
  getPickableProfiles,
  getSelectionCounts,
} from "@/db/queries/products";
import { requireMember } from "@/lib/auth/guard";
import { PKC_SITE } from "@/lib/products/pkc-input";

/**
 * Pokémon Center Products: the SKUs posted for a drop, and which a member wants to be run for
 * -- on every Pokémon Center profile they hold, or only some.
 *
 * Works like Target's Live Raffles: an admin posts each SKU, and a member switches it on, the
 * switch saving the moment it's flipped. No qty: each task buys what its Valor group is set
 * to. What's switched on here is what the Valor export builds from when the operator chooses
 * "SKU sign-ups" -- a task group per combination of SKUs signed up for (lib/valor/build.ts) --
 * so a change made before the export is a change that counts.
 *
 * Full admins sign up their own profiles here like anyone else, and also post, edit, retire
 * and delete SKUs, and see how many members and profiles each one would run on.
 */
export const dynamic = "force-dynamic";

export default async function PokemonCenterProductsPage() {
  const viewer = await requireMember();

  const [catalog, choices, profiles, counts, picks] = await Promise.all([
    getCatalog(PKC_SITE, { includeRetired: viewer.isAdmin }),
    getMemberChoices(viewer.discordUserId, PKC_SITE),
    getPickableProfiles(viewer.discordUserId, PKC_SITE),
    viewer.isAdmin ? getSelectionCounts(PKC_SITE) : Promise.resolve(null),
    viewer.isAdmin ? getPickTotals(PKC_SITE) : Promise.resolve(null),
  ]);
  const products = catalog.filter((p) => p.active);
  const retired = catalog.filter((p) => !p.active);
  const running = profiles.filter((p) => p.active).length;

  return (
    <>
      <SiteHeader signedIn />

      <main className={`mx-auto ${PAGE_WIDTH} px-5 py-10 sm:py-14`}>
        <RetailerTabs current="pokemon-center" />

        <h1 className="mt-5 text-2xl font-bold tracking-tight text-white">
          Pokémon Center Products
        </h1>
        <p className="mt-3 max-w-2xl text-[var(--color-muted)]">
          {products.length === 0
            ? "No SKUs are posted for a drop right now. Until some are, your Pokémon Center profiles run as they always have."
            : "Switch on the SKUs you want us to run for you. While SKUs are posted here, only what you switch on is run."}
        </p>

        {running === 0 ? (
          <p className="mt-4 max-w-2xl rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-4 py-3 text-sm text-[var(--color-fg)]">
            You don&rsquo;t have an active Pokémon Center profile, so nothing here can run yet.{" "}
            <Link href="/dashboard/profiles" className="underline underline-offset-2">
              Add one on your profiles page
            </Link>
            .
          </p>
        ) : (
          products.length > 0 && (
            <p className={`${PANEL} mt-4 max-w-2xl px-4 py-3 text-sm text-[var(--color-muted)]`}>
              {running === 1 ? (
                "A SKU you switch on runs on your Pokémon Center profile, and on any you add later."
              ) : (
                <>
                  A SKU you switch on runs on{" "}
                  <strong className="text-[var(--color-fg)]">
                    all {running} of your Pokémon Center profiles
                  </strong>
                  , including any you add later. To run it on only some of them, choose &ldquo;Only
                  some&rdquo; under it.
                </>
              )}
            </p>
          )
        )}

        <PkcProducts
          products={products}
          retired={retired}
          profiles={profiles}
          initialChoices={Object.fromEntries(
            Object.entries(choices).map(([id, c]) => [
              id,
              { all: c.all, profileIds: c.profileIds },
            ]),
          )}
          admin={viewer.isAdmin}
          counts={counts}
          picks={picks}
        />
      </main>

      <SiteFooter />
    </>
  );
}
