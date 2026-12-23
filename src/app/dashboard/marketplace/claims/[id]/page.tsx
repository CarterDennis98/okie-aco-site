import Link from "next/link";
import { notFound } from "next/navigation";
import { DiscordContact } from "@/components/discord-contact";
import { ClaimFee } from "@/components/marketplace/claim-fee";
import {
  ChangeCheckout,
  RefreshTracking,
  RevealCard,
  UpdateOrder,
} from "@/components/marketplace/claim-tools";
import { ClaimsExport } from "@/components/marketplace/claims-export";
import { MemberHeader } from "@/components/member-header";
import { ProductImage } from "@/components/products/product-image";
import { SiteLogo } from "@/components/site-logo";
import { SiteFooter } from "@/components/site-shell";
import { Chevron } from "@/components/ui/chevron";
import { PanelFacts } from "@/components/ui/facts";
import { MEMBER_PAGE, PAGE_TITLE, SECTION_TITLE } from "@/components/ui/styles";
import {
  getCheckoutChoices,
  getClaimBatchFor,
  getSellerMailboxes,
  mailboxStatus,
  type ClaimBatch,
  type ClaimCheckout,
  type ClaimRow,
} from "@/db/queries/marketplace";
import { getStaffPayment } from "@/db/queries/staff";
import { operatorId } from "@/lib/auth/admin-scope";
import { requireMember } from "@/lib/auth/guard";
import { listNames, relativeTime } from "@/lib/format";
import { WINS_PER_ADDRESS } from "@/lib/marketplace/address-limit";
import { trackingLink } from "@/lib/marketplace/carriers";
import {
  arrival,
  claimSummary,
  ORDER_WORDS,
  sourceName,
  winsLine,
} from "@/lib/marketplace/claim-lines";
import { isDue } from "@/lib/marketplace/deadline";
import { marketSiteLabel, productTitle, tracksOrderEmails } from "@/lib/marketplace/listing-input";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";
import { resolveSiteLogo } from "@/lib/site-logo";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const WHEN: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Chicago",
};
const when = (date: Date) => new Intl.DateTimeFormat("en-US", WHEN).format(date);

const EVENT_WORDS: Record<string, string> = {
  claimed: "Claimed",
  buyer_paid: "Fee sent",
  fee_paid: "Fee received",
  ordered: "Ordered",
  preordered: "Preordered",
  delayed: "Delivery may be late",
  release_moved: "New release date",
  payment_soon: "Preorder charge coming",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  card_changed: "Checkout details changed",
  // The buyer saved an edit to the profile, address or card it was copied from (claim-refresh.ts).
  source_edited: "Checkout details edited",
  address_warning: `Past ${WINS_PER_ADDRESS} per address`,
  status: "Update",
  note: "Note",
  order_cancelled: "Cancelled at the retailer",
  card_erased: "Card erased",
};

const SOURCE_WORDS: Record<string, string> = {
  buyer: "by the buyer",
  seller: "by the seller",
  email: "from the order emails",
};

const LINK = "underline decoration-[var(--color-edge-strong)] underline-offset-2 hover:text-white";

/**
 * Wins claimed together, and every order they became.
 *
 * Its two sides see it: the buyer, following their order; and the seller, who sees the buyer's
 * checkout details, reveals or exports the card, and records the order's progress. A full admin
 * can read the seller's side, for support -- without its controls, and without the card, which is
 * the seller's alone. Anyone else gets the same 404 as a claim that doesn't exist.
 */
