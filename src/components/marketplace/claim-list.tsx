import Link from "next/link";
import { ProductImage } from "@/components/products/product-image";
import { Chevron } from "@/components/ui/chevron";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { LIST_HEAD, LIST_ROW, LIST_ROW_OFF } from "@/components/ui/styles";
import type { ClaimRow } from "@/db/queries/marketplace";
import {
  arrival,
  claimSummary,
  ORDER_WORDS,
  retailPrice,
  winsLine,
} from "@/lib/marketplace/claim-lines";
import { productTitle } from "@/lib/marketplace/listing-input";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";

/** How many rows show before "Show more". */
const FIRST = 20;

const COLUMNS =
  "lg:grid lg:grid-cols-[3rem_minmax(11rem,2.6fr)_minmax(7rem,.8fr)_minmax(5rem,.8fr)_minmax(10rem,1.6fr)_minmax(7.5rem,.9fr)_minmax(7rem,1fr)_1rem] lg:gap-x-4";

/**
 * The buyer's claims, a row for each: what was claimed, the fee, and where the order is. The ones
 * still to pay come first. Each opens the claim's page. No "use client".
 */
export function ClaimList({ claims }: { claims: ClaimRow[] }) {
  if (claims.length === 0) {
    return (
      <p className="py-20 text-center text-xl font-bold tracking-tight text-white">No claims yet</p>
    );
  }
  const batches = new Map<string, ClaimRow[]>();
  for (const claim of claims)
    batches.set(claim.batchId, [...(batches.get(claim.batchId) ?? []), claim]);
  const rows = [...batches.values()]
    .map((wins) => ({ wins, summary: claimSummary(wins) }))
    .sort((a, b) => Number(b.summary.fee === "unpaid") - Number(a.summary.fee === "unpaid"));

  return (
    <div className="mt-2">
      <ShowMoreList
        head={
          <div aria-hidden className={`hidden h-11 ${LIST_HEAD} ${COLUMNS}`}>
            <span className="col-start-2">Product</span>
            <span>Retail price</span>
            <span>Seller</span>
            <span>Fee</span>
            <span>Order</span>
            <span>Arrives</span>
          </div>
        }
        first={FIRST}
        step={FIRST}
        label="Show more"
        rows={rows.map((row) => (
          <Row key={row.wins[0].batchId} {...row} />
        ))}
      />
    </div>
  );
}

function Row({ wins, summary }: { wins: ClaimRow[]; summary: ReturnType<typeof claimSummary> }) {
  const { batchId, sellerName, listing } = wins[0];
  const { status, fee, owedCents } = summary;
  const live = wins.filter((win) => win.status !== "CANCELLED");
  const held = live.length || wins.length;
  const count = winsLine(held, listing.qty);
  // Due by the listing's deadline, while the seller still has an order to place.
  const pay =
    fee === "unpaid" &&
    `Pay ${money(owedCents)}${status === "CLAIMED" ? ` by ${raffleTimeLabel(listing.deadline)}` : ""}`;
  const order =
    status === "ORDERED" && live.some((win) => win.preorder) ? "Preordered" : ORDER_WORDS[status];
  const estimate = live.find(
    (win) => (win.status === "ORDERED" || win.status === "SHIPPED") && win.estimate,
  )?.estimate;
  const due = estimate ? arrival(estimate) : null;

  return (
    <li
      className={`${LIST_ROW} ${LIST_ROW_OFF} min-h-[4.75rem] py-2 lg:min-h-16 lg:py-1 ${COLUMNS}`}
    >
      <ProductImage src={listing.imageUrl} size="size-12" />
      <div className="min-w-0 flex-1">
        <Link
          href={`/dashboard/marketplace/claims/${batchId}`}
          className="font-semibold break-words text-white after:absolute after:inset-0"
        >
          {productTitle(listing)}
        </Link>
        {count && <span className="ml-2 text-[var(--color-muted)]">{count}</span>}
        <p className="text-xs text-[var(--color-muted)] lg:hidden">
          {pay ? (
            <span className="text-[var(--color-warn)]">{pay}</span>
          ) : (
            <>
              {order}
              {due && `, arrives ${due}`}
            </>
          )}
        </p>
      </div>
      <span className="hidden tabular-nums lg:block">
        {retailPrice(listing.priceCents, held * listing.qty)}
      </span>
      <span className="hidden truncate lg:block">{sellerName}</span>
      <span className={`hidden lg:block ${pay ? "text-[var(--color-warn)]" : ""}`}>
        {pay || (fee === "sent" ? "Sent" : fee === "paid" ? "Paid" : "")}
      </span>
      <span className="hidden lg:block">{order}</span>
      <span className="hidden lg:block">{due}</span>
      <Chevron className="text-[var(--color-muted)]" />
    </li>
  );
}
