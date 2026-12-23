"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ProductImage } from "@/components/products/product-image";
import type { PickProfile } from "@/components/products/profile-picks";
import { usePicks } from "@/components/products/use-picks";
import { RaffleForm } from "@/components/raffles/raffle-form";
import { RafflePanel } from "@/components/raffles/raffle-panel";
import { Chevron } from "@/components/ui/chevron";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { SidePanel } from "@/components/ui/side-panel";
import {
  BUTTON_PRIMARY,
  FIELD,
  LIST,
  LIST_PAD,
  LIST_ROW,
  LIST_ROW_OFF,
  LIST_ROW_ON,
} from "@/components/ui/styles";
import { Switch } from "@/components/ui/switch";
import { useQuery } from "@/components/ui/use-query";
import type { CatalogProduct } from "@/db/queries/products";
import type { RaffleCount, RaffleRow } from "@/db/queries/raffles";
import { money } from "@/lib/money";
import { runsOn } from "@/lib/products/pick-draft";
import { matchesSearch, SEARCHABLE, searchTerms } from "@/lib/products/sets";
import { saveRaffleEntry } from "@/lib/raffles/actions";
import { enteredWith, type EntryChoice } from "@/lib/raffles/entries";
import { profilesHref } from "@/lib/vault/profile-tabs";

/**
 * Target's raffles, and which the member is entered in. Works as the products do: a switch enters
 * every profile they hold there, raffle-only ones included, and the row opens the raffle's panel.
 *
 * Every raffle listed is active: members come and go as they like until an admin takes it down.
 */

type Panel = { kind: "add" } | { kind: "raffle" | "edit"; id: string };

const EVERY_PROFILE: EntryChoice = { all: true, profileIds: [] };