export default async function ClaimPage({
  params,
}: PageProps<"/dashboard/marketplace/claims/[id]">) {
  const viewer = await requireMember();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const batch = await getClaimBatchFor(id, viewer);
  if (!batch) notFound();

  const isBuyer = batch.viewerIs === "buyer";
  const isSeller = batch.viewerIs === "seller";
  const back = isBuyer
    ? { label: "My claims", href: "/dashboard/marketplace?tab=claims" }
    : isSeller
      ? { label: "Selling", href: "/dashboard/marketplace?tab=selling" }
      : viewer.discordUserId === operatorId()
        ? { label: "All claims", href: "/dashboard/marketplace?tab=all" }
        : { label: "Marketplace", href: "/dashboard/marketplace" };
  const now = new Date();
  const { listing } = batch.claims[0];
  const { fee, feeCents, wins } = claimSummary(batch.claims);
  // Not ordered yet; and of those, the ones whose card the seller still holds. A card erased
  // after 14 days unordered can be picked again.
  const pending = batch.claims.filter((c) => c.status === "CLAIMED");
  const waiting = pending.filter((c) => c.cardHeld);
  const moving =
    pending.length > 0 ||
    batch.claims.some((c) => c.status === "ORDERED" || c.status === "SHIPPED");
  // "Win 2": the claims' order is the order the buyer picked them in.
  const several = batch.claims.length > 1;
  const winOf = new Map(batch.claims.map((c, index) => [c.id, index + 1]));

  const [sellerPayment, choices, mailbox] = await Promise.all([
    isBuyer ? getStaffPayment(batch.sellerId) : Promise.resolve(null),
    isBuyer && pending.length > 0 ? getCheckoutChoices(viewer.discordUserId) : Promise.resolve([]),
    // Only some retailers' order emails are read: not Premium Bandai's.
    moving && tracksOrderEmails(listing.siteKey)
      ? getSellerMailboxes(batch.sellerId).then(mailboxStatus)
      : Promise.resolve(null),
  ]);

  return (
    <>
      <MemberHeader viewer={viewer} />

      <main className={MEMBER_PAGE}>
        <Link
          href={back.href}
          className="-my-3 inline-block py-3 text-sm text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)]"
        >
          ← {back.label}
        </Link>

        <div className="mt-5 flex flex-col gap-x-12 gap-y-8 lg:flex-row lg:items-start lg:justify-between">
          <header className="flex min-w-0 items-start gap-4 sm:gap-6">
            <ProductImage src={listing.imageUrl} size="size-20 sm:size-32" />
            <div className="min-w-0">
              <h1 className={`${PAGE_TITLE} break-words`}>{productTitle(listing)}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                <SiteLogo
                  site={listing.siteKey}
                  logo={resolveSiteLogo(listing.siteKey)}
                  height={20}
                />
                {winsLine(wins || batch.claims.length, listing.qty)}
              </div>
              <div className="mt-4">
                <PanelFacts
                  facts={{
                    Seller: isSeller ? null : person(batch.sellerName, batch.sellerUsername),
                    Buyer: isBuyer ? null : person(batch.buyerName, batch.buyerUsername),
                    Fee: fee === "paid" ? `${money(feeCents)}, paid` : null,
                    "Order by":
                      !isBuyer && pending.length > 0 ? (
                        <span
                          className={
                            isDue(listing.deadline, now) ? "text-[var(--color-warn)]" : undefined
                          }
                        >
                          {raffleTimeLabel(listing.deadline)}
                        </span>
                      ) : null,
                  }}
                />
              </div>
              <div className="mt-4 space-y-2">
                {!isSeller && (
                  <DiscordContact
                    discordUserId={batch.sellerId}
                    name={batch.sellerName}
                    username={batch.sellerUsername}
                  />
                )}
                {!isBuyer && (
                  <DiscordContact
                    discordUserId={batch.buyerId}
                    name={batch.buyerName}
                    username={batch.buyerUsername}
                  />
                )}
              </div>
            </div>
          </header>
          {(fee === "unpaid" || fee === "sent") && (
            <ClaimFee batch={batch} payment={sellerPayment} now={now} />
          )}
        </div>

        <section className="mt-10">
          <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-2">
            <h2 className={`${SECTION_TITLE} mr-auto`}>{several ? "Orders" : "Order"}</h2>
            <div className="flex flex-wrap items-center gap-2">
              {isBuyer && pending.length > 0 && (
                <ChangeCheckout
                  claimBatchId={batch.batchId}
                  wins={
                    several
                      ? pending.map((c) => ({ claimId: c.id, win: winOf.get(c.id) ?? 0 }))
                      : []
                  }
                  choices={choices}
                  siteKey={listing.siteKey}
                  sellerName={batch.sellerName}
                />
              )}
              {mailbox && (
                <RefreshTracking
                  claimBatchId={batch.batchId}
                  lastRead={
                    mailbox.lastCheckedAt
                      ? `Emails last read ${relativeTime(mailbox.lastCheckedAt, now)}`
                      : null
                  }
                />
              )}
            </div>
          </div>
          {isSeller && mailbox?.failing && (
            <p className="mt-2 text-sm text-[var(--color-warn)]">
              Your inbox couldn’t be read.{" "}
              <Link href="/dashboard/marketplace?tab=selling&inboxes=1" className={LINK}>
                Check its password
              </Link>
            </p>
          )}
          <ul className="mt-1">
            {batch.claims.map((claim) => (
              <Order
                key={claim.id}
                claim={claim}
                win={several ? `Win ${winOf.get(claim.id)}` : null}
                batch={batch}
              />
            ))}
          </ul>
        </section>

        {batch.checkouts && batch.checkouts.length > 0 && (
          <section className="mt-10">
            <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2">
              <h2 className={`${SECTION_TITLE} mr-auto`}>Checkout details</h2>
              {isSeller && waiting.length > 0 && (
                <ClaimsExport
                  siteKey={listing.siteKey}
                  batchIds={[batch.batchId]}
                  profiles={waiting.length}
                />
              )}
            </div>
            {/* One for each different set of details: a buyer can pick a profile per win. */}
            {batch.checkouts.map((group, _, groups) => {
              const claims = batch.claims.filter((c) => group.claimIds.includes(c.id));
              return (
                <Checkout
                  key={group.claimIds[0]}
                  title={
                    groups.length > 1 ? winsLabel(claims.map((c) => winOf.get(c.id) ?? 0)) : null
                  }
                  checkout={group.checkout}
                  claims={claims}
                  // The card is the seller's alone.
                  canReveal={isSeller}
                />
              );
            })}
          </section>
        )}

        {/* <details>, so opening it needs no JavaScript. */}
        <details className="group mt-10">
          <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 text-xl font-bold tracking-tight text-white [&::-webkit-details-marker]:hidden">
            History
            <Chevron className="text-[var(--color-muted)] transition-transform group-open:rotate-90" />
          </summary>
          <ol className="text-sm">
            {batch.events.map((event, index) => (
              <li
                key={index}
                className="flex flex-wrap gap-x-6 gap-y-0.5 border-b border-[var(--color-edge)] py-2.5"
              >
                <span className="w-32 shrink-0 text-[var(--color-muted)]">{when(event.at)}</span>
                {several && <span className="w-14 shrink-0">Win {winOf.get(event.claimId)}</span>}
                <span className="text-white">
                  {EVENT_WORDS[event.kind] ?? event.kind} {SOURCE_WORDS[event.source]}
                </span>
                {event.detail && <span className="min-w-0 break-words">{event.detail}</span>}
              </li>
            ))}
          </ol>
        </details>
      </main>

      <SiteFooter />
    </>
  );
}

