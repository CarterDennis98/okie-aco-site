"use client";

import Link from "next/link";
import { useState } from "react";
import { ClaimsExport } from "@/components/marketplace/claims-export";
import { SiteLogo } from "@/components/site-logo";
import { Chevron } from "@/components/ui/chevron";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { LIST_ROW, LIST_ROW_OFF, SECTION_TITLE } from "@/components/ui/styles";
import { MAX_EXPORT_CLAIMS } from "@/lib/marketplace/claim-export";
import { isDue } from "@/lib/marketplace/deadline";
import type { OpenClaim } from "@/lib/marketplace/open-claims";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * What a seller's buyers need from them: first everyone waiting on an order, then the orders
 * whose fee isn't confirmed.
 *
 * The ones to order have a box each: the ticked ones' checkout details come as one file for the
 * seller's bot. A list and a file per retailer, since the retailers run on different bots. The
 * rest of a row opens the claim, where the fee is confirmed and the order marked.
 */

const COLUMNS =
  "lg:grid lg:grid-cols-[1rem_minmax(7rem,1fr)_minmax(14rem,2.6fr)_minmax(2.5rem,.3fr)_minmax(3.5rem,.4fr)_minmax(8rem,.9fr)_minmax(13rem,1.2fr)_1rem] lg:gap-x-4";

/** How many rows show before "Show more". Every ticked one is exported, shown or not. */
const FIRST = 20;

export function OpenClaims({
  claims,
  logos,
  now,
}: {
  claims: OpenClaim[];
  logos: Record<string, string | null>;
  now: Date;
}) {
  const toOrder = claims.filter((claim) => claim.toOrder > 0);
  const feeOnly = claims.filter((claim) => claim.toOrder === 0);
  // In the order they first appear, so the retailer with the soonest deadline is on top.
  const sites = [...new Set(toOrder.map((claim) => claim.siteKey))];
  return (
    <>
      {sites.map((site) => (
        <SiteClaims
          key={site}
          site={site}
          logo={logos[site] ?? null}
          claims={toOrder.filter((claim) => claim.siteKey === site)}
          now={now}
        />
      ))}
      {feeOnly.length > 0 && (
        <section className="mt-10">
          <h2 className={`${SECTION_TITLE} min-h-11`}>Ordered, fee not confirmed</h2>
          <ShowMoreList
            first={FIRST}
            step={FIRST}
            label="Show more"
            rows={feeOnly.map((claim) => (
              <Row key={claim.batchId} claim={claim} now={now} />
            ))}
          />
        </section>
      )}
    </>
  );
}

