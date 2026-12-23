"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ListingForm } from "@/components/marketplace/listing-form";
import { ProductImage } from "@/components/products/product-image";
import { ProductLink } from "@/components/products/product-panel";
import { Chevron } from "@/components/ui/chevron";
import { PanelFacts } from "@/components/ui/facts";
import { Field } from "@/components/ui/field";
import { PanelBody, PanelForm, SidePanel } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE_SM, BUTTON_QUIET } from "@/components/ui/styles";
import type { ProductChoice, SellerBatch, SellerListing } from "@/db/queries/marketplace";
import { plural } from "@/lib/format";
import { ORDER_WORDS } from "@/lib/marketplace/claim-lines";
import { MIN_DEADLINE_LEAD_MS, productTitle } from "@/lib/marketplace/listing-input";
import {
  relistListings,
  withdrawListings,
  type SellerResult,
} from "@/lib/marketplace/seller-actions";
import { money } from "@/lib/money";
import { raffleTimeLabel, toZonedInput } from "@/lib/raffles/time";

const OFFLINE = { ok: false as const, error: "That didn't save. Check your connection." };
const tool = `${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`;

/** A listing's wins by what can be done with them now. */
export function winsOf(batch: SellerBatch, now: Date) {
  const forSale = batch.listings.filter((l) => l.status === "ACTIVE" && l.deadline > now);
  return {
    forSale,
    claimed: batch.listings.filter((l) => l.claim),
    /** Taken down, or closed with nobody claiming them. */
    closed: batch.listings.filter(
      (l) => l.status === "WITHDRAWN" || (l.status === "ACTIVE" && l.deadline <= now),
    ),
  };
}

/** Taken down with time left to claim it. */
const canPutBack = ({ status, deadline }: SellerListing, now: Date) =>
  status === "WITHDRAWN" && deadline.getTime() >= now.getTime() + MIN_DEADLINE_LEAD_MS;

/** One listing: its terms, each of its wins, and editing, taking down and listing again. */
export function ListingPanel({
  batch,
  products,
  logos,
  now,
  onClose,
}: {
  batch: SellerBatch;
  products: ProductChoice[];
  logos: Record<string, string | null>;
  now: Date;
  onClose: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"wins" | "edit" | "relist">("wins");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { forSale, closed } = winsOf(batch, now);
  // The rest just go back up, with the deadline they had.
  const late = closed.filter((listing) => !canPutBack(listing, now));

  const run = (action: () => Promise<SellerResult>) => {
    setError(null);
    start(async () => {
      const result = await action().catch(() => OFFLINE);
      if (result.ok) router.refresh();
      else setError(result.error);
    });
  };
  const saved = () => {
    setOpen("wins");
    router.refresh();
  };

  if (open === "edit") {
    return (
      <SidePanel title="Edit listing" onClose={onClose}>
        <ListingForm
          batch={batch}
          products={products}
          logos={logos}
          onDone={saved}
          onCancel={() => setOpen("wins")}
        />
      </SidePanel>
    );
  }

  const again = `List ${late.length} ${plural(late.length, "win")} again`;
  return (
    <SidePanel
      title={productTitle(batch)}
      lead={<ProductImage src={batch.imageUrl} size="size-12" />}
      onClose={onClose}
    >
      {open === "relist" ? (
        <PanelForm
          action={(form) =>
            relistListings({
              ids: late.map((l) => l.id),
              deadline: String(form.get("deadline") ?? ""),
            }).catch(() => OFFLINE)
          }
          onDone={saved}
          submit={again}
          submitting="Listing…"
          onCancel={() => setOpen("wins")}
          cancelLabel="Back"
        >
          <Field
            name="deadline"
            label="Claim and pay by (Central time)"
            type="datetime-local"
            defaultValue={toZonedInput(new Date(now.getTime() + 24 * 3_600_000))}
            required
          />
        </PanelForm>
      ) : (
        <PanelBody>
          <PanelFacts
            facts={{
              "Fee per win": money(batch.feeCents),
              "Units per win": batch.qty > 1 ? batch.qty : null,
              "Retail price": money(batch.priceCents),
              "Claim and pay by": raffleTimeLabel(batch.deadline),
            }}
          />
          {batch.note && <p className="mt-4 text-sm break-words">{batch.note}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
            {batch.url && <ProductLink href={batch.url} site={batch.siteKey} />}
            <span className="flex flex-wrap items-center gap-2">
              {forSale.length > 0 && (
                <button type="button" onClick={() => setOpen("edit")} className={tool}>
                  Edit listing
                </button>
              )}
              {late.length > 0 && (
                <button type="button" onClick={() => setOpen("relist")} className={tool}>
                  {again}
                </button>
              )}
              {forSale.length > 1 && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run(() => withdrawListings({ ids: forSale.map((l) => l.id) }))}
                  className={tool}
                >
                  Take down all {forSale.length}
                </button>
              )}
            </span>
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-[var(--color-warn)]">
              {error}
            </p>
          )}

          <h3 className="mt-7 mb-1 text-base font-semibold text-white">Wins</h3>
          <ul>
            {batch.listings.map((listing, index) => (
              <Win
                key={listing.id}
                listing={listing}
                label={listing.accountEmail ?? `Win ${index + 1}`}
                now={now}
                pending={pending}
                onTakeDown={() => run(() => withdrawListings({ ids: [listing.id] }))}
                onPutBack={() => run(() => relistListings({ ids: [listing.id] }))}
              />
            ))}
          </ul>
        </PanelBody>
      )}
    </SidePanel>
  );
}

