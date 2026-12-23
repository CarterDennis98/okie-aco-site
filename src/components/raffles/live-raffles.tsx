"use client";

import Link from "next/link";
import { useState } from "react";
import { ProductImage, ProfileChoice, type PickProfile } from "@/components/products/pick-controls";
import { Switch } from "@/components/ui/switch";
import { DeleteRaffleButton, RaffleEditor } from "@/components/raffles/raffle-editor";
import { Status } from "@/components/ui/status";
import {
  BUTTON_DANGER_SM,
  BUTTON_OUTLINE_SM,
  BUTTON_QUIET,
  COUNT_NEUTRAL,
  PANEL,
  ROWS_TWO_UP,
  SECTION_TITLE,
} from "@/components/ui/styles";
import type { CatalogProduct } from "@/db/queries/products";
import type { RaffleCount } from "@/db/queries/raffles";
import { money } from "@/lib/money";
import { saveRaffleEntry } from "@/lib/raffles/actions";
import {
  enteredWith,
  withdrawFrom,
  type EntryChoice,
  type RaffleView,
} from "@/lib/raffles/entries";
import { profilesHref } from "@/lib/vault/profile-tabs";

/**
 * Live Raffles, at the top of Target Products: the raffles Target is running, what a win costs
 * in PAS where an admin listed it, and whether to be entered in each.
 *
 * Entering works exactly like switching a product on -- the switch saves the moment it's
 * flipped, every profile by default, "Only some" to narrow it -- and goes on working until
 * entries are due, before the raffle starts included. After that a raffle moves under "Past
 * raffles", folded away, where everyone can see what they entered and nothing can be added --
 * but an entry can still be withdrawn, whole or a profile at a time (Withdraw) -- until an
 * admin deletes it, which also takes its group out of the Shikari exports (see Raffle in
 * schema.prisma).
 *
 * The profiles offered are both kinds a member can enter with: their full Target profiles and
 * their raffle-only ones (VaultAccount.raffleOnly), which no product's list ever offers. "All
 * profiles" covers both.
 *
 * Full admins also list, edit and delete raffles here, and see how many members and profiles
 * each one enters.
 */

const allIn = (): EntryChoice => ({ all: true, profileIds: [] });

