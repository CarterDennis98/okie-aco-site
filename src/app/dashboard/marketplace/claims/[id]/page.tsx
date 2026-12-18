import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ClaimFeePanel } from "@/components/marketplace/claim-fee-panel";
import { ClaimHeader } from "@/components/marketplace/claim-header";
import { ClaimStatusBadge } from "@/components/marketplace/claim-status";
import { ChangeCheckout, ClaimProgress, RevealCard } from "@/components/marketplace/claim-tools";
import { ClaimsExport } from "@/components/marketplace/claims-export";
import { RefreshTracking } from "@/components/marketplace/tracking-tools";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { LeadDot, Status } from "@/components/ui/status";
import { PAGE_WIDTH, PANEL, SECTION_BAR, SECTION_TITLE } from "@/components/ui/styles";
import {
  getCheckoutChoices,
  getClaimBatchFor,
  getSellerMailboxes,
  getSellerTodoCount,
  mailboxStatus,
  type ClaimCheckout,
} from "@/db/queries/marketplace";
import { getStaffPayment } from "@/db/queries/staff";
import { requireMember } from "@/lib/auth/guard";
import { relativeTime } from "@/lib/format";
import { WINS_PER_ADDRESS } from "@/lib/marketplace/address-limit";
import { trackingLink } from "@/lib/marketplace/carriers";
import { dueLine, winsLine } from "@/lib/marketplace/claim-lines";
import { marketSiteLabel, productTitle, tracksOrderEmails } from "@/lib/marketplace/listing-input";
import { paymentLine } from "@/lib/staff/payment";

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
  system: "",
};

/**
 * Wins claimed together, and every order they became.
 *
 * Its two sides see it: the buyer, following their order; and the seller, who sees the buyer's
 * checkout details, reveals or exports the card, and records the order's progress. A full admin
 * can read the seller's side, for support -- without its controls, and without the card, which is
 * the seller's alone. Anyone else gets the same 404 as a claim that doesn't exist.
 */
