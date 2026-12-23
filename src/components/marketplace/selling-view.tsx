"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FetchOrders } from "@/components/marketplace/fetch-orders";
import { InboxesPanel, type MailboxSummary } from "@/components/marketplace/inboxes-panel";
import { ListingForm } from "@/components/marketplace/listing-form";
import { ListingPanel, winsOf } from "@/components/marketplace/listing-panel";
import { OpenClaims } from "@/components/marketplace/open-claims";
import { ProductImage } from "@/components/products/product-image";
import { PaymentInfoButton, PaymentInfoPanel } from "@/components/staff/payment-info";
import { Chevron } from "@/components/ui/chevron";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { SidePanel } from "@/components/ui/side-panel";
import {
  BUTTON_OUTLINE,
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  COUNT_WARN,
  LIST_ROW,
  LIST_ROW_OFF,
  LIST_ROW_ON,
  SECTION_TITLE,
} from "@/components/ui/styles";
import type { ProductChoice, SellerBatch } from "@/db/queries/marketplace";
import { productTitle } from "@/lib/marketplace/listing-input";
import type { OpenClaim } from "@/lib/marketplace/open-claims";
import { fetchSellerWins, type FetchWinsResult } from "@/lib/marketplace/win-actions";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";
import { hasConfirmedPaymentInfo, type StaffPaymentInfo } from "@/lib/staff/payment";

/**
 * The Selling tab: what buyers need from the seller first, then everything they've listed.
 * Listing wins, fetching them from their inboxes, a listing's own details, the inboxes and how
 * they're paid all open in the side panel.
 */

type Panel =
  | { kind: "list" | "inboxes" | "payment" }
  | { kind: "fetch"; search: Promise<FetchWinsResult> }
  | { kind: "listing"; batchId: string };

/** How many listings show before "Show more". */
const FIRST = 10;

const COLUMNS =
  "lg:grid lg:grid-cols-[3rem_minmax(16rem,2.6fr)_minmax(5rem,.6fr)_minmax(5rem,.6fr)_minmax(5rem,.6fr)_minmax(14rem,1.2fr)_1rem] lg:gap-x-4";

