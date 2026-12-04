import { ClaimDialog } from "@/components/marketplace/claim-dialog";
import { PANEL } from "@/components/ui/styles";
import type { CheckoutChoice, ListingGroup } from "@/db/queries/marketplace";
import { timeUntil } from "@/lib/marketplace/deadline";
import { marketSiteLabel, productTitle } from "@/lib/marketplace/listing-input";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * One card on the Marketplace: identical wins from one seller, "4 available", with Claim.
 *
 * No "use client"; the claim dialog is the interactive part.
 */

function closesIn(deadline: Date, now: Date): string {
  return `closes ${timeUntil(deadline, now) ?? "now"}`;
}

export function ListingCard({
  group,
  now,
  viewerId,
  choices,
  sellerPayment,
  archived = false,
}: {
  group: ListingGroup;
  now: Date;
  viewerId: string;
  choices: CheckoutChoice[];
  sellerPayment: string | null;
  archived?: boolean;
}) {
  const own = group.sellerId === viewerId;
  const soon = !archived && group.deadline.getTime() - now.getTime() < 3_600_000;
  return (
    <li className={`${PANEL} flex gap-4 px-4 py-4`}>
      <div className="size-16 shrink-0 overflow-hidden rounded-control bg-[var(--color-ink)]">
        {group.imageUrl ? (
          // A plain <img>, as on the products page: retailer pictures come from hosts next/image
          // isn't set up for.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={group.imageUrl} alt="" className="size-full object-contain" loading="lazy" />
        ) : (
          <span aria-hidden className="flex size-full items-center justify-center text-xl text-[var(--color-muted)]">
            🎟️
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-white">
          {group.qty > 1 ? `${group.qty} × ` : ""}
          {group.url ? (
            <a href={group.url} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">
              {productTitle(group)}
            </a>
          ) : (
            productTitle(group)
          )}
        </p>
        <p className="mt-0.5 text-xs text-[var(--color-muted)]">
          {marketSiteLabel(group.siteKey)}
          {group.sku ? ` · SKU ${group.sku}` : ""} · {money(group.priceCents)} retail each · from{" "}
          <span className="text-[var(--color-fg)]">{group.sellerName}</span>
        </p>
        {group.note && <p className="mt-1 text-xs text-[var(--color-fg)]">{group.note}</p>}
        <p className="mt-2 text-xs text-[var(--color-muted)]">
          {archived ? "Closed " : "Claim and pay by "}
          {raffleTimeLabel(group.deadline)}
          {!archived && (
            <span className={soon ? "text-[var(--color-warn)]" : ""}> · {closesIn(group.deadline, now)}</span>
          )}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2 text-right">
        <p className="text-base font-bold tabular-nums text-white">
          {money(group.feeCents)}
          {/* The fee is per win; with several up, say so. */}
          {group.count > 1 && <span className="text-xs font-medium text-[var(--color-muted)]">/unit</span>}
        </p>
        <p className="text-xs text-[var(--color-fg)] tabular-nums">
          {group.count} {archived ? (group.count === 1 ? "win" : "wins") : "available"}
        </p>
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
                sellerName: group.sellerName,
              }}
              choices={choices}
              sellerPayment={sellerPayment}
            />
          ))}
      </div>
    </li>
  );
}