/** "Rook (@rook.sells)": the username too, when it isn't just the display name again. */
function person(name: string, username: string | null): string {
  return username && username.toLowerCase() !== name.toLowerCase()
    ? `${name} (@${username})`
    : name;
}

/** "Win 2", "Wins 1 and 3", "Wins 1, 2 and 4". */
function winsLabel(numbers: number[]): string {
  return `${numbers.length === 1 ? "Win" : "Wins"} ${listNames(numbers.map(String))}`;
}

/** One win's order: where it is, and what's known about it. */
function Order({ claim, win, batch }: { claim: ClaimRow; win: string | null; batch: ClaimBatch }) {
  const isBuyer = batch.viewerIs === "buyer";
  const track = trackingLink(claim);
  const onItsWay = claim.status === "ORDERED" || claim.status === "SHIPPED";
  const erased = claim.status === "CLAIMED" && !claim.cardHeld;
  return (
    <li className="flex flex-wrap items-center gap-x-10 gap-y-3 border-b border-[var(--color-edge)] py-4 text-sm">
      {win && <h3 className="w-full font-semibold text-white sm:w-12">{win}</h3>}
      <PanelFacts
        facts={{
          Status:
            claim.status === "ORDERED" && claim.preorder ? "Preordered" : ORDER_WORDS[claim.status],
          "Winning account": claim.listing.accountEmail,
          "Order number": claim.orderNumber && (
            <span className="select-all">{claim.orderNumber}</span>
          ),
          Arrives: onItsWay && claim.estimate ? arrival(claim.estimate) : null,
          Tracking:
            claim.trackingNumber &&
            (track ? (
              <a href={track} target="_blank" rel="noopener noreferrer" className={LINK}>
                {claim.carrier} {claim.trackingNumber}
              </a>
            ) : (
              `${claim.carrier ?? ""} ${claim.trackingNumber}`
            )),
          "Checks out with":
            isBuyer && claim.status !== "CANCELLED" ? (
              <>
                {sourceName(claim.sourceLabel, marketSiteLabel(claim.listing.siteKey))} (
                {claim.cardLabel})
              </>
            ) : null,
          "Why it was cancelled": claim.cancelReason,
          Note: claim.checkNote,
        }}
      />
      {batch.viewerIs === "seller" && (
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <UpdateOrder title={win ?? "Update order"} claim={claim} buyerName={batch.buyerName} />
        </div>
      )}
      {isBuyer && erased && (
        <p className="basis-full text-[var(--color-warn)]">
          The card was erased after 14 days without an order. If it’s still on, choose it again.
        </p>
      )}
    </li>
  );
}

