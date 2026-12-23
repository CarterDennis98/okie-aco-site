"use client";

import Link from "next/link";
import { useState } from "react";
import { ProductImage } from "@/components/products/product-image";
import type { PickProfile } from "@/components/products/profile-picks";
import { usePicks } from "@/components/products/use-picks";
import { RaffleForm } from "@/components/raffles/raffle-form";
import { RafflePanel } from "@/components/raffles/raffle-panel";
import { Chevron } from "@/components/ui/chevron";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { SidePanel } from "@/components/ui/side-panel";
import {
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  LIST,
  LIST_PAD,
  LIST_ROW,
  LIST_ROW_OFF,
  LIST_ROW_ON,
  SECTION_TITLE,
} from "@/components/ui/styles";
import { Switch } from "@/components/ui/switch";
import type { CatalogProduct } from "@/db/queries/products";
import type { RaffleCount } from "@/db/queries/raffles";
import { money } from "@/lib/money";
import { runsOn } from "@/lib/products/pick-draft";
import { saveRaffleEntry } from "@/lib/raffles/actions";
import { enteredWith, type EntryChoice, type RaffleView } from "@/lib/raffles/entries";
import { profilesHref } from "@/lib/vault/profile-tabs";

/**
 * Target's raffles, and which the member is entered in. Works as the products do: a switch enters
 * every profile they hold there, raffle-only ones included, and the row opens the raffle's panel.
 *
 * Once entries are due a raffle moves under "Closed", where a member still sees the ones they
 * entered and can withdraw. An admin sees them all: each stays in the exports until it's deleted.
 */

type Panel = { kind: "add" } | { kind: "raffle" | "edit"; id: string };

const EVERY_PROFILE: EntryChoice = { all: true, profileIds: [] };

/** Closed raffles listed before the rest are asked for. */
const FIRST_CLOSED = 10;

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
  /** The open ones, soonest due first, then the closed ones, latest first. */
  raffles: RaffleView[];
  /** The member's full profiles, then their raffle-only ones. */
  profiles: PickProfile[];
  initialEntries: Record<string, EntryChoice>;
  admin: boolean;
  counts: Record<string, RaffleCount> | null;
  /** Target's products, for an admin to raffle one of. */
  products: CatalogProduct[];
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [allClosed, setAllClosed] = useState(false);
  const close = () => setPanel(null);
  const { picks: entries, saving, errors, put, save } = usePicks(initialEntries);

  const open = raffles.filter((r) => r.phase !== "closed");
  const closed = raffles.filter((r) => r.phase === "closed" && (admin || entries[r.id]));
  const shownClosed = allClosed ? closed : closed.slice(0, FIRST_CLOSED);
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
  const row = (raffle: RaffleView) => (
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
      <PageTabs title="Raffles" tabs={tabs} action={add} />
      {add && <div className="mt-5 sm:hidden">{add}</div>}

      {open.length > 0 && (active.length === 0 || !hasFull) && (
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

      {open.length > 0 ? (
        <div className="mt-2">
          <ul className={LIST}>{open.map(row)}</ul>
        </div>
      ) : (
        <p className="py-20 text-center text-xl font-bold tracking-tight text-white">
          No raffles are open
        </p>
      )}
      {/* Only with a full profile: a raffle-only one's win is checked out with it. */}
      {open.length > 0 && hasFull && (
        <Link
          href={profilesHref({ site: "target" })}
          data-tip="Enter Target accounts that have no address or card saved. A win is checked out with one of your full profiles."
          className="mt-3 inline-flex min-h-11 items-center text-sm text-[var(--color-muted)] underline decoration-[var(--color-edge-strong)] underline-offset-2 hover:text-white"
        >
          Add raffle-only profiles
        </Link>
      )}

      {closed.length > 0 && (
        <section className="mt-12">
          <h2 className={SECTION_TITLE}>Closed</h2>
          <ul className={LIST}>{shownClosed.map(row)}</ul>
          {shownClosed.length < closed.length && (
            <button
              type="button"
              onClick={() => setAllClosed(true)}
              className={`${BUTTON_OUTLINE_SM} mt-4 min-h-11 sm:min-h-9`}
            >
              Show all {closed.length} closed raffles
            </button>
          )}
        </section>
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
  raffle: RaffleView;
  entry: EntryChoice | undefined;
  profiles: PickProfile[];
  open: boolean;
  saving: boolean;
  error: string | undefined;
  onSwitch: () => void;
  onOpen: () => void;
}) {
  const closed = raffle.phase === "closed";
  return (
    <li>
      <div
        className={`${LIST_ROW} min-h-[4.75rem] py-3 sm:gap-x-4 ${open ? LIST_ROW_ON : LIST_ROW_OFF}`}
      >
        {/* Over the row's own button, which covers the rest of it. */}
        {!closed && (
          <span className="relative z-10 -mx-1 lg:mx-0">
            <Switch
              on={Boolean(entry)}
              disabled={saving}
              label={`Enter the ${raffle.name} raffle`}
              onChange={onSwitch}
            />
          </span>
        )}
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
            <span>
              {closed
                ? `Closed ${raffle.dueDay}`
                : `${raffle.phase === "upcoming" ? `Starts ${raffle.startsDay}. ` : ""}Enter by ${raffle.dueLabel}`}
            </span>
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
