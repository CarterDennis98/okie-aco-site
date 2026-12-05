"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ListingForm } from "@/components/marketplace/listing-form";
import { Status } from "@/components/ui/status";
import {
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY_SM,
  BUTTON_QUIET,
  FIELD_SM,
  PANEL,
} from "@/components/ui/styles";
import type { ClaimStatus } from "@/generated/prisma/enums";
import type { ProductChoice, SellerBatch } from "@/db/queries/marketplace";
import { MIN_DEADLINE_LEAD_MS, marketSiteLabel, productTitle } from "@/lib/marketplace/listing-input";
import { relistListings, withdrawListings, type SellerResult } from "@/lib/marketplace/seller-actions";
import { money } from "@/lib/money";
import { raffleTimeLabel, toZonedInput } from "@/lib/raffles/time";

/**
 * A seller's own listings, a batch at a time: what's open, who claimed what, and the tools to
 * edit, take down or relist. Each claim links to its page, where the checkout details are.
 */

const CLAIM_WORDS: Record<ClaimStatus, string> = {
  CLAIMED: "waiting to be ordered",
  ORDERED: "ordered",
  SHIPPED: "shipped",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
};

export function SellerBatches({
  batches,
  products,
  nowIso,
}: {
  batches: SellerBatch[];
  products: ProductChoice[];
  /** The server's "now", so a deadline reads the same on both sides of hydration. */
  nowIso: string;
}) {
  const now = new Date(nowIso);
  if (batches.length === 0) {
    return <p className="text-sm text-[var(--color-muted)]">Nothing listed in the last 60 days.</p>;
  }
  return (
    <ul className="space-y-3">
      {batches.map((batch) => (
        <BatchRow key={batch.batchId} batch={batch} products={products} now={now} />
      ))}
    </ul>
  );
}

function BatchRow({ batch, products, now }: { batch: SellerBatch; products: ProductChoice[]; now: Date }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [relisting, setRelisting] = useState(false);
  const [deadline, setDeadline] = useState("");

  const open = batch.listings.filter((l) => l.status === "ACTIVE" && l.deadline > now);
  const archived = batch.listings.filter(
    (l) => l.status === "WITHDRAWN" || (l.status === "ACTIVE" && l.deadline <= now),
  );
  const claimed = batch.listings.filter((l) => l.claim);

  const run = (action: () => Promise<SellerResult>) =>
    start(async () => {
      const result = await action();
      setMessage(result.ok ? (result.message ? { tone: "ok", text: result.message } : null) : { tone: "error", text: result.error });
      if (result.ok) {
        setRelisting(false);
        router.refresh();
      }
    });

  return (
    <li className={`${PANEL} px-4 py-4 sm:px-5`}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-white">
            {batch.qty > 1 ? `${batch.qty} × ` : ""}
            {productTitle(batch)}
          </p>
          <p className="mt-0.5 text-xs text-[var(--color-muted)]">
            {marketSiteLabel(batch.siteKey)} · {money(batch.priceCents)} retail · {money(batch.feeCents)} fee per win ·
            claim and pay by {raffleTimeLabel(batch.deadline)}
          </p>
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            <span className="text-[var(--color-fg)] tabular-nums">{open.length}</span> open ·{" "}
            <span className="text-[var(--color-fg)] tabular-nums">{claimed.length}</span> claimed
            {archived.length > 0 && (
              <>
                {" "}
                · <span className="tabular-nums">{archived.length}</span> closed or taken down
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {open.length > 0 && (
            <ListingForm
              products={products}
              initial={{
                batchId: batch.batchId,
                siteKey: batch.siteKey,
                name: batch.name,
                setName: batch.setName,
                sku: batch.sku,
                url: batch.url,
                imageUrl: batch.imageUrl,
                qty: batch.qty,
                priceCents: batch.priceCents,
                feeCents: batch.feeCents,
                deadlineInput: toZonedInput(batch.deadline),
                note: batch.note,
              }}
            />
          )}
          {open.length > 0 && (
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => withdrawListings({ ids: open.map((l) => l.id) }))}
              className={BUTTON_OUTLINE_SM}
            >
              Take down {open.length > 1 ? `all ${open.length} open` : "the open one"}
            </button>
          )}
          {archived.length > 0 && !relisting && (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setDeadline(toZonedInput(new Date(Date.now() + 24 * 3_600_000)));
                setRelisting(true);
              }}
              className={BUTTON_OUTLINE_SM}
            >
              Relist {archived.length}
            </button>
          )}
        </div>
      </div>

      {relisting && (
        <div className="mt-3 flex flex-wrap items-center gap-2 motion-safe:animate-reveal">
          <label htmlFor={`relist-${batch.batchId}`} className="text-xs text-[var(--color-muted)]">
            New deadline (Central)
          </label>
          <input
            id={`relist-${batch.batchId}`}
            type="datetime-local"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            className={FIELD_SM}
          />
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => relistListings({ ids: archived.map((l) => l.id), deadline }))}
            className={BUTTON_PRIMARY_SM}
          >
            Relist {archived.length}
          </button>
          <button type="button" onClick={() => setRelisting(false)} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
            Cancel
          </button>
        </div>
      )}

      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={`mt-2 text-xs ${message.tone === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
        >
          {message.text}
        </p>
      )}

      <details className="mt-3">
        <summary className={`${BUTTON_QUIET} cursor-pointer text-xs`}>
          Wins ({batch.listings.length})
        </summary>
        {/* Each open win can be taken down on its own -- one account got used elsewhere, say --
            and one taken down can be put back while its deadline's still ahead. */}
        <ul className="mt-2 divide-y divide-[var(--color-edge)] text-sm">
          {batch.listings.map((listing, index) => {
            const label = listing.accountEmail ?? `Win ${index + 1}`;
            const isOpen = !listing.claim && listing.status === "ACTIVE" && listing.deadline > now;
            const canPutBack =
              listing.status === "WITHDRAWN" && listing.deadline.getTime() >= now.getTime() + MIN_DEADLINE_LEAD_MS;
            return (
              <li key={listing.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <span className="min-w-0 flex-1 truncate text-[var(--color-fg)]">{label}</span>
                {listing.claim ? (
                  <Link
                    href={`/dashboard/marketplace/claims/${listing.claim.batchId}`}
                    className="text-xs text-[var(--color-fg)] underline underline-offset-2 hover:text-white"
                  >
                    {listing.claim.buyerName} · {CLAIM_WORDS[listing.claim.status]} ·{" "}
                    {listing.claim.feePaid ? "fee paid" : listing.claim.buyerPaid ? "fee sent" : "fee unpaid"}
                  </Link>
                ) : listing.status === "WITHDRAWN" ? (
                  <Status tone="neutral">Taken down</Status>
                ) : listing.deadline <= now ? (
                  <Status tone="neutral">Closed unclaimed</Status>
                ) : (
                  <Status tone="brand">Open</Status>
                )}
                {isOpen && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => run(() => withdrawListings({ ids: [listing.id] }))}
                    aria-label={`Take down ${label}`}
                    className={`${BUTTON_QUIET} inline-flex min-h-11 items-center px-1 sm:min-h-0`}
                  >
                    Take down
                  </button>
                )}
                {canPutBack && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => run(() => relistListings({ ids: [listing.id] }))}
                    aria-label={`Put back ${label}`}
                    className={`${BUTTON_QUIET} inline-flex min-h-11 items-center px-1 sm:min-h-0`}
                  >
                    Put back
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </details>
    </li>
  );
}
