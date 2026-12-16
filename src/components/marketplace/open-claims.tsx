"use client";

import Link from "next/link";
import { useState } from "react";
import { FeeBadge } from "@/components/marketplace/claim-status";
import { ClaimsExport } from "@/components/marketplace/claims-export";
import { Status } from "@/components/ui/status";
import { PANEL, SECTION_BAR, SECTION_TITLE } from "@/components/ui/styles";
import { plural } from "@/lib/format";
import { MAX_EXPORT_CLAIMS } from "@/lib/marketplace/claim-export";
import { winsLine } from "@/lib/marketplace/claim-lines";
import { timeUntil } from "@/lib/marketplace/deadline";
import { marketSiteLabel } from "@/lib/marketplace/listing-input";
import type { OpenClaim } from "@/lib/marketplace/open-claims";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * Everyone waiting on a seller to order for them, on the Selling tab, with a tick box each: the
 * ticked ones' checkout details come as one file for the seller's bot, where a claim's own page
 * exports only that claim.
 *
 * TWO GESTURES on a row, as on the admin member list: the name opens the claim, where the fee is
 * confirmed and the order marked; the box puts it in the export.
 *
 * A list and a file per retailer, like every other profile export: the file is what gets loaded
 * into a bot, and the retailers run on different ones.
 */
export function OpenClaims({
  claims,
  nowIso,
}: {
  claims: OpenClaim[];
  /** The server's "now", so a deadline reads the same on both sides of hydration. */
  nowIso: string;
}) {
  if (claims.length === 0) return null;
  const now = new Date(nowIso);
  const wins = claims.reduce((sum, claim) => sum + claim.wins, 0);
  const buyers = new Set(claims.map((claim) => claim.buyerId)).size;
  // In the order they first appear, so the retailer with the soonest deadline is on top.
  const sites = [...new Set(claims.map((claim) => claim.siteKey))];

  return (
    <section id="open-claims" className="mt-8 scroll-mt-6">
      <h2 className={`${SECTION_TITLE} mb-2`}>
        <span aria-hidden className={SECTION_BAR} />
        Open claims
      </h2>
      <p className="max-w-3xl text-xs text-[var(--color-muted)]">
        <span className="font-semibold text-white tabular-nums">{wins}</span> {plural(wins, "win")}{" "}
        from <span className="font-semibold text-white tabular-nums">{buyers}</span>{" "}
        {plural(buyers, "buyer")} waiting for you to order. Tick who you&rsquo;re checking out for
        and export them together. Anyone who&rsquo;s paid and still in time starts ticked.
        {sites.length > 1 && " Each retailer is its own file."}
      </p>
      <div className="mt-3 space-y-3">
        {sites.map((siteKey) => (
          <SiteClaims
            key={siteKey}
            siteKey={siteKey}
            claims={claims.filter((claim) => claim.siteKey === siteKey)}
            now={now}
          />
        ))}
      </div>
    </section>
  );
}

