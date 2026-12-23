import Link from "next/link";
import { MemberHeader } from "@/components/member-header";
import { DropStatsPanel } from "@/components/products/drop-stats";
import { ProductPicker } from "@/components/products/product-picker";
import { RetailerTabs } from "@/components/products/retailer-tabs";
import { LiveRaffles } from "@/components/raffles/live-raffles";
import { SiteFooter } from "@/components/site-shell";
import { MEMBER_PAGE, PANEL } from "@/components/ui/styles";
import {
  getCatalog,
  getDropStats,
  getMemberChoices,
  getPickableProfiles,
  getProductLines,
  getSelectionCounts,
  getSetDetails,
  getSetOrder,
} from "@/db/queries/products";
import {
  getMemberRaffleEntries,
  getMemberRaffleLogins,
  getRaffleCounts,
  getRaffles,
} from "@/db/queries/raffles";
import { requireMember } from "@/lib/auth/guard";
import { MAX_QTY, STANDARD_QTY } from "@/lib/products/qty";
import { toRaffleView } from "@/lib/raffles/entries";
import { profilesHref } from "@/lib/vault/profile-tabs";

/**
 * Target Products ("SKUs" in the dashboard's links): which Target products a member wants to
 * be run for.
 *
 * Replaces reacting ✅ to each SKU in the drops channel. What a member switches on here is
 * what the operator's export puts on their checkout tasks -- per profile, if they narrow it --
 * so a change made before the export is a change that counts.
 *
 * Full admins pick for their own profiles here like anyone else, and see the same page with
 * more on it: a summary (who is being run, on how many profiles, for what), the catalog
 * controls -- adding, arranging, editing and retiring products -- and how many members and
 * profiles each product would run on.
 *
 * Above the products, Live Raffles: Target's drawings, which members enter the same way they
 * switch a product on, and which full admins list there (see LiveRaffles). Only there are a
 * member's raffle-only profiles offered: the product list is their full profiles alone.
 *
 * Pokémon Center's SKUs have a page of their own beside it (./pokemon-center), one link away
 * in the row at the top.
 */
export const dynamic = "force-dynamic";

/** The only retailer with a product list today. */
const SITE = "target";

export default async function ProductsPage() {
  const viewer = await requireMember();
  // One instant for the whole page, so a raffle is open or closed everywhere on it at once.
  const now = new Date();

  const [
    catalog,
    choices,
    profiles,
    setOrder,
    setDetails,
    lines,
    counts,
    stats,
    raffles,
    entries,
    raffleCounts,
    raffleLogins,
  ] = await Promise.all([
    getCatalog(SITE, { includeRetired: viewer.isAdmin }),
    getMemberChoices(viewer.discordUserId, SITE),
    getPickableProfiles(viewer.discordUserId, SITE),
    getSetOrder(SITE),
    getSetDetails(SITE),
    getProductLines(SITE),
    viewer.isAdmin ? getSelectionCounts(SITE) : Promise.resolve(null),
    viewer.isAdmin ? getDropStats(SITE) : Promise.resolve(null),
    // Closed ones too: everyone sees those under "Past raffles", where an entry can still be
    // withdrawn and nothing can be added.
    getRaffles(SITE, { includeClosed: true, now }),
    getMemberRaffleEntries(viewer.discordUserId, SITE),
    viewer.isAdmin ? getRaffleCounts(SITE) : Promise.resolve(null),
    getMemberRaffleLogins(viewer.discordUserId, SITE),
  ]);
  const products = catalog.filter((p) => p.active);
  const retired = catalog.filter((p) => !p.active);
  const sets = [...new Set(catalog.map((p) => p.setName))].sort();
  const running = profiles.filter((p) => p.active).length;
  // What a raffle entry picks from: the full profiles, then the raffle-only ones by email.
  const raffleProfiles = [
    ...profiles,
    ...raffleLogins.map((login) => ({
      id: login.id,
      name: login.email,
      active: login.active,
      raffleOnly: true,
    })),
  ];
  const rafflesOnly = running === 0 && raffleLogins.some((login) => login.active);
  // Where Target posts a limit, the product shows it and runs at it when that's below the
  // standard (defaultQtyFor); picking past it is warned about there, beside the qty.
  const qtyNote =
    `Each checkout buys ${STANDARD_QTY}, or a product's limit where that's lower, unless you ` +
    `pick another qty under it, up to ${MAX_QTY}. More than a product's limit may cause ` +
    `problems at checkout.`;

  return (
    <>
      <MemberHeader viewer={viewer} />

      <main className={MEMBER_PAGE}>
        <RetailerTabs current="target" />

        <h1 className="mt-5 text-2xl font-bold tracking-tight text-white">Target Products</h1>
        <p className="mt-3 max-w-2xl text-[var(--color-muted)]">
          Switch on the products you want us to run for you. Only what you check is run, nothing
          more.
        </p>

        {running === 0 ? (
          <p className="mt-4 max-w-2xl rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-4 py-3 text-sm text-[var(--color-fg)]">
            {/* Raffle-only profiles are entered with a full one switched off -- a win is checked
                out with the saved details, on or off -- but with none at all, there's nothing
                to check one out with: only a member who removed their last can be here. */}
            {!rafflesOnly
              ? "You don’t have an active Target profile, so nothing here can run yet. "
              : profiles.length > 0
                ? "Your raffle-only profiles can be entered in raffles, but a product needs an active full Target profile, so nothing here can run yet. "
                : "Your raffle-only profiles can be entered in raffles, but without a full Target profile no product here can run, and a win on one couldn’t be checked out. "}
            <Link href={profilesHref({ site: "target" })} className="underline underline-offset-2">
              {rafflesOnly && profiles.length > 0
                ? "Switch one on, or add one, on your profiles page"
                : "Add one on your profiles page"}
            </Link>
            .
          </p>
        ) : running === 1 ? (
          <p className={`${PANEL} mt-4 max-w-2xl px-4 py-3 text-sm text-[var(--color-muted)]`}>
            A product you switch on runs on your Target profile, and on any you add later. {qtyNote}
          </p>
        ) : (
          <p className={`${PANEL} mt-4 max-w-2xl px-4 py-3 text-sm text-[var(--color-muted)]`}>
            A product you switch on runs on{" "}
            <strong className="text-[var(--color-fg)]">
              all {running} of your Target profiles
            </strong>
            , including any you add later. To run it on only some of them, choose &ldquo;Only
            some&rdquo; under it. {qtyNote} &ldquo;By profile&rdquo; sets it for each profile.
          </p>
        )}

        <LiveRaffles
          raffles={raffles.map((raffle) => toRaffleView(raffle, now))}
          profiles={raffleProfiles}
          initialEntries={entries}
          admin={viewer.isAdmin}
          counts={raffleCounts}
          products={products}
        />

        {stats && <DropStatsPanel stats={stats} />}

        <ProductPicker
          products={products}
          retired={retired}
          profiles={profiles}
          initialChoices={choices}
          admin={viewer.isAdmin}
          counts={counts}
          sets={sets}
          setOrder={setOrder}
          setDetails={setDetails}
          lines={lines}
        />
      </main>

      <SiteFooter />
    </>
  );
}