export function LiveRaffles({
  raffles,
  profiles,
  initialEntries,
  admin,
  counts,
  products,
}: {
  /** Every raffle listed: the open ones, then the closed ones ("Past raffles"). */
  raffles: RaffleView[];
  /** Their full profiles, then their raffle-only ones (`raffleOnly`). */
  profiles: PickProfile[];
  initialEntries: Record<string, EntryChoice>;
  admin: boolean;
  counts: Record<string, RaffleCount> | null;
  /** The products listed on Target Products, for an admin to raffle one of. */
  products: CatalogProduct[];
}) {
  const [entries, setEntries] = useState<Record<string, EntryChoice>>(initialEntries);
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const active = profiles.filter((p) => p.active);
  const choosable = active.length > 1;
  const open = raffles.filter((r) => r.phase !== "closed");
  const closed = raffles.filter((r) => r.phase === "closed");

  // Nothing to enter or look back on, and nobody to list one: no section at all.
  if (!admin && raffles.length === 0) return null;

  /** Saves `next` for a raffle: null withdraws. Optimistic, undone on refusal. */
  async function save(raffleId: string, next: EntryChoice | null) {
    const before = entries[raffleId];
    setEntries((current) => {
      const copy = { ...current };
      if (next) copy[raffleId] = next;
      else delete copy[raffleId];
      return copy;
    });
    setErrors((current) => {
      const copy = { ...current };
      delete copy[raffleId];
      return copy;
    });
    setSaving((current) => new Set([...current, raffleId]));

    const result = await saveRaffleEntry({
      raffleId,
      mode: next === null ? "off" : next.all ? "all" : "some",
      profileIds: next && !next.all ? next.profileIds : [],
    }).catch(() => ({ ok: false as const, error: "That didn't save. Check your connection." }));

    setSaving((current) => new Set([...current].filter((id) => id !== raffleId)));
    if (!result.ok) {
      setEntries((current) => {
        const copy = { ...current };
        if (before) copy[raffleId] = before;
        else delete copy[raffleId];
        return copy;
      });
      setErrors((current) => ({ ...current, [raffleId]: result.error }));
    }
  }

  const entered = open.filter((r) => entries[r.id]).length;
  const raffleOnly = profiles.some((p) => p.raffleOnly);
  // A full profile on file, switched on or not: what it takes to add a raffle-only one.
  const hasFull = profiles.some((p) => !p.raffleOnly);

  return (
    <section aria-labelledby="live-raffles" className="mt-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="live-raffles" className={SECTION_TITLE}>
          Live Raffles
        </h2>
        {admin && <RaffleEditor raffle={null} products={products} />}
      </div>
      <p className="mb-3 max-w-2xl text-sm text-[var(--color-muted)]">
        {open.length === 0
          ? "No raffles are taking entries right now."
          : `Target draws the winners. Switch one on to be entered with your Target profiles${raffleOnly ? ", raffle-only ones included," : ","} all of them or only some — you can change it until entries are due, and withdraw at any time. You're entered in ${entered} of ${open.length}.`}
      </p>
      {/* How to enter more accounts than they have profiles for, said where it's wanted -- and
          only until they have one, after which the line above says they're included. Only to a
          member with a full profile: a raffle-only one's win is checked out with one, so it
          takes one to add. */}
      {open.length > 0 && !raffleOnly && hasFull && (
        <p className="-mt-1 mb-3 max-w-2xl text-xs text-[var(--color-muted)]">
          Got Target accounts with no address or card on file? Add them as{" "}
          <Link href={profilesHref({ site: "target" })} className="underline underline-offset-2">
            raffle-only profiles
          </Link>{" "}
          to enter them too. If one wins, we check out with one of your full profiles.
        </p>
      )}

      {open.length > 0 && (
        <ul className={`${PANEL} ${ROWS_TWO_UP} overflow-hidden`}>
          {open.map((raffle) => {
            const entry = entries[raffle.id];
            const busy = saving.has(raffle.id);
            const count = counts?.[raffle.id];
            return (
              // The switch first, centred on the row, as on a product.
              <li key={raffle.id} className="flex items-center gap-4 px-4 py-3">
                <Switch
                  on={Boolean(entry)}
                  disabled={busy}
                  label={`Enter me in the ${raffle.name} raffle`}
                  onChange={() => save(raffle.id, entry ? null : allIn())}
                />
                <ProductImage src={raffle.imageUrl} />
                <div className="min-w-0 flex-1">
                  <RaffleTitle raffle={raffle} />
                  <div className="mt-0.5 text-xs text-[var(--color-muted)]">
                    <When raffle={raffle} />
                    <WinFee raffle={raffle} />
                    <p>
                      SKU <span className="tabular-nums">{raffle.sku}</span>
                    </p>
                    {count && <Counted count={count} />}
                  </div>

                  {entry && choosable && (
                    <ProfileChoice
                      productName={raffle.name}
                      choice={entry}
                      profiles={active}
                      disabled={busy}
                      onChange={(next) => save(raffle.id, next)}
                    />
                  )}

                  {errors[raffle.id] && (
                    <p role="alert" className="mt-1.5 text-xs text-[var(--color-warn)]">
                      {errors[raffle.id]}
                    </p>
                  )}

                  {/* Boxed buttons, so no negative margin: their edges line up with the text
                      above, as on a product. */}
                  {admin && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <RaffleEditor raffle={raffle} products={products} />
                      <DeleteRaffleButton raffleId={raffle.id} entries={count?.entries ?? 0} />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {closed.length > 0 && (
        <PastRaffles
          raffles={closed}
          entries={entries}
          profiles={profiles}
          admin={admin}
          counts={counts}
          products={products}
          saving={saving}
          errors={errors}
          onSave={save}
        />
      )}
    </section>
  );
}

/**
 * Past raffles: the ones whose entries are due, folded under one line that's closed until
 * opened -- the line says how many there are, and how many you're entered in, so it rarely
 * needs opening. Inside, each one's due date and what you entered with. Nothing can be added
 * any more; what's entered can still be withdrawn (Withdraw). An admin also gets each one's
 * counts, Edit (a later due date opens it again) and Delete, which takes it off this list and
 * its group out of Shikari exports.
 */
function PastRaffles({
  raffles,
  entries,
  profiles,
  admin,
  counts,
  products,
  saving,
  errors,
  onSave,
}: {
  raffles: RaffleView[];
  entries: Record<string, EntryChoice>;
  profiles: PickProfile[];
  admin: boolean;
  counts: Record<string, RaffleCount> | null;
  products: CatalogProduct[];
  saving: Set<string>;
  errors: Record<string, string>;
  onSave: (raffleId: string, next: EntryChoice | null) => void;
}) {
  const entered = raffles.filter((r) => entries[r.id]).length;
  const active = profiles.filter((p) => p.active);
  return (
    <details className={`${PANEL} group mt-3 px-4 py-2`}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm text-[var(--color-muted)] hover:text-[var(--color-fg)] [&::-webkit-details-marker]:hidden">
        <svg
          aria-hidden
          viewBox="0 0 20 20"
          className="size-4 shrink-0 transition-transform group-open:rotate-90"
        >
          <path
            d="M7.5 4.5 13 10l-5.5 5.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
          Past raffles {/* A small count, so one of the few pills left. */}
          <span className={COUNT_NEUTRAL}>{raffles.length}</span>
          {entered > 0 && (
            <span className="text-xs">
              · you&rsquo;re entered in {entered === raffles.length ? "all" : entered}
            </span>
          )}
        </span>
      </summary>
      <p className="mt-1 text-xs text-[var(--color-muted)]">
        {admin
          ? "Entries are closed on these. Each stays in Shikari exports until you delete it, and a later due date opens it again. Members can still withdraw, which takes their tasks out at the next export."
          : "Entries are closed on these, so nothing can be added. You can still withdraw an entry, or some of its profiles."}
      </p>
      <ul className="mt-1 divide-y divide-[var(--color-edge)]">
        {raffles.map((raffle) => {
          const count = counts?.[raffle.id];
          const entry = entries[raffle.id];
          return (
            <li key={raffle.id} className="py-2.5 text-sm">
              <RaffleTitle raffle={raffle} />
              <div className="mt-0.5 text-xs text-[var(--color-muted)]">
                <p>
                  Entries were due {raffle.dueLabel} · SKU{" "}
                  <span className="tabular-nums">{raffle.sku}</span>
                </p>
                {/* Still shown once entries close: winners are billed after the draw. */}
                <WinFee raffle={raffle} />
                <EnteredWith mine={enteredWith(entry, profiles)} />
                {count && <Counted count={count} />}
              </div>
              {entry && (
                <Withdraw
                  raffle={raffle}
                  entry={entry}
                  profiles={active}
                  busy={saving.has(raffle.id)}
                  onSave={(next) => onSave(raffle.id, next)}
                />
              )}
              {errors[raffle.id] && (
                <p role="alert" className="mt-1.5 text-xs text-[var(--color-warn)]">
                  {errors[raffle.id]}
                </p>
              )}
              {admin && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <RaffleEditor raffle={raffle} products={products} />
                  <DeleteRaffleButton raffleId={raffle.id} entries={count?.entries ?? 0} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/**
 * Withdrawing from a raffle whose entries are closed: the whole entry, or -- with more than
 * one profile in it -- the ones ticked. Behind a second step, because unlike every other
 * change on this page it can't be undone: nothing goes back in once entries are due.
 *
 * It says what withdrawing does and doesn't do. The entry has usually gone in to Target
 * already; what comes out is the bot's task for it, the next time the tasks are rebuilt, so
 * from then on a win isn't checked out.
 */
function Withdraw({
  raffle,
  entry,
  profiles,
  busy,
  onSave,
}: {
  raffle: RaffleView;
  entry: EntryChoice;
  /** The member's switched-on profiles: the ones an entry runs for. */
  profiles: PickProfile[];
  busy: boolean;
  /** Null withdraws the entry; otherwise what's left of it. */
  onSave: (next: EntryChoice | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [out, setOut] = useState<string[]>([]);
  const entered = entry.all ? profiles : profiles.filter((p) => entry.profileIds.includes(p.id));
  // One profile in it, or none still switched on: there's nothing to choose between.
  const choosing = entered.length > 1;
  const leaving = choosing ? entered.filter((p) => out.includes(p.id)) : entered;
  const whole = !choosing || leaving.length === entered.length;

  function close() {
    setOpen(false);
    setOut([]);
  }

  function confirm() {
    onSave(
      withdrawFrom(
        entry,
        profiles.map((p) => p.id),
        leaving.map((p) => p.id),
      ),
    );
    close();
  }

  if (!open) {
    return (
      <div className="mt-2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          disabled={busy}
          className={BUTTON_OUTLINE_SM}
        >
          Withdraw
        </button>
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-panel border border-[var(--color-edge)] px-3 py-2.5 motion-safe:animate-reveal">
      <p className="text-sm font-semibold text-white">
        {choosing ? "Which profiles are you withdrawing?" : `Withdraw from ${raffle.name}?`}
      </p>
      <p className="mt-0.5 text-xs text-[var(--color-muted)]">
        Entries are closed, so what you take out can&rsquo;t go back in. Target may already have the
        entry: withdrawing means we stop checking on it and won&rsquo;t check out a win. That starts
        the next time our raffle tasks are rebuilt, usually within a day &mdash; a win before then
        may still be checked out.
      </p>
      {choosing && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {entered.map((profile) => (
            <li key={profile.id}>
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs text-[var(--color-fg)] sm:min-h-0">
                <input
                  type="checkbox"
                  checked={out.includes(profile.id)}
                  disabled={busy}
                  onChange={(event) => {
                    // Read now: by the time the updater below runs, the event has let go of
                    // its target.
                    const ticked = event.currentTarget.checked;
                    setOut((current) =>
                      ticked ? [...current, profile.id] : current.filter((id) => id !== profile.id),
                    );
                  }}
                  className="size-4 accent-[var(--color-brand)]"
                />
                {profile.name}
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={confirm}
          disabled={busy || (choosing && leaving.length === 0)}
          className={BUTTON_DANGER_SM}
        >
          {!choosing || leaving.length === 0
            ? "Withdraw"
            : whole
              ? `Withdraw all ${entered.length} profiles`
              : `Withdraw ${leaving.length} profile${leaving.length === 1 ? "" : "s"}`}
        </button>
        <button type="button" onClick={close} className={BUTTON_OUTLINE_SM}>
          Keep my entry
        </button>
        {choosing && leaving.length < entered.length && (
          <button
            type="button"
            onClick={() => setOut(entered.map((p) => p.id))}
            className={`${BUTTON_QUIET} inline-flex min-h-11 items-center px-2 sm:min-h-0`}
          >
            Tick all
          </button>
        )}
      </div>
    </div>
  );
}

/** "Entered with carter - 1, carter - 3", "Entered with all your profiles (3)", or not. */
function EnteredWith({ mine }: { mine: ReturnType<typeof enteredWith> }) {
  // "Not entered", not "you weren't": it's also what a past raffle says once you've withdrawn.
  if (!mine) return <p>Not entered.</p>;
  if (mine.names.length === 0) {
    return <p>Entered, but with no active profile to enter.</p>;
  }
  return (
    <p>
      {/* Top-aligned: see When. */}
      <Status tone="good" className="align-top">
        Entered
      </Status>{" "}
      with{" "}
      <span className="text-[var(--color-fg)]">
        {mine.all ? `all your profiles (${mine.names.length})` : mine.names.join(", ")}
      </span>
    </p>
  );
}

function RaffleTitle({ raffle }: { raffle: RaffleView }) {
  return (
    <>
      {/* Underlined throughout, so it reads as a link without an icon -- as a product's does. */}
      <a
        href={raffle.url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sm font-semibold break-words text-white underline decoration-[var(--color-muted)] underline-offset-2 transition-colors hover:decoration-white"
      >
        {raffle.name}
        <span className="sr-only"> (opens Target in a new tab)</span>
      </a>
      {raffle.priceCents !== null && (
        <span className="ml-1.5 text-xs whitespace-nowrap text-[var(--color-muted)] tabular-nums">
          {money(raffle.priceCents)}
        </span>
      )}
    </>
  );
}

/**
 * "Live now · entries due Sun, Nov 23, 11:59 PM CT", or when it starts and when they're due.
 * "Live now" is a status, so a green dot and a word, as "Entered" is.
 */
function When({ raffle }: { raffle: RaffleView }) {
  if (raffle.phase === "live") {
    return (
      <p>
        {/* Top-aligned: inline in a sentence, a Status otherwise sits on its dot's lower edge,
            a pixel below the words around it. */}
        <Status tone="good" className="align-top">
          Live now
        </Status>{" "}
        · entries due {raffle.dueLabel}
      </p>
    );
  }
  return (
    <>
      <p>Starts {raffle.startsLabel}</p>
      <p>Entries due {raffle.dueLabel}</p>
    </>
  );
}

/**
 * "PAS if you win: $15/unit" -- the raffle's own fee, where an admin listed one. Entering is
 * free, so it says what it's for; a product's line is just "PAS: $5/unit".
 */
function WinFee({ raffle }: { raffle: RaffleView }) {
  if (raffle.pasFeeCents === null) return null;
  return <p>PAS if you win: {money(raffle.pasFeeCents)}/unit</p>;
}

function Counted({ count }: { count: RaffleCount }) {
  return (
    <p>
      {count.members} member{count.members === 1 ? "" : "s"}, {count.profiles} profile
      {count.profiles === 1 ? "" : "s"}
      {count.logins > 0 && ` + ${count.logins} raffle-only`} entered
    </p>
  );
}
