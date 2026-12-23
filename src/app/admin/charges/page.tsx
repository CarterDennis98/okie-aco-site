import { ChargesView } from "@/components/billing/charges-view";
import { CreditView } from "@/components/billing/credit-view";
import { MemberHeader } from "@/components/member-header";
import { SiteFooter } from "@/components/site-shell";
import type { PageTab } from "@/components/ui/page-tabs";
import { MEMBER_PAGE } from "@/components/ui/styles";
import { getAcoCreditHolders, getCreditMemberOptions } from "@/db/queries/aco-credit";
import { getAdHocSites } from "@/db/queries/ad-hoc";
import {
  getAdminCharges,
  getChargePayees,
  getDropLabels,
  getPendingConfirmationCount,
  PAGE_SIZE,
  type ChargeFilter,
} from "@/db/queries/admin-charges";
import { getAdminFees } from "@/db/queries/fees";
import { ALL_SITES, operatorId } from "@/lib/auth/admin-scope";
import { chargeScopeOf, requireAnyAdmin } from "@/lib/auth/guard";
import { payeeForSite, payeeLabel } from "@/lib/billing/payees";

/**
 * Charges, opening on the payments waiting to be confirmed.
 *
 * `requireAnyAdmin()` is called here, in the page, not in a layout: a layout doesn't
 * re-render on client navigation and doesn't wrap Server Actions. It 404s rather than
 * 403s, so a non-admin can't tell this route exists.
 *
 * SCOPED BY WHO IS OWED. A runner sees only the charges owed to them -- Chess, his
 * Crunchyroll fees -- with no way to widen it: the payee comes from the guard, never the
 * URL. A full admin sees everyone's, and can narrow to one payee, which is how the operator
 * checks what Chess is owed after a drop.
 */
export const dynamic = "force-dynamic";

export const metadata = { robots: { index: false, follow: false } };

const PATH = "/admin/charges";

const TABS: { filter: ChargeFilter; tab: string; label: string }[] = [
  { filter: "claimed", tab: "", label: "To confirm" },
  { filter: "unpaid", tab: "unpaid", label: "Unpaid" },
  { filter: "paid", tab: "paid", label: "Paid" },
];

/** The most rows one address can ask for. */
const MOST = 5000;

type Asked = Record<"tab" | "q" | "drop" | "payee" | "show", string | undefined>;

export default async function AdminChargesPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Asked>>;
}) {
  const viewer = await requireAnyAdmin();
  const params = await searchParams;

  // ACO credit is the operator's to give -- it comes off the operator's own fees -- so the
  // tab is theirs alone, not every full admin's. See credit-actions.ts.
  const isOperator = viewer.isAdmin && viewer.discordUserId === operatorId();
  const credit = isOperator && params.tab === "credit";
  const { filter } = TABS.find((t) => t.tab === params.tab) ?? TABS[0];

  // A runner's scope is fixed by the guard. A full admin's `?payee=` is honoured only when
  // somebody is actually owed under it; an unknown value falls back to everyone.
  const scoped = chargeScopeOf(viewer);
  const payeeIds = scoped ? [] : await getChargePayees();
  const picked = payeeIds.find((id) => id === params.payee);
  const payee = scoped ?? picked;
  const drops = await getDropLabels(payee);
  const drop = drops.find((label) => label === params.drop);
  const search = params.q?.trim() || undefined;

  /** The filters follow from tab to tab. A runner's payee is never in the address. */
  const href = (next: { tab: string; show?: number }) => {
    const query = new URLSearchParams();
    const values = { tab: next.tab, q: search, drop, payee: picked, show: next.show };
    for (const [key, value] of Object.entries(values)) if (value) query.set(key, String(value));
    return query.size > 0 ? `${PATH}?${query}` : PATH;
  };
  const waiting = await getPendingConfirmationCount(scoped);
  const tabs: PageTab[] = TABS.map((t) => ({
    href: href({ tab: t.tab }),
    label: t.label,
    current: !credit && t.filter === filter,
    waiting: t.filter === "claimed" ? waiting : undefined,
  }));
  if (isOperator)
    tabs.push({ href: href({ tab: "credit" }), label: "ACO credit", current: credit });

  if (credit) {
    const [holders, members] = await Promise.all([getAcoCreditHolders(), getCreditMemberOptions()]);
    return (
      <>
        <MemberHeader viewer={viewer} />
        <main className={MEMBER_PAGE}>
          <CreditView tabs={tabs} holders={holders} members={members} />
        </main>
        <SiteFooter />
      </>
    );
  }

  const show = Math.min(MOST, Math.max(PAGE_SIZE, Number.parseInt(params.show ?? "", 10) || 0));
  const [charges, fees, feeSites] = await Promise.all([
    getAdminCharges({ filter, search, drop, show, payeeId: payee }),
    // Generation and Marketplace fees under the same filters, but for the drop: they have none.
    drop ? [] : getAdminFees({ payeeId: payee, filter, search }),
    // Where they can bill by hand: retailers they run, with profiles assigned to them.
    getAdHocSites(
      viewer.discordUserId,
      viewer.adminSites === ALL_SITES ? undefined : viewer.adminSites,
    ),
  ]);

  return (
    <>
      <MemberHeader viewer={viewer} />
      <main className={MEMBER_PAGE}>
        <ChargesView
          // Another tab's list starts with nothing open.
          key={filter}
          tabs={tabs}
          filter={filter}
          charges={charges}
          more={
            charges.total > charges.rows.length && show < MOST
              ? href({
                  tab: TABS.find((t) => t.filter === filter)!.tab,
                  show: show + PAGE_SIZE,
                })
              : null
          }
          fees={fees}
          payees={payeeIds.map((id) => ({
            id,
            name: payeeLabel(id, viewer.discordUserId),
            you: id === viewer.discordUserId,
          }))}
          payee={payee ?? null}
          drops={drops}
          filtered={Boolean(search || drop || picked)}
          feeSites={feeSites.map((site) => ({
            ...site,
            owedTo: payeeLabel(
              payeeForSite(site.siteKey)?.id ?? operatorId() ?? "",
              viewer.discordUserId,
            ),
          }))}
        />
      </main>
      <SiteFooter />
    </>
  );
}
