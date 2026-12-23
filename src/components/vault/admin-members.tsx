"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { SiteLogo } from "@/components/site-logo";
import { Chevron } from "@/components/ui/chevron";
import { ShowMoreList } from "@/components/ui/show-more-list";
import {
  BUTTON_OUTLINE_SM,
  COUNT_WARN,
  LIST_HEAD,
  LIST_ROW,
  LIST_ROW_OFF,
  LIST_ROW_ON,
  TILE,
  TILE_LOGO,
  TILE_OFF,
  TILE_ON,
} from "@/components/ui/styles";
import { Tick } from "@/components/ui/tick";
import { SearchFilter } from "@/components/ui/url-filters";
import { DownloadButton, type DownloadSource } from "@/components/vault/admin-download";
import { MoveProfiles, type RunnerOption } from "@/components/vault/admin-move";
import { plural } from "@/lib/format";
import type { RosterRow } from "@/lib/vault/roster";

/**
 * Everyone with profiles on one retailer: what each has running, and what they need to fix.
 * Opening one shows their profiles; ticking several downloads or moves them together.
 */

const COLUMNS =
  "lg:grid lg:grid-cols-[1rem_minmax(10rem,1.2fr)_minmax(8rem,.8fr)_minmax(16rem,2.4fr)_1rem] lg:gap-x-6";
const COLUMNS_WITH_RUNNER =
  "lg:grid lg:grid-cols-[1rem_minmax(10rem,1.2fr)_minmax(8rem,.8fr)_minmax(16rem,2.4fr)_minmax(8rem,1fr)_1rem] lg:gap-x-6";

