import { ClaimDialog } from "@/components/marketplace/claim-dialog";
import { DeadlineCountdown } from "@/components/marketplace/deadline-countdown";
import { PANEL } from "@/components/ui/styles";
import type { CheckoutChoice, ListingGroup } from "@/db/queries/marketplace";
import type { ShipTo } from "@/lib/marketplace/address-limit";
import { marketSiteLabel, productTitle, unitCount } from "@/lib/marketplace/listing-input";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * One card on the Marketplace: identical wins from one seller, "4 available", with Claim -- the
 * product's picture across the top, the fee and Claim along the bottom. The page lays them out
 * in a grid (LISTING_GRID).
 *
 * No "use client"; the claim dialog and the deadline countdown are the interactive parts.
 */

export function ListingCard({
  group,
  now,
  viewerId,
  choices,
  sellerPayment,
  earlier = [],
  archived = false,
}: {
  group: ListingGroup;
  now: Date;
  viewerId: string;
  choices: CheckoutChoice[];
  sellerPayment: string | null;
  /** Where the viewer's earlier wins of this raffle ship, for the claim's per-address warning. */
  earlier?: ShipTo[];
  archived?: boolean;
}) {
  const own = group.sellerId === viewerId;
  return (
    <li className={`${PANEL} flex flex-col overflow-hidden`}>
      {/* The product's picture across the top. White behind it: retailer pictures are shot on
          white, so a padded one sits flush instead of floating in a dark frame. The picture is
          pinned inside (absolute): left in the flow, its own height stretched the 4:3 frame, so
          cards with differently shaped pictures came out with frames of different heights. */}
      <div className={`relative aspect-[4/3] border-b border-[var(--color-edge)] ${group.imageUrl ? "bg-white" : "bg-[var(--color-ink)]"}`}>
        {group.imageUrl ? (
          // A plain <img>, as on the products page: retailer pictures come from hosts next/image
          // isn't set up for.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={group.imageUrl} alt="" className="absolute inset-0 size-full object-contain p-4" loading="lazy" />
        ) : (
          <span aria-hidden className="flex size-full items-center justify-center text-4xl text-[var(--color-muted)]">
            🎟️
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col px-4 pt-3 pb-4">
        <p className="text-sm font-semibold text-white">
          {group.url ? (
            <a href={group.url} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">
              {productTitle(group)}
            </a>
          ) : (
            productTitle(group)
          )}
        </p>
        <p className="mt-1 text-xs text-[var(--color-muted)]">
          {marketSiteLabel(group.siteKey)}
          {group.sku ? ` · SKU ${group.sku}` : ""}
        </p>
        <p className="text-xs text-[var(--color-muted)]">
          {money(group.priceCents)} retail each · from <span className="text-[var(--color-fg)]">{group.sellerName}</span>
        </p>
        {group.note && <p className="mt-1.5 text-xs text-[var(--color-fg)]">{group.note}</p>}
        {/* One line for the deadline: a live countdown while it's open (the date is its
            tooltip), the date itself once it's closed. */}
        <div className="mt-2">
          {archived ? (
            <p className="text-xs text-[var(--color-muted)]">Closed {raffleTimeLabel(group.deadline)}</p>
          ) : (
            <DeadlineCountdown
              deadlineIso={group.deadline.toISOString()}
              nowIso={now.toISOString()}
              label={raffleTimeLabel(group.deadline)}
            />
          )}
        </div>
        {/* The fee is per win, and a win can be more than one unit: say both, by the price,
            rather than as "2 ×" in front of the product's name. */}
        <div className="mt-auto flex items-end justify-between gap-3 pt-4">
          <div className="min-w-0">
            <p className="text-lg font-bold tabular-nums text-white">
              {money(group.feeCents)}
              <span className="text-xs font-medium text-[var(--color-muted)]">/win</span>
            </p>
            <p className="text-xs tabular-nums text-[var(--color-muted)]">
              {unitCount(group.qty)} ·{" "}
              <span className="text-[var(--color-fg)]">
                {group.count} {archived ? (group.count === 1 ? "win" : "wins") : "available"}
              </span>
            </p>
          </div>
          {!archived &&
            (own ? (
              <span className="text-xs text-[var(--color-muted)]">Yours</span>
            ) : (
              <ClaimDialog
                compact
                group={{
                  batchId: group.batchId,
                  name: group.name,
                  setName: group.setName,
                  siteKey: group.siteKey,
                  qty: group.qty,
                  priceCents: group.priceCents,
                  feeCents: group.feeCents,
                  deadlineIso: group.deadline.toISOString(),
                  count: group.count,
                  sellerId: group.sellerId,
                  sellerName: group.sellerName,
                }}
                choices={choices}
                sellerPayment={sellerPayment}
                earlier={earlier}
              />
            ))}
        </div>
      </div>
    </li>
  );
}

/**
 * The Marketplace's cards: one column on a phone, two from `sm`, three from `lg`, four from `xl`
 * and five from `2xl` -- so on the wide page (PAGE_WIDTH) a card stays about 300px across
 * rather than its 4:3 picture growing to fill a third of the screen.
 */
export const LISTING_GRID = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5";