/**
 * One win: who claimed it, opening the claim, or what can be done with it. An open one comes down
 * on its own -- its account got used elsewhere, say -- and goes back up while there's time.
 */
function Win({
  listing,
  label,
  now,
  pending,
  onTakeDown,
  onPutBack,
}: {
  listing: SellerListing;
  label: string;
  now: Date;
  pending: boolean;
  onTakeDown: () => void;
  onPutBack: () => void;
}) {
  const { claim, status, deadline } = listing;
  const forSale = status === "ACTIVE" && deadline > now;
  const line = claim
    ? `${claim.buyerName}, ${ORDER_WORDS[claim.status].toLowerCase()}`
    : forSale
      ? "For sale"
      : status === "WITHDRAWN"
        ? "Taken down"
        : "Not claimed in time";
  return (
    <li
      className={`relative -mx-3 flex min-h-14 items-center gap-3 rounded-control px-3 py-2 text-sm ${claim ? "transition-colors hover:bg-[var(--color-elevated)]" : ""}`}
    >
      <div className="min-w-0 flex-1">
        {claim ? (
          <Link
            href={`/dashboard/marketplace/claims/${claim.batchId}`}
            className="block truncate text-white after:absolute after:inset-0"
          >
            {label}
          </Link>
        ) : (
          <p className="truncate text-white">{label}</p>
        )}
        <p className="text-xs text-[var(--color-muted)]">
          {line}
          {claim && !claim.feePaid && (
            <span className={claim.buyerPaid ? "text-[var(--color-warn)]" : undefined}>
              {claim.buyerPaid ? ", fee sent" : ", fee unpaid"}
            </span>
          )}
        </p>
      </div>
      {claim && <Chevron className="text-[var(--color-muted)]" />}
      {!claim && (forSale || canPutBack(listing, now)) && (
        <button
          type="button"
          disabled={pending}
          onClick={forSale ? onTakeDown : onPutBack}
          aria-label={`${forSale ? "Take down" : "Put back"} ${label}`}
          className={`${BUTTON_QUIET} min-h-11 px-1`}
        >
          {forSale ? "Take down" : "Put back"}
        </button>
      )}
    </li>
  );
}
