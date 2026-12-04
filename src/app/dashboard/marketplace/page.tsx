import Link from "next/link";
import { AllClaims } from "@/components/marketplace/all-claims";
import { ClaimStatusBadge, FeeBadge } from "@/components/marketplace/claim-status";
import { FetchOrders } from "@/components/marketplace/fetch-orders";
import { LISTING_GRID, ListingCard } from "@/components/marketplace/listing-card";
import { ListingForm } from "@/components/marketplace/listing-form";
import { SellerBatches } from "@/components/marketplace/seller-batches";
import { SELLER_FEE_FILTERS, SellerFees } from "@/components/marketplace/seller-fees";
import { SellerMailboxes } from "@/components/marketplace/tracking-tools";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { StaffPaymentForm } from "@/components/staff/staff-payment-form";
import {
  BUTTON_OUTLINE_SM,
  COUNT_NEUTRAL,
  COUNT_WARN,
  FIELD,
  FILTER,
  FILTER_GROUP,
  FILTER_OFF,
  FILTER_ON,
  PAGE_TITLE,
  PANEL,
  SECTION_BAR,
  SECTION_TITLE,
} from "@/components/ui/styles";
import { getSellerFees, type FeeFilter } from "@/db/queries/fees";
import {
  getAllClaims,
  getArchive,
  getBuyerClaims,
  getBuyerShipments,
  getCheckoutChoices,
  getMarket,
  getMarketSellers,
  getOverdueClaimCount,
  getProductChoices,
  getSellerBatches,
  getSellerMailboxes,
  getSellerTodoCount,
  mailboxStatus,
  type ClaimRow,
  type ListingGroup,
} from "@/db/queries/marketplace";
import { getStaffPayment, getStaffPayments } from "@/db/queries/staff";
import { operatorId } from "@/lib/auth/admin-scope";
import { requireMember } from "@/lib/auth/guard";
import { relativeTime } from "@/lib/format";
import { SAME_RAFFLE_MS, sameRaffle } from "@/lib/marketplace/address-limit";
import { MARKET_SITES, isMarketSite, marketSiteLabel, productTitle } from "@/lib/marketplace/listing-input";
import { CLAIM_STATES, type ClaimState } from "@/lib/marketplace/oversight";
import { MAX_SELLER_MAILBOXES } from "@/lib/marketplace/tracking";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";
import { hasConfirmedPaymentInfo, paymentLine, STAFF_PAYMENT_MISSING } from "@/lib/staff/payment";
import { EMAIL_PROVIDERS, isKnownImapHost } from "@/lib/vault/email-providers";

// Members' claims and checkout choices. Never cached.
export const dynamic = "force-dynamic";

const TABS = ["market", "claims", "selling", "archive", "all"] as const;
type Tab = (typeof TABS)[number];

/** Premium Bandai: lottery wins, listed mostly by peacemaker, and shown apart from the raffle wins. */
const BANDAI = "premium-bandai";

/**
 * The Marketplace: raffle wins, Pokémon Center invites and Premium Bandai lottery wins the Okie
 * team and its sellers pass on.
 *
 *   For sale   -- every member: open wins, searchable by product and seller, filterable by site;
 *                 Premium Bandai's in a section of their own under "Every site"
 *   My claims  -- the wins they claimed, and where each order is
 *   Selling    -- the Team or Marketplace Seller role: post wins (by hand, or found in their
 *                 inboxes by Fetch orders), manage their own, and see the fees buyers owe them
 *   Archive    -- wins that closed unclaimed, or were taken down
 *   All claims -- the operator (Logic) alone: every claim, and how quickly each seller confirms
 *                 fees and orders
 */