/** What the seller checks out with, for one or more wins, and the card on request. */
function Checkout({
  title,
  checkout,
  claims,
  canReveal,
}: {
  /** "Win 2", "Wins 1 and 3": which wins these are for, when the wins differ. */
  title: string | null;
  checkout: ClaimCheckout;
  claims: ClaimRow[];
  canReveal: boolean;
}) {
  const held = claims.find((c) => c.status === "CLAIMED" && c.cardHeld);
  const lapsed = claims.some((c) => c.status === "CLAIMED" && !c.cardHeld);
  const lines = (parts: (string | null)[]) =>
    parts.filter(Boolean).map((line) => (
      <span key={line} className="block select-all">
        {line}
      </span>
    ));
  return (
    <div className="border-b border-[var(--color-edge)] py-4">
      {title && <h3 className="mb-3 text-sm font-semibold text-white">{title}</h3>}
      <PanelFacts
        facts={{
          "Ship to": lines([
            `${checkout.firstName} ${checkout.lastName}`,
            checkout.shipLine1,
            checkout.shipLine2,
            `${checkout.shipCity}, ${checkout.shipState} ${checkout.shipPostalCode}`,
            checkout.shipCountry !== "US" ? checkout.shipCountry : null,
          ]),
          "Bill to": checkout.sameBillingAndShipping
            ? "Same as shipping"
            : lines([
                `${checkout.billFirstName ?? checkout.firstName} ${checkout.billLastName ?? checkout.lastName}`,
                checkout.billLine1,
                checkout.billLine2,
                `${checkout.billCity ?? ""}, ${checkout.billState ?? ""} ${checkout.billPostalCode ?? ""}`,
              ]),
          Phone: checkout.phone && <span className="select-all">{checkout.phone}</span>,
          "Buyer’s email": checkout.email && <span className="select-all">{checkout.email}</span>,
          Card: (
            <>
              <span className="mb-2 block">
                {claims[0].cardLabel}, expires {checkout.cardExpMonth}/
                {checkout.cardExpYear.slice(-2)}
              </span>
              {canReveal && held && <RevealCard claimId={held.id} />}
              {lapsed && !held && (
                <span className="block text-[var(--color-warn)]">
                  Erased after 14 days without an order
                </span>
              )}
            </>
          ),
        }}
      />
    </div>
  );
}