export function MembersView({
  siteKey,
  tiles,
  fixing,
  rows,
  searched,
  memberHref,
  search,
  source,
  runnerNames,
  move,
  notice,
  beside,
}: {
  siteKey: string;
  tiles: { key: string; href: string; logo: string | null }[];
  /** How many members have something to fix, and the address that shows only them, or stops. */
  fixing: { count: number; on: boolean; href: string };
  rows: RosterRow[];
  /** Whether something was typed or picked, so an empty list says nothing matches. */
  searched: boolean;
  /** One member's own page, but for their id. */
  memberHref: string;
  /** Goes along to their page when it's what found their profiles. */
  search: string | null;
  source: DownloadSource;
  /** Named where the list mixes runners. */
  runnerNames: Record<string, string> | null;
  /** Full admins: who profiles can go to, and whose share of them moves. */
  move: { runners: RunnerOption[]; from: string } | null;
  notice: ReactNode;
  /** Whose profiles they are. */
  beside: ReactNode;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState(false);
  const [moved, setMoved] = useState<string | null>(null);
  // From the rows here now, so one who has left the list isn't still counted.
  const ticked = rows.filter((row) => picked.has(row.id)).map((row) => row.id);
  const columns = runnerNames ? COLUMNS_WITH_RUNNER : COLUMNS;

  return (
    <>
      <nav
        aria-label="Retailer"
        className="-mx-5 mt-5 flex gap-2 overflow-x-auto px-5 py-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0"
      >
        {tiles.map((tile) => (
          <Link
            key={tile.key}
            href={tile.href}
            scroll={false}
            aria-current={tile.key === siteKey ? "page" : undefined}
            className={`${TILE} ${tile.key === siteKey ? TILE_ON : TILE_OFF}`}
          >
            <SiteLogo site={tile.key} logo={tile.logo} height={TILE_LOGO} />
          </Link>
        ))}
      </nav>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <SearchFilter label="Search name, email, city or phone" className="sm:w-72" />
        {(fixing.count > 0 || fixing.on) && (
          <Link
            href={fixing.href}
            scroll={false}
            aria-current={fixing.on ? "true" : undefined}
            className={`inline-flex min-h-11 items-center gap-2 rounded-control border px-4 text-sm font-semibold whitespace-nowrap transition-colors sm:min-h-10 ${fixing.on ? TILE_ON : TILE_OFF}`}
          >
            Needs fixing
            {fixing.count > 0 && <span className={COUNT_WARN}>{fixing.count}</span>}
          </Link>
        )}
        <div className="flex flex-1 items-center gap-2 sm:ml-auto sm:flex-none">
          {beside}
          <DownloadButton source={source} />
        </div>
      </div>
      {notice}
      {moved && (
        <p role="status" className="mt-4 text-sm">
          {moved}
        </p>
      )}

      {rows.length === 0 ? (
        <p role="status" className="py-14 text-center text-sm text-[var(--color-muted)]">
          {searched ? "No members match" : "No profiles yet"}
        </p>
      ) : (
        <section>
          <ShowMoreList
            head={
              <div className={`flex min-h-13 gap-x-3 ${LIST_HEAD} ${columns}`}>
                <Tick
                  label="Select all"
                  checked={ticked.length === rows.length}
                  some={ticked.length > 0 && ticked.length < rows.length}
                  onChange={(on) => {
                    setMoved(null);
                    setPicked(new Set(on ? rows.map((row) => row.id) : []));
                  }}
                />
                {ticked.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 lg:col-span-4">
                    <span role="status" className="mr-2 text-sm text-white tabular-nums">
                      {ticked.length} selected
                    </span>
                    <DownloadButton source={source} members={ticked} small />
                    {move && (
                      <button
                        type="button"
                        onClick={() => setMoving(true)}
                        className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
                      >
                        Move
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <span className="lg:hidden">Select all</span>
                    <span className="hidden lg:block">Member</span>
                    <span className="hidden lg:block">Profiles on</span>
                    <span className="hidden lg:block">Needs fixing</span>
                    {runnerNames && <span className="hidden lg:block">Runner</span>}
                  </>
                )}
              </div>
            }
            // Another list starts from its top.
            key={`${siteKey} ${search} ${fixing.on}`}
            first={25}
            step={50}
            label="Show more"
            rows={rows.map((row) => {
              const on = picked.has(row.id);
              const running =
                row.on === row.profiles ? `${row.on}` : `${row.on} of ${row.profiles}`;
              const raffles = row.raffleOnly > 0 && `${row.raffleOnly} raffle-only`;
              return (
                <li
                  key={row.id}
                  className={`${LIST_ROW} ${on ? LIST_ROW_ON : LIST_ROW_OFF} min-h-[4.5rem] py-2 lg:min-h-13 lg:py-1 ${columns}`}
                >
                  <Tick
                    label={`Select ${row.name}`}
                    checked={on}
                    onChange={(now) => {
                      setMoved(null);
                      const next = new Set(picked);
                      if (now) next.add(row.id);
                      else next.delete(row.id);
                      setPicked(next);
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <Link
                      href={
                        memberHref +
                        encodeURIComponent(row.id) +
                        (search && row.found ? `&q=${encodeURIComponent(search)}` : "")
                      }
                      className="font-semibold break-words text-white after:absolute after:inset-0"
                    >
                      {row.name}
                    </Link>
                    <p className="text-xs text-[var(--color-muted)] lg:hidden">
                      {running} {plural(row.profiles, "profile")}
                      {raffles && `, ${raffles}`}
                      {row.problems && (
                        <span className="block text-[var(--color-warn)]">{row.problems}</span>
                      )}
                    </p>
                  </div>
                  <span className="hidden tabular-nums lg:block">
                    {running}
                    {raffles && (
                      <span className="block text-xs text-[var(--color-muted)]">{raffles}</span>
                    )}
                  </span>
                  <span className="hidden min-w-0 text-[var(--color-warn)] lg:block">
                    {row.problems}
                  </span>
                  {runnerNames && (
                    <span className="hidden min-w-0 break-words lg:block">
                      {named(row.runners, runnerNames)}
                    </span>
                  )}
                  <Chevron className="text-[var(--color-muted)]" />
                </li>
              );
            })}
          />
        </section>
      )}

      {moving && move && (
        <MoveProfiles
          title={`Move ${ticked.length} ${plural(ticked.length, "member")}`}
          siteKey={siteKey}
          logo={source.logo}
          runners={move.runners}
          which={[["from", move.from], ...ticked.map((id): [string, string] => ["memberId", id])]}
          onMoved={(message) => {
            setMoved(message);
            setPicked(new Set());
            setMoving(false);
          }}
          onClose={() => setMoving(false)}
        />
      )}
    </>
  );
}

/** "You, chess": the viewer first, where a member is split between runners. */
function named(ids: string[], names: Record<string, string>): string {
  return ids
    .map((id) => names[id] ?? id)
    .sort((a, b) => +(b === "You") - +(a === "You"))
    .join(", ");
}