export function RafflesView({
  tabs,
  raffles,
  profiles,
  initialEntries,
  admin,
  counts,
  products,
}: {
  tabs: PageTab[];
  /** Newest first. */
  raffles: RaffleRow[];
  /** The member's full profiles, then their raffle-only ones. */
  profiles: PickProfile[];
  initialEntries: Record<string, EntryChoice>;
  admin: boolean;
  counts: Record<string, RaffleCount> | null;
  /** Target's products, for an admin to raffle one of. */
  products: CatalogProduct[];
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);
  const { picks: entries, saving, errors, put, save } = usePicks(initialEntries);

  const [query, setQuery] = useQuery();
  const terms = useMemo(() => searchTerms(query), [query]);
  const shown = raffles.filter((r) => matchesSearch({ ...r, setName: r.setName ?? "" }, terms));
  const active = profiles.filter((p) => p.active);
  const hasFull = profiles.some((p) => !p.raffleOnly);
  const opened = panel && "id" in panel ? raffles.find((r) => r.id === panel.id) : undefined;

  const add = admin && (
    <button
      type="button"
      onClick={() => setPanel({ kind: "add" })}
      className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-10`}
    >
      Add raffle
    </button>
  );
  const row = (raffle: RaffleRow) => (
    <RaffleRow
      key={raffle.id}
      raffle={raffle}
      entry={entries[raffle.id]}
      profiles={profiles}
      open={opened === raffle}
      saving={saving.has(raffle.id)}
      error={errors[raffle.id]}
      onSwitch={() => {
        const next = entries[raffle.id] ? null : EVERY_PROFILE;
        save([raffle.id], next, () =>
          saveRaffleEntry({ raffleId: raffle.id, mode: next ? "all" : "off" }),
        );
      }}
      onOpen={() => setPanel({ kind: "raffle", id: raffle.id })}
    />
  );

  return (
    <>
      <PageTabs title="Active Raffles" tabs={tabs} action={add} />
      {add && <div className="mt-5 sm:hidden">{add}</div>}

      {raffles.length > 0 && (active.length === 0 || !hasFull) && (
        <p className="mt-5 text-sm text-[var(--color-warn)]">
          {active.length === 0
            ? "You can’t be entered until you "
            : "If one of your raffle-only profiles wins, we can’t check it out until you "}
          <Link href={profilesHref({ site: "target" })} className="underline underline-offset-2">
            {hasFull ? "turn on a Target profile" : "add a full Target profile"}
          </Link>
          .
        </p>
      )}

      <div className="mt-2 flex flex-wrap-reverse items-center justify-between gap-x-6 empty:hidden">
        {/* Only with a full profile: a raffle-only one's win is checked out with it. */}
        {raffles.length > 0 && hasFull && (
          <Link
            href={profilesHref({ site: "target" })}
            data-tip="Enter Target accounts that have no address or card saved. A win is checked out with one of your full profiles."
            className="inline-flex min-h-11 items-center text-sm text-[var(--color-muted)] underline decoration-[var(--color-edge-strong)] underline-offset-2 hover:text-white"
          >
            Add raffle-only profiles
          </Link>
        )}
        {(raffles.length >= SEARCHABLE || terms.length > 0) && (
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search"
            aria-label="Search raffles"
            className={`${FIELD} mt-3 min-h-11 w-full sm:mt-0 sm:min-h-0 sm:w-72`}
          />
        )}
      </div>

      {raffles.length === 0 ? (
        <p className="py-20 text-center text-xl font-bold tracking-tight text-white">
          No active raffles
        </p>
      ) : shown.length === 0 ? (
        <p role="status" className="py-14 text-center text-sm text-[var(--color-muted)]">
          Nothing matches “{query.trim()}”
        </p>
      ) : (
        <ul className={`${LIST} mt-2`}>{shown.map(row)}</ul>
      )}

      {panel?.kind === "add" && (
        <SidePanel title="Add raffle" onClose={close}>
          <RaffleForm raffle={null} products={products} onDone={close} />
        </SidePanel>
      )}
      {opened && panel?.kind === "raffle" && (
        <RafflePanel
          key={opened.id}
          raffle={opened}
          profiles={active}
          entry={entries[opened.id]}
          count={counts?.[opened.id] ?? null}
          onEdit={admin ? () => setPanel({ kind: "edit", id: opened.id }) : undefined}
          onSaved={(entry) => put([opened.id], () => entry)}
          onClose={close}
        />
      )}
      {opened && panel?.kind === "edit" && (
        <SidePanel title="Edit raffle" onClose={close}>
          <RaffleForm
            raffle={opened}
            products={products}
            entries={counts?.[opened.id]?.entries ?? 0}
            onDone={close}
          />
        </SidePanel>
      )}
    </>
  );
}

function RaffleRow({
  raffle,
  entry,
  profiles,
  open,
  saving,
  error,
  onSwitch,
  onOpen,
}: {
  raffle: RaffleRow;
  entry: EntryChoice | undefined;
  profiles: PickProfile[];
  open: boolean;
  saving: boolean;
  error: string | undefined;
  onSwitch: () => void;
  onOpen: () => void;
}) {
  return (
    <li>
      <div
        className={`${LIST_ROW} min-h-[4.75rem] py-3 sm:gap-x-4 ${open ? LIST_ROW_ON : LIST_ROW_OFF}`}
      >
        {/* Over the row's own button, which covers the rest of it. */}
        <span className="relative z-10 -mx-1 lg:mx-0">
          <Switch
            on={Boolean(entry)}
            disabled={saving}
            label={`Enter the ${raffle.name} raffle`}
            onChange={onSwitch}
          />
        </span>
        <ProductImage src={raffle.imageUrl} size="size-12 sm:size-14" />
        <span className="min-w-0 flex-1">
          {raffle.setName && (
            <span className="block text-xs [overflow-wrap:anywhere] text-[var(--color-muted)]">
              {raffle.setName}
            </span>
          )}
          <button
            type="button"
            onClick={onOpen}
            className="block max-w-full text-left font-semibold [overflow-wrap:anywhere] text-white after:absolute after:inset-0"
          >
            {raffle.name}
          </button>
          <span className="mt-0.5 flex flex-wrap gap-x-3.5 text-xs text-[var(--color-muted)]">
            {raffle.priceCents !== null && <span>{money(raffle.priceCents)}</span>}
            {raffle.pasFeeCents !== null && (
              <span>PAS fee {money(raffle.pasFeeCents)} if you win</span>
            )}
          </span>
        </span>
        {entry && (
          <span className="max-w-24 truncate text-right text-xs text-[var(--color-muted)] sm:max-w-56 sm:text-sm">
            <EnteredWith entry={entry} profiles={profiles} />
          </span>
        )}
        <Chevron className="text-[var(--color-muted)]" />
      </div>
      {error && (
        <p role="alert" className={`${LIST_PAD} py-2 text-sm text-[var(--color-warn)]`}>
          {error}
        </p>
      )}
    </li>
  );
}

/** "All 8 profiles", "2 of 8 profiles", or the one profile's name. */
function EnteredWith({ entry, profiles }: { entry: EntryChoice; profiles: PickProfile[] }) {
  const active = profiles.filter((p) => p.active);
  const names = enteredWith(entry, profiles)?.names ?? [];
  if (names.length === 0)
    return <span className="text-[var(--color-warn)]">No active profile</span>;
  return `${runsOn(names.length, active)}${active.length > 1 ? " profiles" : ""}`;
}
