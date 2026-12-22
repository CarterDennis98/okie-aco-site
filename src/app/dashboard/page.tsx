import Link from "next/link";
import { Balance } from "@/components/dashboard/balance";
import { ChargeList } from "@/components/dashboard/charge-list";
import { CheckoutList } from "@/components/dashboard/checkout-list";
import { DropList } from "@/components/dashboard/drop-list";
import { NeedsFixing } from "@/components/dashboard/needs-fixing";
import { MemberHeader } from "@/components/member-header";
import { SiteFooter } from "@/components/site-shell";
import { BUTTON_PRIMARY, PAGE_TITLE, MEMBER_PAGE } from "@/components/ui/styles";
import { getMemberDropCheckouts } from "@/db/queries/drop-checkouts";
import { getMemberFees } from "@/db/queries/fees";
import { getMemberDashboard } from "@/db/queries/member";
import { getOrderTracking } from "@/db/queries/order-tracking";
import { getEmailsNeedingAppPassword, getMemberProfiles } from "@/db/queries/vault";
import { requireMember } from "@/lib/auth/guard";
import { balanceOf, chargeRows } from "@/lib/billing/balance";
import { memberFixes } from "@/lib/vault/fixes";

// Never a build-time artifact and never cached: this is one member's private data.
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  // The guard lives in the page, not the layout, and its return value is the ONLY
  // source of the id below. Nothing here reads an id from the URL.
  const viewer = await requireMember();
  const id = viewer.discordUserId;
  const [data, fees, profileGroups, needingAppPassword, drops, tracking] = await Promise.all([
    getMemberDashboard(id),
    // Generation and Marketplace fees: owed to a person, not billed by /pas.
    getMemberFees(id),
    getMemberProfiles(id),
    getEmailsNeedingAppPassword(id),
    // A full admin's own profiles are never billed, so their drops are listed instead.
    viewer.isAdmin ? getMemberDropCheckouts(id) : null,
    getOrderTracking(id),
  ]);

  const profiles = profileGroups.flatMap((group) => group.profiles);
  const charges = chargeRows(data.charges, fees);
  const balance = balanceOf(data.charges, fees);
  const fixes = memberFixes({ profiles, needingAppPassword, tracking });

  // A full admin only ever owes a seller or the Services team, so theirs shows when they do
  // rather than as a standing $0.
  const showBalance =
    balance.owedCents > 0 ||
    (!viewer.isAdmin && (charges.length > 0 || data.acoCredit.balanceCents > 0));
  const hasDrops = drops !== null && drops.drops.length > 0;
  const hasLeft = charges.length > 0 || hasDrops || fixes.length > 0;
  const isNew = profiles.length === 0 && data.recentCheckouts.length === 0;

  return (
    <>
      <MemberHeader viewer={viewer} />

      <main className={`${MEMBER_PAGE} space-y-10`}>
        {showBalance ? (
          <Balance balance={balance} credit={data.acoCredit} />
        ) : (
          !isNew && <h1 className="sr-only">Dashboard</h1>
        )}

        {isNew && (
          <section>
            {!showBalance && <h1 className={PAGE_TITLE}>You have no profiles yet</h1>}
            <Link
              href="/dashboard/profiles"
              className={`${BUTTON_PRIMARY} mt-5 inline-flex min-h-11 items-center`}
            >
              Add a profile
            </Link>
          </section>
        )}

        {(hasLeft || !isNew) && (
          <div
            className={
              hasLeft && !isNew
                ? "grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]"
                : undefined
            }
          >
            {hasLeft && (
              <div className="min-w-0 space-y-10">
                {charges.length > 0 && <ChargeList rows={charges} />}
                {hasDrops && <DropList data={drops} />}
                {fixes.length > 0 && <NeedsFixing fixes={fixes} />}
              </div>
            )}
            {!isNew && (
              <CheckoutList
                checkouts={data.recentCheckouts}
                hasOlder={data.hasOlderCheckouts}
                tracking={tracking}
              />
            )}
          </div>
        )}
      </main>

      <SiteFooter />
    </>
  );
}