export function SellingView({
  tabs,
  claims,
  batches,
  products,
  logos,
  payment,
  mailboxes,
  maxMailboxes,
  lastRead,
  openInboxes,
  now,
}: {
  tabs: PageTab[];
  claims: OpenClaim[];
  batches: SellerBatch[];
  products: ProductChoice[];
  logos: Record<string, string | null>;
  payment: StaffPaymentInfo | null;
  mailboxes: MailboxSummary[];
  maxMailboxes: number;
  /** "Last read 2 hours ago", worded on the server. */
  lastRead: string | null;
  /** A claim's link to a failing inbox lands with them open. */
  openInboxes: boolean;
  now: Date;
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel | null>(openInboxes ? { kind: "inboxes" } : null);
  const [message, setMessage] = useState<string | null>(null);
  const close = () => setPanel(null);
  const listed = (text: string) => {
    setMessage(text);
    close();
    router.refresh();
  };
  const show = (next: Panel) => {
    setMessage(null);
    setPanel(next);
  };

  // A buyer is told how to pay the moment they claim: nothing is listed until there's a way.
  const canList = hasConfirmedPaymentInfo(payment);
  const failing = mailboxes.filter((mailbox) => mailbox.lastError).length;
  const opened =
    panel?.kind === "listing" ? batches.find((b) => b.batchId === panel.batchId) : undefined;
  const paymentButton = (
    <PaymentInfoButton info={payment} onOpen={() => show({ kind: "payment" })} />
  );
  const actions = canList ? (
    <div className="flex gap-2">
      {mailboxes.length > 0 && (
        <button
          type="button"
          onClick={() =>
            show({
              kind: "fetch",
              search: fetchSellerWins().catch((): FetchWinsResult => ({
                ok: false,
                error: "Couldn't reach the site. Check your connection.",
              })),
            })
          }
          className={`${BUTTON_OUTLINE} min-h-11 sm:min-h-10`}
        >
          Fetch orders
        </button>
      )}
      <button
        type="button"
        onClick={() => show({ kind: "list" })}
        className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-10`}
      >
        List wins
      </button>
    </div>
  ) : (
    paymentButton
  );

  return (
    <>
      <PageTabs title="Marketplace" tabs={tabs} action={actions} />
      <div className="mt-5 sm:hidden">{actions}</div>
      {message && (
        <p role="status" className="mt-5 text-sm">
          {message}
        </p>
      )}

      <OpenClaims claims={claims} logos={logos} now={now} />

      <section className="mt-10 first:mt-6">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 className={SECTION_TITLE}>Listings</h2>
          <div className="flex flex-wrap gap-2">
            {canList && paymentButton}
            <button
              type="button"
              onClick={() => show({ kind: "inboxes" })}
              className={`${BUTTON_OUTLINE_SM} inline-flex min-h-11 items-center gap-2 sm:min-h-9`}
            >
              {mailboxes.length > 0 ? "Inboxes" : "Connect an inbox"}
              {failing > 0 && (
                <span className={COUNT_WARN} title="Can’t be read">
                  {failing}
                </span>
              )}
            </button>
          </div>
        </div>
        {batches.length === 0 ? (
          <p className="py-14 text-center text-xl font-bold tracking-tight text-white">
            No listings yet
          </p>
        ) : (
          <>
            <div
              aria-hidden
              className={`hidden h-11 items-center text-xs font-semibold text-[var(--color-muted)] ${COLUMNS}`}
            >
              <span className="col-start-2">Product</span>
              <span className="text-right">Fee</span>
              <span className="text-right">For sale</span>
              <span className="text-right">Claimed</span>
              <span className="pl-4">Closes</span>
            </div>
            <ShowMoreList
              first={FIRST}
              step={FIRST * 2}
              label="Show more"
              rows={batches.map((batch) => (
                <ListingRow
                  key={batch.batchId}
                  batch={batch}
                  now={now}
                  open={opened === batch}
                  onOpen={() => show({ kind: "listing", batchId: batch.batchId })}
                />
              ))}
            />
          </>
        )}
      </section>

      {panel?.kind === "list" && (
        <SidePanel title="List wins" onClose={close}>
          <ListingForm products={products} logos={logos} onDone={listed} onCancel={close} />
        </SidePanel>
      )}
      {panel?.kind === "fetch" && (
        <FetchOrders search={panel.search} products={products} onDone={listed} onClose={close} />
      )}
      {panel?.kind === "inboxes" && (
        <InboxesPanel
          mailboxes={mailboxes}
          max={maxMailboxes}
          lastRead={lastRead}
          onClose={close}
        />
      )}
      {panel?.kind === "payment" && <PaymentInfoPanel info={payment} onClose={close} />}
      {opened && (
        <ListingPanel
          key={opened.batchId}
          batch={opened}
          products={products}
          logos={logos}
          now={now}
          onClose={close}
        />
      )}
    </>
  );
}

function ListingRow({
  batch,
  now,
  open,
  onOpen,
}: {
  batch: SellerBatch;
  now: Date;
  open: boolean;
  onOpen: () => void;
}) {
  const { forSale, claimed, closed } = winsOf(batch, now);
  const closes =
    forSale.length > 0
      ? raffleTimeLabel(batch.deadline)
      : closed.length === 0
        ? "All claimed"
        : closed.every((l) => l.status === "WITHDRAWN")
          ? "Taken down"
          : "Closed";
  return (
    <li
      className={`${LIST_ROW} ${open ? LIST_ROW_ON : LIST_ROW_OFF} min-h-[4.75rem] py-2 lg:min-h-16 lg:py-1 ${COLUMNS}`}
    >
      <ProductImage src={batch.imageUrl} size="size-12" />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpen}
          className="text-left font-semibold break-words text-white after:absolute after:inset-0"
        >
          {productTitle(batch)}
        </button>
        <p className="text-xs text-[var(--color-muted)] lg:hidden">
          {[
            forSale.length > 0 ? `${forSale.length} for sale` : closed.length > 0 && closes,
            claimed.length > 0 && `${claimed.length} claimed`,
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
      </div>
      <span className="hidden text-right tabular-nums lg:block">{money(batch.feeCents)}</span>
      <span className="hidden text-right tabular-nums lg:block">{forSale.length || ""}</span>
      <span className="hidden text-right tabular-nums lg:block">{claimed.length || ""}</span>
      <span
        className={`hidden pl-4 lg:block ${forSale.length > 0 ? "" : "text-[var(--color-muted)]"}`}
      >
        {closes}
      </span>
      <Chevron className="text-[var(--color-muted)]" />
    </li>
  );
}
