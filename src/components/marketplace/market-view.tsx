"use client";

import Link from "next/link";
import { useState } from "react";
import { ClaimPanel } from "@/components/marketplace/claim-panel";
import { TimeLeft } from "@/components/marketplace/time-left";
import { SiteLogo } from "@/components/site-logo";
import { FIELD, TILE, TILE_LOGO, TILE_OFF, TILE_ON } from "@/components/ui/styles";
import { useQuery } from "@/components/ui/use-query";
import type { CheckoutChoice, ListingGroup } from "@/db/queries/marketplace";
import { plural } from "@/lib/format";
import type { ShipTo } from "@/lib/marketplace/address-limit";
import { marketSiteLabel, productTitle } from "@/lib/marketplace/listing-input";
import { money } from "@/lib/money";
import { matchesSearch, searchTerms } from "@/lib/products/sets";

/** Fewer than this are all in view already. */
const SEARCHABLE = 9;

const PATH = "/dashboard/marketplace";

/** Wins for sale, as pictures. Pressing one opens the panel that claims it. */
export function MarketView({
  groups,
  site,
  logos,
  viewerId,
  choices,
  earlier,
  now,
}: {
  groups: ListingGroup[];
  /** The retailer picked in the address, or "" for all of them. */
  site: string;
  logos: Record<string, string | null>;
  viewerId: string;
  choices: CheckoutChoice[];
  /** By group: where the viewer's earlier wins of the same raffle ship. */
  earlier: Record<string, ShipTo[]>;
  now: Date;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [query, setQuery] = useQuery();
  const terms = searchTerms(query);

  const shown = groups.filter(
    (group) =>
      (!site || group.siteKey === site) &&
      matchesSearch(
        { name: group.name, sku: group.sku ?? "", setName: group.setName ?? "" },
        terms,
        `${group.sellerName} ${marketSiteLabel(group.siteKey)}`,
      ),
  );
  // Only the retailers something's for sale from, in the order the logos come.
  const sites = Object.keys(logos).filter(
    (key) => key === site || groups.some((group) => group.siteKey === key),
  );
  const opened = groups.find((group) => group.key === openKey);
  const filterHref = (key: string) => {
    const params = new URLSearchParams();
    if (key) params.set("site", key);
    if (query) params.set("q", query);
    return params.size > 0 ? `${PATH}?${params}` : PATH;
  };

  if (groups.length === 0) {
    return (
      <div className="py-20 text-center">
        <p className="text-xl font-bold tracking-tight text-white">Nothing for sale right now</p>
        <p className="mt-2 text-sm text-[var(--color-muted)]">
          New wins are posted in #marketplace on Discord.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        {(sites.length > 1 || site) && (
          <nav aria-label="Retailer" className="flex flex-wrap gap-2">
            {["", ...sites].map((key) => (
              <Link
                key={key}
                href={filterHref(key)}
                scroll={false}
                aria-current={key === site ? "page" : undefined}
                className={`${TILE} ${key === site ? TILE_ON : TILE_OFF}`}
              >
                {key ? <SiteLogo site={key} logo={logos[key]} height={TILE_LOGO} /> : "All"}
              </Link>
            ))}
          </nav>
        )}
        {(groups.length >= SEARCHABLE || query) && (
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search products or sellers"
            aria-label="Search products or sellers"
            className={`${FIELD} min-h-11 w-full sm:min-h-0 sm:w-72`}
          />
        )}
      </div>

      {shown.length === 0 ? (
        <p role="status" className="py-14 text-center text-sm text-[var(--color-muted)]">
          {query.trim() ? `Nothing matches “${query.trim()}”` : "Nothing for sale here right now"}
        </p>
      ) : (
        <ul className="mt-6 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {shown.map((group) => (
            <Card
              key={group.key}
              group={group}
              logo={logos[group.siteKey]}
              own={group.sellerId === viewerId}
              now={now}
              onOpen={() => setOpenKey(group.key)}
            />
          ))}
        </ul>
      )}

      {opened && (
        <ClaimPanel
          key={opened.key}
          group={opened}
          choices={choices}
          earlier={earlier[opened.key] ?? []}
          onClose={() => setOpenKey(null)}
        />
      )}
    </>
  );
}

/** Identical wins from one seller. A seller's own go to where they're managed. */
function Card({
  group,
  logo,
  own,
  now,
  onOpen,
}: {
  group: ListingGroup;
  logo: string | null;
  own: boolean;
  now: Date;
  onOpen: () => void;
}) {
  const title = productTitle(group);
  const name =
    "mt-0.5 text-left text-sm leading-5 font-semibold text-pretty break-words text-white after:absolute after:inset-0 after:rounded-panel group-hover:underline group-hover:underline-offset-2";
  return (
    <li className="group relative flex flex-col">
      {/* The picture is pinned inside: left in the flow, a tall one stretched the frame, and the
          frames came out different heights. */}
      <span
        className={`relative block aspect-[4/3] overflow-hidden rounded-panel ${group.imageUrl ? "bg-white" : "bg-[var(--color-elevated)]"}`}
      >
        {group.imageUrl && (
          // A plain <img>: retailer pictures come from hosts next/image isn't set up for.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={group.imageUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="absolute inset-0 size-full object-contain p-3"
          />
        )}
      </span>
      <span className="mt-3 flex items-baseline justify-between gap-2">
        <span className="text-lg font-bold text-white tabular-nums">
          {money(group.feeCents)}{" "}
          <span className="text-xs font-medium text-[var(--color-muted)]">fee</span>
        </span>
        <span className="text-xs">
          <TimeLeft deadline={group.deadline} now={now} />
        </span>
      </span>
      {own ? (
        <Link href={`${PATH}?tab=selling`} className={name}>
          {title}
        </Link>
      ) : (
        <button type="button" onClick={onOpen} className={name}>
          {title}
        </button>
      )}
      <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--color-muted)]">
        <SiteLogo site={group.siteKey} logo={logo} height={16} />
        <span>{money(group.priceCents)} retail</span>
        <span>
          {group.count} {plural(group.count, "win")}
          {group.qty > 1 && `, ${group.qty} units each`}
        </span>
        {own && <span className="text-[var(--color-fg)]">Yours</span>}
      </span>
    </li>
  );
}
