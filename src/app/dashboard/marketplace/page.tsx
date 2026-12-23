import { AllClaims } from "@/components/marketplace/all-claims";
import { ClaimList } from "@/components/marketplace/claim-list";
import { MarketView } from "@/components/marketplace/market-view";
import { SellingView } from "@/components/marketplace/selling-view";
import { MemberHeader } from "@/components/member-header";
import { SiteFooter } from "@/components/site-shell";
import { PageTabs } from "@/components/ui/page-tabs";
import { MEMBER_PAGE } from "@/components/ui/styles";
import {
  getAllClaims,
  getBuyerClaims,
  getBuyerShipments,
  getCheckoutChoices,
  getMarket,
  getOpenClaims,
  getOverdueClaimCount,
  getProductChoices,
  getSellerBatches,
  getSellerMailboxes,
  getSellerTodoCount,
  mailboxStatus,
} from "@/db/queries/marketplace";
import { getStaffPayment } from "@/db/queries/staff";
import { operatorId } from "@/lib/auth/admin-scope";
import { requireMember } from "@/lib/auth/guard";
import { relativeTime } from "@/lib/format";
import { SAME_RAFFLE_MS, sameRaffle } from "@/lib/marketplace/address-limit";
import { isMarketSite, MARKET_SITES } from "@/lib/marketplace/listing-input";
import { CLAIM_STATES, type ClaimState } from "@/lib/marketplace/oversight";
import { MAX_SELLER_MAILBOXES } from "@/lib/marketplace/tracking";
import { resolveSiteLogo } from "@/lib/site-logo";
import { isKnownImapHost } from "@/lib/vault/email-providers";

// Members' claims and checkout choices. Never cached.
export const dynamic = "force-dynamic";

const PATH = "/dashboard/marketplace";
const TABS = ["market", "claims", "selling", "all"] as const;
type Tab = (typeof TABS)[number];

/**
 * The Marketplace: raffle wins, Pokémon Center invites and Premium Bandai lottery wins the Okie
 * team and its sellers pass on.
 *
 *   For sale   -- every member: open wins, narrowed by retailer and searched by product or seller
 *   My claims  -- the wins they claimed, and where each order is
 *   Selling    -- the Team or Marketplace Seller role: who to order for, fees to confirm, and
 *                 what they've listed (selling-view.tsx)
 *   All claims -- the operator (Logic) alone: every claim, and how quickly each seller confirms
 *                 fees and orders
 */
export default async function MarketplacePage({
  searchParams,
}: PageProps<"/dashboard/marketplace">) {
  const viewer = await requireMember();
  const params = await searchParams;
  const one = (value: string | string[] | undefined) =>
    (Array.isArray(value) ? value[0] : value) ?? "";
  const requested = one(params.tab) as Tab;
  // Everyone's claims: the operator's alone, like the rest of the operator's own pages.
  const isOperator = viewer.isAdmin && viewer.discordUserId === operatorId();
  const allowed = (t: Tab) => (t !== "selling" || viewer.isSeller) && (t !== "all" || isOperator);
  const tab: Tab = TABS.includes(requested) && allowed(requested) ? requested : "market";
  const now = new Date();
  const me = viewer.discordUserId;

  const [claims, toOrder, overdue] = await Promise.all([
    getBuyerClaims(me),
    viewer.isSeller ? getSellerTodoCount(me) : 0,
    isOperator ? getOverdueClaimCount(now) : 0,
  ]);
  // Purchases whose fee is still to pay: what My claims is waiting on.
  const toPay = new Set(
    claims
      .filter((c) => c.status !== "CANCELLED" && !c.feePaidAt && !c.buyerPaidAt)
      .map((c) => c.batchId),
  ).size;

  const link = (key: Tab, label: string, waiting?: number) => ({
    href: key === "market" ? PATH : `${PATH}?tab=${key}`,
    label,
    current: key === tab,
    waiting,
  });
  const tabs = [
    link("market", "For sale"),
    link("claims", "My claims", toPay),
    ...(viewer.isSeller ? [link("selling", "Selling", toOrder)] : []),
    ...(isOperator ? [link("all", "All claims", overdue)] : []),
  ];
  const logos = Object.fromEntries(MARKET_SITES.map(({ key }) => [key, resolveSiteLogo(key)]));

  return (
    <>
      <MemberHeader viewer={viewer} />

      <main className={MEMBER_PAGE}>
        {/* Selling brings its own, with its buttons. */}
        {tab !== "selling" && <PageTabs title="Marketplace" tabs={tabs} />}
        {tab === "market" && <ForSale />}
        {tab === "claims" && <ClaimList claims={claims} />}
        {tab === "selling" && <Selling />}
        {tab === "all" && <All />}
      </main>

      <SiteFooter />
    </>
  );

  async function ForSale() {
    const [groups, choices, shipments] = await Promise.all([
      getMarket(now),
      getCheckoutChoices(me),
      // Where their wins of raffles still open ship: a claim's per-address warning counts them.
      getBuyerShipments(me, new Date(now.getTime() - SAME_RAFFLE_MS)),
    ]);
    const site = one(params.site);
    return (
      <MarketView
        groups={groups}
        site={isMarketSite(site) ? site : ""}
        logos={logos}
        viewerId={me}
        choices={choices}
        earlier={Object.fromEntries(
          groups.map((group) => [
            group.key,
            shipments
              .filter((shipment) => sameRaffle(shipment, group))
              .map(({ key, line }) => ({ key, line })),
          ]),
        )}
        now={now}
      />
    );
  }

  async function Selling() {
    const [open, batches, products, payment, mailboxes] = await Promise.all([
      getOpenClaims(me, now),
      getSellerBatches(me, now),
      getProductChoices(now),
      getStaffPayment(me),
      getSellerMailboxes(me),
    ]);
    const lastRead = mailboxStatus(mailboxes)?.lastCheckedAt;
    return (
      <SellingView
        tabs={tabs}
        claims={open}
        batches={batches}
        products={products}
        logos={logos}
        payment={payment}
        mailboxes={mailboxes.map(({ id, email, imapHost, lastError }) => ({
          id,
          email,
          ownServer: isKnownImapHost(imapHost) ? null : imapHost,
          lastError,
        }))}
        maxMailboxes={MAX_SELLER_MAILBOXES}
        lastRead={lastRead ? `Last read ${relativeTime(lastRead, now)}` : null}
        openInboxes={one(params.inboxes) !== ""}
        now={now}
      />
    );
  }

  async function All() {
    const state = CLAIM_STATES.find((s) => s.key === one(params.state))?.key ?? "all";
    const seller = /^\d{5,25}$/.test(one(params.seller)) ? one(params.seller) : "";
    return (
      <AllClaims
        claims={await getAllClaims()}
        state={state}
        seller={seller}
        now={now}
        hrefFor={(next: { state?: ClaimState; seller?: string }) => {
          const merged = { state, seller, ...next };
          const query = new URLSearchParams({ tab: "all" });
          if (merged.state !== "all") query.set("state", merged.state);
          if (merged.seller) query.set("seller", merged.seller);
          return `${PATH}?${query}`;
        }}
      />
    );
  }
}
