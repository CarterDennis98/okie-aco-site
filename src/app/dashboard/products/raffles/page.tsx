import { MemberHeader } from "@/components/member-header";
import { productTabs } from "@/components/products/product-tabs";
import { RafflesView } from "@/components/raffles/raffles-view";
import { SiteFooter } from "@/components/site-shell";
import { MEMBER_PAGE } from "@/components/ui/styles";
import { getCatalog, getPickableProfiles } from "@/db/queries/products";
import {
  getMemberRaffleEntries,
  getMemberRaffleLogins,
  getRaffleCounts,
  getRaffles,
} from "@/db/queries/raffles";
import { requireMember } from "@/lib/auth/guard";
import { toRaffleView } from "@/lib/raffles/entries";

export const dynamic = "force-dynamic";

/** The only retailer whose raffles are run. */
const SITE = "target";

/** Target's raffles, and which of a member's profiles are entered in each. */
export default async function RafflesPage() {
  const viewer = await requireMember();
  // One instant for the whole page, so a raffle is open or closed everywhere on it at once.
  const now = new Date();

  const [tabs, raffles, entries, profiles, logins, counts, products] = await Promise.all([
    productTabs(viewer, "raffles"),
    getRaffles(SITE, { includeClosed: true, now }),
    getMemberRaffleEntries(viewer.discordUserId, SITE),
    getPickableProfiles(viewer.discordUserId, SITE),
    getMemberRaffleLogins(viewer.discordUserId, SITE),
    viewer.isAdmin ? getRaffleCounts(SITE) : null,
    viewer.isAdmin ? getCatalog(SITE) : [],
  ]);

  return (
    <>
      <MemberHeader viewer={viewer} />
      <main className={MEMBER_PAGE}>
        <RafflesView
          tabs={tabs}
          raffles={raffles.map((raffle) => toRaffleView(raffle, now))}
          profiles={[
            ...profiles,
            ...logins.map(({ id, email, active }) => ({
              id,
              name: email,
              active,
              raffleOnly: true,
            })),
          ]}
          initialEntries={entries}
          admin={viewer.isAdmin}
          counts={counts}
          products={products}
        />
      </main>
      <SiteFooter />
    </>
  );
}