export default async function MarketplacePage({ searchParams }: PageProps<"/dashboard/marketplace">) {
  const viewer = await requireMember();
  const params = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
  const requested = one(params.tab) as Tab;
  // Everyone's claims: the operator's alone, like the rest of the operator's own pages.
  const isOperator = viewer.isAdmin && viewer.discordUserId === operatorId();
  const allowed = (t: Tab) => (t !== "selling" || viewer.isSeller) && (t !== "all" || isOperator);
  const tab: Tab = TABS.includes(requested) && allowed(requested) ? requested : "market";
  const state: ClaimState = CLAIM_STATES.find((s) => s.key === one(params.state))?.key ?? "all";
  const site = isMarketSite(one(params.site)) ? one(params.site) : "";
  const q = one(params.q).slice(0, 80);
  const seller = /^\d{5,25}$/.test(one(params.seller)) ? one(params.seller) : "";
  // The Selling tab's fee list: what's still owed, unless the seller picked another filter.
  const feeFilter: FeeFilter = SELLER_FEE_FILTERS.find((f) => f.key === one(params.fees))?.key ?? "unpaid";
  const now = new Date();

  const filter = { siteKey: site || undefined, q: q || undefined, sellerId: seller || undefined };
  const [market, claims, sellers, todo, allClaims, overdue] = await Promise.all([
    tab === "market" ? getMarket(filter, now) : tab === "archive" ? getArchive(filter, now) : Promise.resolve([]),
    getBuyerClaims(viewer.discordUserId),
    getMarketSellers(now),
    viewer.isSeller ? getSellerTodoCount(viewer.discordUserId) : Promise.resolve(0),
    tab === "all" ? getAllClaims() : Promise.resolve([]),
    isOperator ? getOverdueClaimCount(now) : Promise.resolve(0),
  ]);
  const [choices, payments, shipments] = await Promise.all([
    tab === "market" ? getCheckoutChoices(viewer.discordUserId) : Promise.resolve([]),
    getStaffPayments(market.map((g) => g.sellerId)),
    // Where their wins of raffles still open ship: a claim's per-address warning counts them.
    tab === "market"
      ? getBuyerShipments(viewer.discordUserId, new Date(now.getTime() - SAME_RAFFLE_MS))
      : Promise.resolve([]),
  ]);
  const [batches, products, myPayment, myMailboxes, myFees] = await Promise.all([
    tab === "selling" ? getSellerBatches(viewer.discordUserId, now) : Promise.resolve([]),
    tab === "selling" ? getProductChoices(now) : Promise.resolve([]),
    tab === "selling" ? getStaffPayment(viewer.discordUserId) : Promise.resolve(null),
    tab === "selling" ? getSellerMailboxes(viewer.discordUserId) : Promise.resolve([]),
    tab === "selling" ? getSellerFees(viewer.discordUserId, feeFilter) : Promise.resolve(null),
  ]);
  const openClaims = claims.filter((c) => c.status !== "DELIVERED" && c.status !== "CANCELLED").length;
  const listingBlocked = hasConfirmedPaymentInfo(myPayment) ? null : STAFF_PAYMENT_MISSING;
  const lastRead = mailboxStatus(myMailboxes)?.lastCheckedAt ?? null;
  // Under "Every site", Premium Bandai's lottery wins get a section of their own below the rest.
  const bandai = site ? [] : market.filter((g) => g.siteKey === BANDAI);
  const rest = bandai.length ? market.filter((g) => g.siteKey !== BANDAI) : market;
  const card = (group: ListingGroup) => {
    const pay = payments.get(group.sellerId);
    return (
      <ListingCard
        key={group.key}
        group={group}
        now={now}
        viewerId={viewer.discordUserId}
        choices={choices}
        sellerPayment={pay && pay.handles.length ? paymentLine(pay) : null}
        earlier={shipments.filter((s) => sameRaffle(s, group)).map(({ key, line }) => ({ key, line }))}
        archived={tab === "archive"}
      />
    );
  };

  const href = (next: Partial<{ tab: Tab; site: string; q: string; seller: string; fees: FeeFilter; state: ClaimState }>) => {
    const merged = { tab, site, q, seller, fees: feeFilter, state, ...next };
    const query = new URLSearchParams();
    if (merged.tab !== "market") query.set("tab", merged.tab);
    if (merged.site) query.set("site", merged.site);
    if (merged.q) query.set("q", merged.q);
    if (merged.seller) query.set("seller", merged.seller);
    // Only the Selling tab has a fee list, and Owed is its default.
    if (merged.tab === "selling" && merged.fees !== "unpaid") query.set("fees", merged.fees);
    // And only All claims has the claim filter, All by default.
    if (merged.tab === "all" && merged.state !== "all") query.set("state", merged.state);
    const text = query.toString();
    return `/dashboard/marketplace${text ? `?${text}` : ""}`;
  };

  return (
    <>
      <SiteHeader signedIn />

      <main className="mx-auto max-w-4xl px-5 py-10 sm:py-14">
        <Link
          href="/dashboard"
          className="text-sm text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)]"
        >
          ← Dashboard
        </Link>

        <h1 className={`${PAGE_TITLE} mt-5`}>Marketplace</h1>
        <p className="mt-3 max-w-2xl text-[var(--color-muted)]">
          Raffle wins, Pokémon Center invites and Premium Bandai lottery wins from the Okie team and
          approved sellers. Claim one, pick the profile to check out with, and pay the seller their
          fee — they order it for you, and you follow the order here.
        </p>

        <nav aria-label="Marketplace" className={`${FILTER_GROUP} mt-6`}>
          <Link href={href({ tab: "market" })} aria-current={tab === "market" ? "page" : undefined} className={`${FILTER} ${tab === "market" ? FILTER_ON : FILTER_OFF}`}>
            For sale
          </Link>
          <Link href={href({ tab: "claims" })} aria-current={tab === "claims" ? "page" : undefined} className={`${FILTER} ${tab === "claims" ? FILTER_ON : FILTER_OFF}`}>
            My claims
            {openClaims > 0 && <span className={COUNT_NEUTRAL}>{openClaims}</span>}
          </Link>
          {viewer.isSeller && (
            <Link href={href({ tab: "selling" })} aria-current={tab === "selling" ? "page" : undefined} className={`${FILTER} ${tab === "selling" ? FILTER_ON : FILTER_OFF}`}>
              Selling
              {todo > 0 && (
                <>
                  <span aria-hidden className={COUNT_WARN}>
                    {todo}
                  </span>
                  <span className="sr-only">, {todo} claims to order</span>
                </>
              )}
            </Link>
          )}
          <Link href={href({ tab: "archive" })} aria-current={tab === "archive" ? "page" : undefined} className={`${FILTER} ${tab === "archive" ? FILTER_ON : FILTER_OFF}`}>
            Archive
          </Link>
          {isOperator && (
            <Link href={href({ tab: "all" })} aria-current={tab === "all" ? "page" : undefined} className={`${FILTER} ${tab === "all" ? FILTER_ON : FILTER_OFF}`}>
              All claims
              {overdue > 0 && (
                <>
                  <span aria-hidden className={COUNT_WARN}>
                    {overdue}
                  </span>
                  <span className="sr-only">, {overdue} past their deadline unordered</span>
                </>
              )}
            </Link>
          )}
        </nav>

        {(tab === "market" || tab === "archive") && (
          <section className="mt-6">
            <form action="/dashboard/marketplace" className="flex flex-wrap items-end gap-2">
              {tab !== "market" && <input type="hidden" name="tab" value={tab} />}
              {site && <input type="hidden" name="site" value={site} />}
              <div className="min-w-0 flex-1">
                <label htmlFor="market-q" className="sr-only">
                  Search products or sellers
                </label>
                <input
                  id="market-q"
                  type="search"
                  name="q"
                  defaultValue={q}
                  placeholder="Search products, SKUs or sellers"
                  className={`${FIELD} w-full`}
                />
              </div>
              <div>
                <label htmlFor="market-seller" className="sr-only">
                  Seller
                </label>
                <select id="market-seller" name="seller" defaultValue={seller} className={FIELD}>
                  <option value="">Every seller</option>
                  {sellers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className={BUTTON_OUTLINE_SM}>
                Search
              </button>
            </form>

            <div className={`${FILTER_GROUP} mt-3`}>
              <Link href={href({ site: "" })} className={`${FILTER} ${!site ? FILTER_ON : FILTER_OFF}`}>
                Every site
              </Link>
              {MARKET_SITES.map((s) => (
                <Link key={s.key} href={href({ site: s.key })} className={`${FILTER} ${site === s.key ? FILTER_ON : FILTER_OFF}`}>
                  {s.label}
                </Link>
              ))}
            </div>

            {market.length === 0 ? (
              <p className={`${PANEL} mt-4 px-5 py-6 text-sm text-[var(--color-muted)]`}>
                {tab === "market"
                  ? q || site || seller
                    ? "Nothing for sale matches that."
                    : "Nothing for sale right now. New wins are posted in #marketplace."
                  : "Nothing in the archive."}
              </p>
            ) : (
              <>
                {rest.length > 0 && <ul className={`${LISTING_GRID} mt-4`}>{rest.map(card)}</ul>}
                {bandai.length > 0 && (
                  <section aria-labelledby="market-bandai" className={rest.length > 0 ? "mt-10" : "mt-6"}>
                    <h2 id="market-bandai" className={SECTION_TITLE}>
                      <span aria-hidden className={SECTION_BAR} />
                      Premium Bandai
                    </h2>
                    <p className="mt-1 max-w-2xl text-sm text-[var(--color-muted)]">
                      Lottery wins on Premium Bandai. Claim and pay the same way — the seller orders it for you
                      and moves the order along here by hand.
                    </p>
                    <ul className={`${LISTING_GRID} mt-3`}>{bandai.map(card)}</ul>
                  </section>
                )}
              </>
            )}
          </section>
        )}

        {tab === "claims" && (
          <section className="mt-6">
            <ClaimList claims={claims} />
          </section>
        )}

        {tab === "all" && isOperator && (
          <AllClaims claims={allClaims} state={state} seller={seller} now={now} hrefFor={(next) => href(next)} />
        )}

        {tab === "selling" && viewer.isSeller && (
          <>
            <section className="mt-6 space-y-3">
              <StaffPaymentForm initial={myPayment} />
              <SellerMailboxes
                mailboxes={myMailboxes.map((mailbox) => ({
                  id: mailbox.id,
                  email: mailbox.email,
                  providerLabel: EMAIL_PROVIDERS.find((p) => p.imapHost === mailbox.imapHost)?.label ?? null,
                  ownServer: isKnownImapHost(mailbox.imapHost) ? null : mailbox.imapHost,
                  lastError: mailbox.lastError,
                }))}
                providers={EMAIL_PROVIDERS.map((p) => ({ label: p.label, setupUrl: p.setupUrl }))}
                max={MAX_SELLER_MAILBOXES}
                checkedLabel={lastRead ? relativeTime(lastRead, now) : null}
                fetchOrders={<FetchOrders products={products} disabledReason={listingBlocked} />}
              />
            </section>
            {myFees && <SellerFees fees={myFees} filter={feeFilter} hrefFor={(key) => href({ fees: key })} />}
            <section className="mt-8">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 className={SECTION_TITLE}>
                  <span aria-hidden className={SECTION_BAR} />
                  Your listings
                </h2>
                <ListingForm products={products} disabledReason={listingBlocked} />
              </div>
              <SellerBatches batches={batches} products={products} nowIso={now.toISOString()} />
            </section>
          </>
        )}
      </main>

      <SiteFooter />
    </>
  );
}

/** The buyer's claims, a claim batch to a row. */
function ClaimList({ claims }: { claims: ClaimRow[] }) {
  if (claims.length === 0) {
    return (
      <p className={`${PANEL} px-5 py-6 text-sm text-[var(--color-muted)]`}>
        You haven&rsquo;t claimed anything yet.
      </p>
    );
  }
  const batches = new Map<string, ClaimRow[]>();
  for (const claim of claims) batches.set(claim.batchId, [...(batches.get(claim.batchId) ?? []), claim]);
  return (
    <ul className={`${PANEL} divide-y divide-[var(--color-edge)] overflow-hidden`}>
      {[...batches.entries()].map(([batchId, rows]) => {
        const first = rows[0];
        const live = rows.filter((r) => r.status !== "CANCELLED");
        const owing = live.filter((r) => !r.feePaidAt);
        const unpaid = owing.reduce((sum, r) => sum + r.feeCents, 0);
        // Marked paid by the buyer, waiting on the seller to say it arrived.
        const sent = owing.length > 0 && owing.every((r) => r.buyerPaidAt);
        // Due by the listing's deadline, while the seller still has an order to place.
        const payBy = unpaid > 0 && !sent && live.some((r) => r.status === "CLAIMED") ? first.listing.deadline : null;
        // The furthest-behind live claim speaks for the batch: "Waiting" until all are ordered.
        const order = ["CLAIMED", "ORDERED", "SHIPPED", "DELIVERED"] as const;
        const status = live.length
          ? order.find((s) => live.some((r) => r.status === s)) ?? "CANCELLED"
          : "CANCELLED";
        // Target's word, from its emails: whether it's a preorder, and when it's due.
        const preorder = live.some((r) => r.preorder);
        const due = live.find((r) => (r.status === "ORDERED" || r.status === "SHIPPED") && r.estimate)?.estimate;
        // What the seller checks out with: one for all, or a profile per win, Win 1's first
        // (rows come newest first; a batch's wins are made a millisecond apart, in order).
        const sources = [
          ...new Set(
            [...(live.length ? live : rows)]
              .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
              .map((r) => r.sourceLabel),
          ),
        ];
        const checkout = sources.length > 1 ? `${sources[0]} + ${sources.length - 1} more` : sources[0];
        return (
          <li key={batchId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1">
              <Link
                href={`/dashboard/marketplace/claims/${batchId}`}
                className="text-sm font-semibold text-white underline-offset-2 hover:underline"
              >
                {rows.length > 1 ? `${rows.length} wins of ` : ""}
                {first.listing.qty > 1 ? `${first.listing.qty} × ` : ""}
                {productTitle(first.listing)}
              </Link>
              <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                {marketSiteLabel(first.listing.siteKey)} · from {first.sellerName} · {checkout}
                {preorder ? " · preorder" : ""}
                {due ? ` · ${due}` : ""}
              </p>
            </div>
            {unpaid > 0 && !sent && (
              <span className="text-right text-xs tabular-nums text-[var(--color-warn)]">
                {money(unpaid)} owed
                {payBy && <span className="block text-[var(--color-muted)]">pay by {raffleTimeLabel(payBy)}</span>}
              </span>
            )}
            {live.length > 0 && <FeeBadge paid={unpaid === 0} sent={sent} />}
            <ClaimStatusBadge status={status} />
          </li>
        );
      })}
    </ul>
  );
}
