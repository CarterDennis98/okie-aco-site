"use client";

import { useOptimistic, useState, useTransition, type ReactNode } from "react";
import type { ActionResult } from "@/lib/vault/actions";
import type { RowStatus } from "@/lib/vault/profile-status";
import { Chevron } from "@/components/ui/chevron";
import { BUTTON_DANGER_SM, BUTTON_OUTLINE_SM, BUTTON_QUIET } from "@/components/ui/styles";
import { Switch } from "@/components/ui/switch";

/** One line of the list: a profile, or a login that has none. */
export type ListRow = {
  id: string;
  /** A profile's name, or a login's email. */
  title: string;
  active: boolean;
  email?: string;
  card?: string;
  place?: string;
  checkouts?: number;
  statuses: RowStatus[];
  /** Before the title, where the list mixes retailers. */
  logo?: ReactNode;
  /** Switches it on or off. Absent on one that can't run at all yet. */
  onSwitch?: (active: boolean) => Promise<ActionResult>;
  /** Whether it can be ticked for the actions on several at once. */
  selectable: boolean;
};

export type Selection = { ids: Set<string>; set: (ids: Set<string>) => void };

const OFFLINE = { ok: false as const, error: "That didn't save. Check your connection." };

/**
 * Nine columns from `lg`; the header row and every list on the page share them, so they line up.
 * Below that a row is two lines: its name over its card and city, with its status at the end.
 */
const COLUMNS =
  "lg:grid lg:grid-cols-[1.25rem_2.75rem_minmax(6.5rem,1.2fr)_minmax(11.75rem,2fr)_minmax(7rem,1.2fr)_minmax(6rem,1fr)_4.75rem_minmax(11.5rem,1.7fr)_1rem] lg:gap-x-4 xl:gap-x-5";

const CHECKBOX = "size-5 accent-[var(--color-brand)] lg:size-4";

/** How many rows show before the rest are asked for. */
const FIRST_ROWS = 25;

export function ProfileList({
  rows,
  noun,
  breakAt = null,
  breakTitle,
  openId,
  onOpen,
  onError,
  selection,
  selecting,
}: {
  rows: ListRow[];
  /** What the rows are, for "Show all 90 profiles". */
  noun: string;
  /** A heading before the row at this index. */
  breakAt?: number | null;
  breakTitle?: string;
  /** The row whose panel is open. */
  openId: string | null;
  onOpen: (id: string) => void;
  onError: (error: string | null) => void;
  selection: Selection;
  /** Below `lg` the checkboxes show only once asked for. */
  selecting: boolean;
}) {
  const [all, setAll] = useState(false);
  // A few over the cap aren't worth a button.
  const capped = !all && rows.length > FIRST_ROWS + 5;
  const shown = capped ? rows.slice(0, FIRST_ROWS) : rows;

  return (
    <>
      <ul>
        {shown.map((row, index) => (
          <li key={row.id}>
            {index === breakAt && (
              <h3 className="pt-7 pb-2 text-sm font-semibold text-white">{breakTitle}</h3>
            )}
            <Row
              row={row}
              open={row.id === openId}
              onOpen={() => onOpen(row.id)}
              onError={onError}
              selected={selection.ids.has(row.id)}
              onSelect={(on) => {
                const next = new Set(selection.ids);
                if (on) next.add(row.id);
                else next.delete(row.id);
                selection.set(next);
              }}
              selecting={selecting}
            />
          </li>
        ))}
      </ul>
      {capped && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className={`${BUTTON_OUTLINE_SM} mt-4 min-h-11 sm:min-h-9`}
        >
          Show all {rows.length.toLocaleString("en-US")} {noun}
        </button>
      )}
    </>
  );
}

