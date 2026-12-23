import { MemberHeader } from "@/components/member-header";
import { PricesView } from "@/components/services/prices-view";
import { RequestsView } from "@/components/services/requests-view";
import { SiteFooter } from "@/components/site-shell";
import type { PageTab } from "@/components/ui/page-tabs";
import { MEMBER_PAGE } from "@/components/ui/styles";
import { getGenPricing, getGenQueue, getGenSpecials } from "@/db/queries/services";
import { getStaffPayment } from "@/db/queries/staff";
import { requireGenWorker } from "@/lib/auth/guard";
import { claimableKindsOf, genKindsOf } from "@/lib/auth/staff";

// Members' requests and the team's payment info. Never cached.
export const dynamic = "force-dynamic";

const PATH = "/dashboard/services";

/**
 * Where the team works members' account requests and, for the Services team, sets the prices and
 * specials members are quoted.
 *
 * Each person sees the kinds they work (auth/staff.ts genKindsOf): the Services team its HMEs,
 * Target accounts and Pokémon Center sign-ups; peacemaker the Premium Bandai requests, and
 * nothing else; a full admin both, though only peacemaker claims a Bandai one. A 404 for
 * everyone else.
 */
export default async function ServicesPage({ searchParams }: PageProps<"/dashboard/services">) {
  const viewer = await requireGenWorker();
  const { tab } = await searchParams;
  const setsPrices = viewer.isServices;
  const pricing = setsPrices && tab === "prices";
  const claimable = claimableKindsOf(viewer);
  const queue = await getGenQueue(viewer.discordUserId, genKindsOf(viewer));

  const tabs: PageTab[] = [
    {
      href: PATH,
      label: "Requests",
      current: !pricing,
      waiting: queue.open.filter((request) => claimable.includes(request.kind)).length,
    },
  ];
  if (setsPrices) tabs.push({ href: `${PATH}?tab=prices`, label: "Prices", current: pricing });

  return (
    <>
      <MemberHeader viewer={viewer} />
      <main className={MEMBER_PAGE}>
        {pricing ? (
          <PricesView
            tabs={tabs}
            prices={await getGenPricing()}
            specials={await getGenSpecials(false)}
          />
        ) : (
          <RequestsView
            tabs={tabs}
            queue={queue}
            claimable={claimable}
            payment={await getStaffPayment(viewer.discordUserId)}
            now={new Date()}
          />
        )}
      </main>
      <SiteFooter />
    </>
  );
}