function SiteClaims({ siteKey, claims, now }: { siteKey: string; claims: OpenClaim[]; now: Date }) {
  // Only what the seller has ticked or unticked themselves. Anyone else follows `ready`, so a fee
  // marked paid while the page is open still ticks its claim.
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  const exportable = claims.filter((claim) => claim.profiles > 0);
  const isTicked = (claim: OpenClaim) =>
    claim.profiles > 0 && (picked[claim.batchId] ?? claim.ready);
  const ticked = exportable.filter(isTicked);
  const allTicked = ticked.length > 0 && ticked.length === exportable.length;
  const profiles = ticked.reduce((sum, claim) => sum + claim.profiles, 0);
  const tooMany = ticked.length > MAX_EXPORT_CLAIMS;
  const unpaid = ticked.filter((claim) => claim.fee !== "paid");
  // Select all reaches these too, and one is usually an order nobody marked.
  const passed = ticked.filter((claim) => claim.deadline <= now);

  return (
    <div className={`${PANEL} overflow-hidden`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 border-b border-[var(--color-edge)] px-4 py-1.5 sm:px-5 sm:py-3">
        <h3 className="text-sm font-semibold text-white">{marketSiteLabel(siteKey)}</h3>
        {exportable.length > 1 && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs text-[var(--color-muted)] sm:min-h-0">
            <input
              type="checkbox"
              checked={allTicked}
              ref={(box) => {
                if (box) box.indeterminate = ticked.length > 0 && !allTicked;
              }}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                setPicked(Object.fromEntries(exportable.map((claim) => [claim.batchId, on])));
              }}
              className="size-4 accent-[var(--color-brand)]"
            />
            Select all
          </label>
        )}
      </div>

      {/* Seven buyers fit without scrolling, on a phone too; a long list keeps the button in reach. */}
      <ul className="max-h-[min(44rem,calc(100vh-8rem))] divide-y divide-[var(--color-edge)] overflow-y-auto overscroll-contain">
        {claims.map((claim) => (
          <li
            key={claim.batchId}
            className={`flex items-stretch ${isTicked(claim) ? "bg-[var(--color-brand)]/5" : ""}`}
          >
            {/* Its own 44px box outside the link, so ticking never navigates. */}
            <label className="flex min-w-11 shrink-0 cursor-pointer items-center justify-center pl-2 has-disabled:cursor-not-allowed sm:pl-3">
              <input
                type="checkbox"
                disabled={claim.profiles === 0}
                checked={isTicked(claim)}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  setPicked((before) => ({ ...before, [claim.batchId]: on }));
                }}
                aria-label={`Export ${claim.buyerName}: ${claim.product}`}
                className="size-4 accent-[var(--color-brand)] disabled:opacity-40"
              />
            </label>
            <Link
              href={`/dashboard/marketplace/claims/${claim.batchId}`}
              className="group flex min-w-0 flex-1 items-center gap-4 py-3 pr-4 pl-1 transition-colors hover:bg-[var(--color-elevated)]/40 sm:pr-5"
            >
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-white">
                  {claim.buyerName}
                  {claim.buyerUsername.toLowerCase() !== claim.buyerName.toLowerCase() && (
                    <span className="text-xs font-normal text-[var(--color-muted)]">
                      @{claim.buyerUsername}
                    </span>
                  )}
                  <FeeBadge paid={claim.fee === "paid"} sent={claim.fee === "sent"} />
                  {claim.profiles === 0 && <Status tone="neutral">Card erased</Status>}
                </p>
                <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                  {claim.product} · {winsLine(claim.wins, claim.qty)} ·{" "}
                  {claim.profiles === 0 ? (
                    "not ordered within 14 days, so they’d have to pick a card again"
                  ) : (
                    <CheckOutBy deadline={claim.deadline} now={now} />
                  )}
                  {claim.profiles > 0 && claim.profiles < claim.wins && (
                    <> · {claim.wins - claim.profiles} without a card</>
                  )}
                </p>
              </div>
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-4 shrink-0 text-[var(--color-muted)] transition-[color,transform] duration-200 group-hover:text-[var(--color-fg)] motion-safe:group-hover:translate-x-0.5"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </Link>
          </li>
        ))}
      </ul>

      <div className="flex flex-col items-start gap-x-3 gap-y-2 border-t border-[var(--color-edge)] px-4 py-3 sm:flex-row sm:items-center sm:px-5">
        <ClaimsExport
          siteKey={siteKey}
          batchIds={tooMany ? [] : ticked.map((claim) => claim.batchId)}
          profiles={tooMany ? 0 : profiles}
        />
        <p className="min-w-0 text-xs text-[var(--color-muted)] sm:flex-1">
          {tooMany
            ? `${ticked.length} claims are ticked. Pick ${MAX_EXPORT_CLAIMS} or fewer at a time.`
            : profiles === 0
              ? "Nobody’s ticked yet."
              : "One profile per win, named after the buyer’s username. Every export is logged."}
          {unpaid.length > 0 && !tooMany && (
            <span className="block text-[var(--color-warn)]">
              {unpaid.length === 1
                ? `${unpaid[0].buyerName}’s fee isn’t marked paid yet.`
                : `${unpaid.length} of these fees aren’t marked paid yet.`}
            </span>
          )}
          {passed.length > 0 && !tooMany && (
            <span className="block text-[var(--color-warn)]">
              {passed.length === 1
                ? `${passed[0].buyerName}’s deadline has passed. If you’ve already ordered it, mark it on the claim.`
                : `${passed.length} of these are past their deadline. If you’ve already ordered them, mark them on the claim.`}
            </span>
          )}
        </p>
      </div>
    </div>
  );
}

/** "check out by Fri, Dec 18, 9:00 PM CT · in 2 days", warn-coloured in its last hour and after. */
function CheckOutBy({ deadline, now }: { deadline: Date; now: Date }) {
  const left = timeUntil(deadline, now);
  const soon = deadline.getTime() - now.getTime() < 3_600_000;
  return (
    <>
      check out by {raffleTimeLabel(deadline)}
      <span className={soon ? "text-[var(--color-warn)]" : ""}>
        {" "}
        · <span className="whitespace-nowrap">{left ?? "passed"}</span>
      </span>
    </>
  );
}