function Row({
  row,
  open,
  onOpen,
  onError,
  selected,
  onSelect,
  selecting,
}: {
  row: ListRow;
  open: boolean;
  onOpen: () => void;
  onError: (error: string | null) => void;
  selected: boolean;
  onSelect: (on: boolean) => void;
  selecting: boolean;
}) {
  const status = row.statuses[0];
  const muted = row.active ? "" : "text-[var(--color-muted)]";
  const full = row.email !== undefined;

  return (
    <div
      className={
        "relative -mx-5 flex min-h-[4.5rem] items-center gap-x-3 px-5 text-sm transition-colors sm:mx-0 sm:px-0 lg:h-13 lg:min-h-0 " +
        "after:pointer-events-none after:absolute after:inset-x-5 after:bottom-0 after:h-px after:bg-[var(--color-edge)] sm:after:inset-x-0 " +
        (open || selected ? "bg-[var(--color-elevated)] " : "hover:bg-[var(--color-surface)] ") +
        COLUMNS
      }
    >
      {/* The controls sit over the row's own button, which covers the rest of it. */}
      <span className={`relative z-10 lg:block ${selecting ? "" : "hidden"}`}>
        {row.selectable && (
          <label className="-m-3 flex p-3">
            <input
              type="checkbox"
              checked={selected}
              onChange={(e) => onSelect(e.currentTarget.checked)}
              aria-label={`Select ${row.title}`}
              className={CHECKBOX}
            />
          </label>
        )}
      </span>
      <span className={`relative z-10 -mx-1 lg:mx-0 lg:block ${row.onSwitch ? "" : "hidden"}`}>
        {row.onSwitch && (
          <RowSwitch
            on={row.active}
            label={`Run ${row.title}`}
            save={row.onSwitch}
            onError={onError}
          />
        )}
      </span>

      <span className={`min-w-0 flex-1 lg:pl-1 ${full ? "" : "lg:col-span-5"}`}>
        <button
          type="button"
          onClick={onOpen}
          className={`flex max-w-full items-center gap-2 text-left after:absolute after:inset-0 ${full ? "font-semibold" : ""} ${muted || "text-white"}`}
        >
          {row.logo}
          <span className="min-w-0 [overflow-wrap:anywhere] lg:truncate">{row.title}</span>
        </button>
        {full && (
          // One line tall: a city that doesn't fit beside the card wraps out of sight.
          <span className="mt-0.5 flex h-4 flex-wrap gap-x-3.5 overflow-hidden text-xs text-[var(--color-muted)] lg:hidden">
            <span>{row.card}</span>
            <span>{row.place}</span>
          </span>
        )}
      </span>
      {full && (
        <>
          <span className={`hidden truncate lg:block ${muted}`}>{row.email}</span>
          <span className={`hidden truncate lg:block ${muted}`}>{row.card}</span>
          <span className={`hidden truncate lg:block ${muted}`}>{row.place}</span>
          <span className={`hidden text-right tabular-nums lg:block ${muted}`}>
            {row.checkouts || null}
          </span>
        </>
      )}

      <span
        title={row.statuses.map((s) => s.detail).join("\n") || undefined}
        className={
          "relative max-w-24 text-right text-xs leading-snug lg:max-w-none lg:truncate lg:pl-3 lg:text-left lg:text-sm " +
          (status?.problem ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]")
        }
        onClick={onOpen}
      >
        {status?.text}
      </span>
      <Chevron className="text-[var(--color-muted)]" />
    </div>
  );
}

function RowSwitch({
  on,
  label,
  save,
  onError,
}: {
  on: boolean;
  label: string;
  save: (active: boolean) => Promise<ActionResult>;
  onError: (error: string | null) => void;
}) {
  // Moves on the press; goes back by itself if the save is refused.
  const [shown, setShown] = useOptimistic(on);
  const [pending, start] = useTransition();
  return (
    <Switch
      on={shown}
      disabled={pending}
      label={label}
      onChange={() =>
        start(async () => {
          setShown(!on);
          const result = await save(!on).catch(() => OFFLINE);
          onError(result.ok ? null : result.error);
        })
      }
    />
  );
}

/**
 * The column headings, with every row's checkbox. Ticking any turns the headings into what can be
 * done with them, in the same line, so nothing below moves.
 */