export default async function ClaimPage({ params }: PageProps<"/dashboard/marketplace/claims/[id]">) {
  const viewer = await requireMember();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const batch = await getClaimBatchFor(id, viewer);
  if (!batch) notFound();

  const isBuyer = batch.viewerIs === "buyer";
  const isSeller = batch.viewerIs === "seller";
  const sellerView = isSeller || batch.viewerIs === "admin";
  const first = batch.claims[0];
  // Not ordered yet; and of those, the ones whose card the seller still holds. A card erased
  // after 14 days unordered can be picked again.
  const pending = batch.claims.filter((c) => c.status === "CLAIMED");
  const waiting = pending.filter((c) => c.cardHeld);
  const moving = batch.claims.some((c) => c.status === "CLAIMED" || c.status === "ORDERED" || c.status === "SHIPPED");
  // "Win 2": the claims' order is the order the buyer picked them in.
  const winOf = new Map(batch.claims.map((c, index) => [c.id, index + 1]));
  // What each win checks out with -- a profile per win, or one for all. Cancelled wins aside.
  const live = batch.claims.filter((c) => c.status !== "CANCELLED");
  const shown = live.length > 0 ? live : batch.claims;
  const perWin = new Set(shown.map((c) => `${c.sourceLabel} (${c.cardLabel})`)).size > 1;
  // Only retailers whose order emails are read follow along by themselves: not Premium Bandai.
  const tracked = tracksOrderEmails(first.listing.siteKey);

  const [sellerPayment, choices, mailbox, toOrder] = await Promise.all([
    isBuyer ? getStaffPayment(batch.sellerId) : Promise.resolve(null),
    isBuyer && pending.length > 0 ? getCheckoutChoices(viewer.discordUserId) : Promise.resolve([]),
    tracked ? getSellerMailboxes(batch.sellerId).then(mailboxStatus) : Promise.resolve(null),
    isSeller && waiting.length > 0 ? getSellerTodoCount(viewer.discordUserId) : Promise.resolve(0),
  ]);

  // Where the orders' status comes from, said above them; "Check for updates" sits beside it.
  const statusSource = (
    <p className="text-xs text-[var(--color-muted)]">
      {!tracked
        ? `${isSeller ? "You update" : `${batch.sellerName} updates`} this by hand: ${marketSiteLabel(first.listing.siteKey)}'s order emails aren't read.`
        : mailbox
          ? `Order status comes from ${isSeller ? "your" : `${batch.sellerName}'s`} emails${
              mailbox.lastCheckedAt ? ` — last read ${relativeTime(mailbox.lastCheckedAt)}` : ""
            }.`
          : isSeller
            ? "Connect your order emails on the Selling tab and this follows the order by itself."
            : `${batch.sellerName} updates this by hand.`}
      {isSeller && mailbox?.failing && (
        <span className="text-[var(--color-warn)]"> The last read failed — check the Selling tab.</span>
      )}
    </p>
  );

  return (
    <>
      <SiteHeader signedIn />

      <main className={`mx-auto ${PAGE_WIDTH} px-5 py-10 sm:py-14`}>
        {/* One claim, read top to bottom: kept to a readable width at the page’s left edge,
            under the logo, rather than stretched across all of it. */}
        <div className="max-w-4xl">
          <Link
            href={isBuyer ? "/dashboard/marketplace?tab=claims" : "/dashboard/marketplace?tab=selling"}
            className="text-sm text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)]"
          >
            ← {isBuyer ? "My claims" : "Your listings"}
          </Link>

          <ClaimHeader
            imageUrl={first.listing.imageUrl}
            title={productTitle(first.listing)}
            quantity={winsLine(batch.claims.length, first.listing.qty, batch.claims.length - live.length)}
            site={marketSiteLabel(first.listing.siteKey)}
            seller={
              isSeller
                ? null
                : { discordUserId: batch.sellerId, name: batch.sellerName, username: batch.sellerUsername }
            }
            buyer={
              isBuyer ? null : { discordUserId: batch.buyerId, name: batch.buyerName, username: batch.buyerUsername }
            }
            claimed={when(first.createdAt)}
          />

          {/* The fee: owed from the moment of claiming, and due by the listing's deadline. */}
          <div className="mt-6">
            <ClaimFeePanel
              viewerIs={batch.viewerIs}
              batchId={batch.batchId}
              sellerName={batch.sellerName}
              buyerName={batch.buyerName}
              claims={batch.claims}
              deadline={first.listing.deadline}
              now={new Date()}
              paymentLine={sellerPayment && sellerPayment.handles.length ? paymentLine(sellerPayment) : null}
              paymentNote={sellerPayment?.note ?? null}
            />
          </div>

          <section className="mt-10">
            <h2 className={`${SECTION_TITLE} mb-3`}>
              <span aria-hidden className={SECTION_BAR} />
              {batch.claims.length > 1 ? "Orders" : "Order"}
            </h2>
            {moving && (
              <div className="mb-3">
                {mailbox ? <RefreshTracking claimBatchId={batch.batchId}>{statusSource}</RefreshTracking> : statusSource}
              </div>
            )}
            <ul className={`${PANEL} divide-y divide-[var(--color-edge)] overflow-hidden`}>
              {batch.claims.map((claim, index) => {
                const track = trackingLink(claim);
                return (
                  <li key={claim.id} className="space-y-2 px-4 py-4 sm:px-5">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <p className="min-w-0 flex-1 text-sm font-semibold text-white">
                        {batch.claims.length > 1 ? `Win ${index + 1}` : "The win"}
                        {sellerView && claim.listing.accountEmail && (
                          <span className="ml-2 font-normal text-[var(--color-muted)]">{claim.listing.accountEmail}</span>
                        )}
                      </p>
                      {claim.preorder && <Status tone="neutral">Preorder</Status>}
                      <ClaimStatusBadge status={claim.status} />
                    </div>
                    <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                      {perWin && claim.status !== "CANCELLED" && (
                        <Row label="Checkout">
                          {claim.sourceLabel} ({claim.cardLabel})
                        </Row>
                      )}
                      {claim.orderNumber && <Row label="Order">{claim.orderNumber}</Row>}
                      {claim.estimate && (claim.status === "ORDERED" || claim.status === "SHIPPED") && (
                        <Row label={dueLine(claim.estimate).label}>{dueLine(claim.estimate).date}</Row>
                      )}
                      {claim.trackingNumber && (
                        <Row label="Tracking">
                          {claim.carrier ? `${claim.carrier} ` : ""}
                          {track ? (
                            <a href={track} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-white">
                              {claim.trackingNumber}
                            </a>
                          ) : (
                            claim.trackingNumber
                          )}
                        </Row>
                      )}
                      {claim.cancelReason && <Row label="Why cancelled">{claim.cancelReason}</Row>}
                      {claim.checkNote && <Row label="Note">{claim.checkNote}</Row>}
                    </dl>
                    {isSeller && (
                      <ClaimProgress
                        claimId={claim.id}
                        status={claim.status}
                        orderNumber={claim.orderNumber}
                        carrier={claim.carrier}
                        trackingNumber={claim.trackingNumber}
                        feePaid={Boolean(claim.feePaidAt)}
                        canRelist
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="mt-10">
            <h2 className={`${SECTION_TITLE} mb-3`}>
              <span aria-hidden className={SECTION_BAR} />
              Checkout details
            </h2>
            {sellerView && batch.checkouts ? (
              batch.checkouts.length === 0 ? (
                <p className={`${PANEL} px-5 py-4 text-sm text-[var(--color-muted)]`}>Every claim here was cancelled.</p>
              ) : (
                <div className="space-y-3">
                  {/* One panel per different set of details: a buyer can pick a profile per win. */}
                  {batch.checkouts.map((group, _, groups) => {
                    const held = waiting.filter((c) => group.claimIds.includes(c.id));
                    const open = pending.filter((c) => group.claimIds.includes(c.id));
                    return (
                      <SellerCheckout
                        key={group.claimIds[0]}
                        title={groups.length > 1 ? winsLabel(group.claimIds.map((id) => winOf.get(id) ?? 0)) : null}
                        checkout={group.checkout}
                        firstWaiting={isSeller ? (held[0]?.id ?? null) : null}
                        sourceLabel={group.sourceLabel}
                        cardNote={
                          !isSeller
                            ? `Only ${batch.sellerName} can reveal or export the card.`
                            : open.length > held.length
                              ? "Erased after 14 days without an order. The buyer can pick a card again on this page."
                              : "Erased once ordered or cancelled."
                        }
                      />
                    );
                  })}
                  {isSeller && waiting.length > 0 && (
                    <div className="flex flex-wrap items-center gap-3">
                      <ClaimsExport
                        siteKey={first.listing.siteKey}
                        batchIds={[batch.batchId]}
                        profiles={waiting.length}
                      />
                      <p className="text-xs text-[var(--color-muted)]">
                        {perWin ? "Each win's own details. " : ""}Every export is logged.
                        {/* Their other buyers' wins too: those export together. */}
                        {toOrder > pending.length && (
                          <>
                            {" "}
                            <Link
                              href="/dashboard/marketplace?tab=selling#open-claims"
                              className="underline underline-offset-2 hover:text-white"
                            >
                              Export several claims at once
                            </Link>
                          </>
                        )}
                      </p>
                    </div>
                  )}
                </div>
              )
            ) : (
              <div className={`${PANEL} space-y-3 px-5 py-4`}>
                {perWin ? (
                  <div className="text-sm text-[var(--color-fg)]">
                    <p>{batch.sellerName} checks out with:</p>
                    <ul className="mt-1 space-y-0.5">
                      {shown.map((claim) => (
                        <li key={claim.id}>
                          Win {winOf.get(claim.id)} — <span className="text-white">{claim.sourceLabel}</span> ({claim.cardLabel})
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-sm text-[var(--color-fg)]">
                    {batch.sellerName} checks out with <span className="text-white">{shown[0].sourceLabel}</span> ({shown[0].cardLabel}).
                  </p>
                )}
                <p className="text-xs text-[var(--color-muted)]">
                  {waiting.length > 0
                    ? perWin
                      ? "They see each one's name, address, phone and full card until that win is ordered; then its card number is erased from the claim."
                      : "They see its name, address, phone and full card until it's ordered; then the card number is erased from the claim."
                    : pending.length > 0
                      ? "The card was erased after 14 days without an order. If the order's still on, pick one again."
                      : "The card number has been erased from the claim."}
                </p>
                {isBuyer && pending.length > 0 && (
                  <p className="text-xs text-[var(--color-muted)]">
                    {pending.every((c) => c.followsSource)
                      ? `Until it's ordered, edits you save to ${perWin ? "any of them" : "it"} are copied here, and ${batch.sellerName} is told.`
                      : `Changed ${perWin ? "one of them" : "it"} since you claimed? Pick it again below, so ${batch.sellerName} gets the new details.`}
                  </p>
                )}
                {isBuyer && pending.length > 0 && (
                  <ChangeCheckout
                    claimBatchId={batch.batchId}
                    // A batch of one has nothing to pick between.
                    wins={
                      batch.claims.length > 1
                        ? pending.map((c) => ({ claimId: c.id, win: winOf.get(c.id) ?? 0, sourceLabel: c.sourceLabel }))
                        : []
                    }
                    choices={choices}
                    siteKey={first.listing.siteKey}
                    sellerName={batch.sellerName}
                  />
                )}
              </div>
            )}
          </section>

          <section className="mt-10">
            <h2 className={`${SECTION_TITLE} mb-3`}>
              <span aria-hidden className={SECTION_BAR} />
              History
            </h2>
            <ol className={`${PANEL} space-y-2 px-5 py-4 text-sm`}>
              {batch.events.map((event, index) => {
                const win = batch.claims.length > 1 ? batch.claims.findIndex((c) => c.id === event.claimId) + 1 : 0;
                return (
                  <li key={`${event.claimId}-${index}`} className="flex items-start gap-2 text-[var(--color-fg)]">
                    <LeadDot tone={event.kind === "cancelled" || event.kind === "order_cancelled" ? "neutral" : event.kind === "delivered" ? "good" : "brand"} />
                    <span>
                      {win ? `Win ${win}: ` : ""}
                      {EVENT_WORDS[event.kind] ?? event.kind} {SOURCE_WORDS[event.source] ?? ""} · {when(event.at)}
                      {event.detail && <span className="text-[var(--color-muted)]"> — {event.detail}</span>}
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>
      </main>

      <SiteFooter />
    </>
  );
}

/** "Win 2", "Wins 1 and 3", "Wins 1, 2 and 4". */
function winsLabel(numbers: number[]): string {
  if (numbers.length === 1) return `Win ${numbers[0]}`;
  return `Wins ${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="text-[var(--color-muted)]">{label}</dt>
      <dd className="text-[var(--color-fg)]">{children}</dd>
    </div>
  );
}

/**
 * What the seller checks out with, for one or more wins: copyable fields and the card on
 * request. An admin reading it gets no firstWaiting, so no card.
 */
function SellerCheckout({
  title,
  checkout,
  firstWaiting,
  sourceLabel,
  cardNote,
}: {
  /** "Win 2", "Wins 1 and 3": which wins these are for, when the wins differ. */
  title: string | null;
  checkout: ClaimCheckout;
  firstWaiting: string | null;
  sourceLabel: string;
  /** Said in the card's place when there's none to reveal. */
  cardNote: string;
}) {
  const shipping = [
    checkout.shipLine1,
    checkout.shipLine2,
    `${checkout.shipCity}, ${checkout.shipState} ${checkout.shipPostalCode}`,
    checkout.shipCountry !== "US" ? checkout.shipCountry : null,
  ].filter(Boolean);
  const billing = checkout.sameBillingAndShipping
    ? null
    : [
        `${checkout.billFirstName ?? checkout.firstName} ${checkout.billLastName ?? checkout.lastName}`,
        checkout.billLine1,
        checkout.billLine2,
        `${checkout.billCity ?? ""}, ${checkout.billState ?? ""} ${checkout.billPostalCode ?? ""}`,
      ].filter(Boolean);
  return (
    <div className={`${PANEL} space-y-4 px-5 py-4`}>
      <div>
        {title && <p className="text-sm font-semibold text-white">{title}</p>}
        <p className="text-xs text-[var(--color-muted)]">From the buyer&rsquo;s {sourceLabel}.</p>
      </div>
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-[var(--color-muted)]">Ship to</dt>
          <dd className="mt-0.5 select-all text-white">
            {checkout.firstName} {checkout.lastName}
            {shipping.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--color-muted)]">Bill to</dt>
          <dd className="mt-0.5 text-white">
            {billing
              ? billing.map((line) => (
                  <span key={line} className="block select-all">
                    {line}
                  </span>
                ))
              : "Same as shipping"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-[var(--color-muted)]">Phone</dt>
          <dd className="mt-0.5 select-all text-white">{checkout.phone || "—"}</dd>
        </div>
        {checkout.email && (
          <div>
            <dt className="text-xs text-[var(--color-muted)]">Their profile&rsquo;s email (reference)</dt>
            <dd className="mt-0.5 select-all text-white">{checkout.email}</dd>
          </div>
        )}
        <div className="sm:col-span-2">
          <dt className="text-xs text-[var(--color-muted)]">Card</dt>
          <dd className="mt-0.5 space-y-2 text-white">
            <span className="block">
              {checkout.cardBrand.toUpperCase()} ···· {checkout.cardLast4} · exp {checkout.cardExpMonth}/{checkout.cardExpYear}
            </span>
            {firstWaiting ? (
              <RevealCard claimId={firstWaiting} />
            ) : (
              <span className="block text-xs text-[var(--color-muted)]">{cardNote}</span>
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}