function SiteClaims({
  site,
  logo,
  claims,
  now,
}: {
  site: string;
  logo: string | null;
  claims: OpenClaim[];
  now: Date;
}) {
  // Only what the seller has ticked or unticked themselves. Anyone else follows `ready`, so a fee
  // marked paid while the page is open still ticks its claim.
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  const exportable = claims.filter((claim) => claim.profiles > 0);
  const isTicked = (claim: OpenClaim) =>
    claim.profiles > 0 && (picked[claim.batchId] ?? claim.ready);
  const ticked = exportable.filter(isTicked);
  const allTicked = ticked.length > 0 && ticked.length === exportable.length;
  const tooMany = ticked.length > MAX_EXPORT_CLAIMS;
  const unpaid = ticked.filter((claim) => claim.fee !== "paid");
  // Select all reaches these too, and one is usually an order nobody marked.
  const passed = ticked.filter((claim) => claim.deadline <= now);
  const warnings = tooMany
    ? [`${ticked.length} are ticked. Export ${MAX_EXPORT_CLAIMS} or fewer at a time.`]
    : [
        unpaid.length === 1 && `You haven’t confirmed ${unpaid[0].buyerName}’s fee yet.`,
        unpaid.length > 1 && `You haven’t confirmed ${unpaid.length} of the ticked fees yet.`,
        passed.length === 1 &&
          `${passed[0].buyerName}’s deadline has passed. If you’ve ordered it, open it and mark it ordered.`,
        passed.length > 1 &&
          `${passed.length} of the ticked deadlines have passed. If you’ve ordered them, open them and mark them ordered.`,
      ].filter((line) => line !== false);

  return (
    <section className="mt-10 first:mt-6">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className={SECTION_TITLE}>
          <SiteLogo site={site} logo={logo} height={24} />
          To order
        </h2>
        <ClaimsExport
          siteKey={site}
          batchIds={tooMany ? [] : ticked.map((claim) => claim.batchId)}
          profiles={tooMany ? 0 : ticked.reduce((sum, claim) => sum + claim.profiles, 0)}
        />
      </div>

      <div
        className={`flex h-11 items-center gap-x-3 text-xs font-semibold text-[var(--color-muted)] ${COLUMNS}`}
      >
        <label className="flex min-h-11 cursor-pointer items-center gap-3 has-disabled:cursor-not-allowed">
          <input
            type="checkbox"
            aria-label="Select all"
            disabled={exportable.length === 0}
            checked={allTicked}
            ref={(box) => {
              if (box) box.indeterminate = ticked.length > 0 && !allTicked;
            }}
            onChange={(event) => {
              const on = event.currentTarget.checked;
              setPicked(Object.fromEntries(exportable.map((claim) => [claim.batchId, on])));
            }}
            className="size-4 accent-[var(--color-brand)]"
          />
          <span className="lg:hidden">Select all</span>
        </label>
        <span className="hidden lg:block">Buyer</span>
        <span className="hidden lg:block">Product</span>
        <span className="hidden text-right lg:block">Wins</span>
        <span className="hidden text-right lg:block">Fee</span>
        <span className="col-start-7 hidden lg:block">Order by</span>
      </div>
      <ShowMoreList
        first={FIRST}
        step={FIRST}
        label="Show more"
        rows={claims.map((claim) => (
          <Row
            key={claim.batchId}
            claim={claim}
            now={now}
            ticked={isTicked(claim)}
            onTick={(on) => setPicked((before) => ({ ...before, [claim.batchId]: on }))}
          />
        ))}
      />
      {warnings.length > 0 && (
        <div className="mt-3 space-y-1 text-sm text-[var(--color-warn)]">
          {warnings.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
    </section>
  );
}

function Row({
  claim,
  now,
  ticked = false,
  onTick,
}: {
  claim: OpenClaim;
  now: Date;
  ticked?: boolean;
  /** Left out once there's nothing to order. */
  onTick?: (on: boolean) => void;
}) {
  const { fee, toOrder, profiles } = claim;
  const wins = toOrder || claim.wins;
  const by = `${claim.deadline <= now ? "Was due" : "Order by"} ${raffleTimeLabel(claim.deadline)}`;
  // Erased after 14 days without an order: the buyer has to choose one again.
  const card =
    toOrder > 0 && profiles < toOrder
      ? profiles === 0
        ? "Card erased"
        : `${toOrder - profiles} without a card`
      : null;
  const feeTone =
    fee === "sent"
      ? "text-[var(--color-warn)]"
      : fee === "unpaid"
        ? "text-[var(--color-muted)]"
        : "";
  const feeWord = fee === "paid" ? "Paid" : fee === "sent" ? "Sent, confirm it" : "Unpaid";
  const late = isDue(claim.deadline, now);
  return (
    <li
      className={`${LIST_ROW} ${LIST_ROW_OFF} min-h-[4.75rem] py-2 lg:min-h-13 lg:py-1 ${COLUMNS}`}
    >
      {onTick ? (
        // Its own 44px above the row's link, so ticking never opens the claim.
        <label className="relative z-10 -m-3.5 flex size-11 shrink-0 cursor-pointer items-center justify-center has-disabled:cursor-not-allowed">
          <input
            type="checkbox"
            aria-label={`Export ${claim.buyerName}: ${claim.product}`}
            disabled={profiles === 0}
            checked={ticked}
            onChange={(event) => onTick(event.currentTarget.checked)}
            className="size-4 accent-[var(--color-brand)] disabled:opacity-40"
          />
        </label>
      ) : (
        <span className="hidden lg:block" />
      )}
      <div className="min-w-0 flex-1">
        <Link
          href={`/dashboard/marketplace/claims/${claim.batchId}`}
          className="font-semibold break-words text-white after:absolute after:inset-0"
        >
          {claim.buyerName}
        </Link>
        <p className="text-xs text-[var(--color-muted)] lg:hidden">
          {wins > 1 && `${wins} wins, `}
          {claim.product}
        </p>
        {toOrder > 0 && (
          <p
            className={`text-xs lg:hidden ${late ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
          >
            {card ?? by}
          </p>
        )}
      </div>
      <span className="hidden min-w-0 break-words lg:block">{claim.product}</span>
      <span className="hidden text-right tabular-nums lg:block">{wins}</span>
      <span className="hidden text-right tabular-nums lg:block">{money(claim.feeCents)}</span>
      <span
        className={`max-w-24 text-right text-xs lg:max-w-none lg:text-left lg:text-sm ${feeTone}`}
      >
        <span className="block tabular-nums lg:hidden">{money(claim.feeCents)}</span>
        {feeWord}
      </span>
      <span className={`hidden lg:block ${late && toOrder > 0 ? "text-[var(--color-warn)]" : ""}`}>
        {toOrder > 0 && (card ?? by.replace("Order by ", ""))}
      </span>
      <Chevron className="text-[var(--color-muted)]" />
    </li>
  );
}