export function ListHeader({
  rows,
  emailLabel,
  selection,
  selecting,
  actions,
}: {
  rows: ListRow[];
  emailLabel: string;
  selection: Selection;
  selecting: boolean;
  actions: ReactNode;
}) {
  const ids = rows.filter((row) => row.selectable).map((row) => row.id);
  const some = selection.ids.size > 0;
  // Nothing to tick or head: only the space between the retailers and the rows.
  if (ids.length === 0) return <div className="lg:h-4" />;

  return (
    <div
      className={
        `${selecting ? "flex" : "hidden"} min-h-13 items-center gap-x-4 text-xs font-semibold text-[var(--color-muted)] lg:h-13 ` +
        COLUMNS
      }
    >
      <label className="-m-3 flex items-center gap-2.5 p-3">
        <input
          type="checkbox"
          checked={some && selection.ids.size === ids.length}
          ref={(el) => {
            // Some, not all, reads as neither on nor off.
            if (el) el.indeterminate = some && selection.ids.size < ids.length;
          }}
          onChange={(e) => selection.set(new Set(e.currentTarget.checked ? ids : []))}
          aria-label="Select all"
          className={CHECKBOX}
        />
        {!some && <span className="text-sm lg:hidden">Select all</span>}
      </label>
      {some ? (
        <div className="min-w-0 flex-1 lg:col-span-8">{actions}</div>
      ) : (
        <>
          <span className="hidden text-center lg:block">On</span>
          <span className="hidden lg:block lg:pl-1">Name</span>
          <span className="hidden lg:block">{emailLabel}</span>
          <span className="hidden lg:block">Card</span>
          <span className="hidden lg:block">Ships to</span>
          <span className="hidden text-right lg:block">Checkouts</span>
          <span className="hidden lg:block lg:pl-3">Status</span>
        </>
      )}
    </div>
  );
}

/**
 * What can be done with the ticked rows. Switching them is one press, since the same press undoes
 * it; removing them asks first. Each switch is offered only while it would change something.
 */
export function SelectionActions({
  rows,
  selection,
  noun,
  alongWith = "",
  onSwitch,
  onRemove,
  onError,
}: {
  rows: ListRow[];
  selection: Selection;
  /** One of them: "profile". */
  noun: string;
  /** What goes with them when they're removed: " and their logins". */
  alongWith?: string;
  onSwitch: (ids: string[], active: boolean) => Promise<ActionResult>;
  onRemove: (ids: string[]) => Promise<ActionResult>;
  onError: (error: string | null) => void;
}) {
  const [removing, setRemoving] = useState(false);
  const [pending, start] = useTransition();

  // From the current rows, so one removed in another tab drops out.
  const chosen = rows.filter((row) => selection.ids.has(row.id));
  const off = chosen.filter((row) => !row.active);
  const on = chosen.filter((row) => row.active);
  const what = `${chosen.length} ${noun}${chosen.length === 1 ? "" : "s"}`;
  const ids = (list: ListRow[]) => list.map((row) => row.id);

  const run = (act: () => Promise<ActionResult>) =>
    start(async () => {
      const result = await act().catch(() => OFFLINE);
      onError(result.ok ? null : result.error);
      if (!result.ok) return;
      setRemoving(false);
      selection.set(new Set());
    });

  const button = `${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-0`;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm font-normal text-[var(--color-fg)]">
      {removing ? (
        <>
          <span className="mr-2">
            Remove {what}
            {alongWith}?
          </span>
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => onRemove(ids(chosen)))}
            className={`${BUTTON_DANGER_SM} min-h-11 sm:min-h-0`}
          >
            {pending ? "Removing…" : "Remove"}
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => setRemoving(false)}
            className={`${BUTTON_QUIET} min-h-11 px-3 sm:min-h-8`}
          >
            Keep
          </button>
        </>
      ) : (
        <>
          <span className="mr-2">{chosen.length} selected</span>
          {off.length > 0 && (
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => onSwitch(ids(off), true))}
              className={button}
            >
              Turn on
            </button>
          )}
          {on.length > 0 && (
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => onSwitch(ids(on), false))}
              className={button}
            >
              Turn off
            </button>
          )}
          <button
            type="button"
            disabled={pending}
            onClick={() => setRemoving(true)}
            className={button}
          >
            Remove
          </button>
        </>
      )}
    </div>
  );
}
