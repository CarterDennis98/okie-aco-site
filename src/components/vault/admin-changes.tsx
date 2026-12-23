"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { SiteLogo } from "@/components/site-logo";
import { ShowMoreList } from "@/components/ui/show-more-list";
import {
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  COUNT_WARN,
  LIST_ROW,
  LIST_ROW_OFF,
  TILE,
  TILE_LOGO,
  TILE_OFF,
  TILE_ON,
} from "@/components/ui/styles";
import { useRun } from "@/components/ui/use-run";
import type { QueueLine } from "@/lib/vault/change-text";
import { confirmAllPendingChanges, markChangesApplied } from "@/lib/vault/site-admin-actions";

/**
 * What members have changed that isn't on the bot yet. Confirming one says it is, and takes
 * "Change not live yet" off the member's own page.
 *
 * There is no undo, so everything at once is only offered for one retailer, whose file was just
 * loaded, and takes two presses. The server holds the same line (confirmAllPendingChanges).
 */

const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(9rem,1fr)_minmax(18rem,3fr)_minmax(7rem,1fr)_6.5rem] lg:gap-x-6";

/** Names shown of a move before the rest are asked for. */
const FIRST_NAMES = 5;

const WHEN_TO = "Confirm once it’s loaded on the bot. This can’t be undone.";

export type ChangeTile = {
  /** A retailer's key, the app passwords' own, or null for all of them. */
  key: string | null;
  href: string;
  /** Named where there's no logo. */
  label: string;
  logo?: string | null;
  waiting?: number;
};

export function ChangesView({
  tiles,
  picked,
  lines,
  total,
  logos,
  confirmAll,
  beside,
}: {
  /** Empty when there's only one place to pick. */
  tiles: ChangeTile[];
  picked: string | null;
  lines: QueueLine[];
  /** How many changes the list stands for: it stops at the newest 200. */
  total: number;
  logos: Record<string, string | null>;
  /** Everything waiting on the one retailer picked. */
  confirmAll: { bucket: string; count: number; seenAt: string; runner: string | null } | null;
  /** Whose they are, and the file they'd be loaded from. */
  beside: ReactNode;
}) {
  const waiting = lines.reduce((sum, line) => sum + line.ids.length, 0);
  return (
    <>
      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-4">
        {tiles.length > 0 && (
          <nav
            aria-label="Retailer"
            className="-mx-5 flex gap-2 overflow-x-auto px-5 py-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0"
          >
            {tiles.map((tile) => (
              <Link
                key={tile.key}
                href={tile.href}
                scroll={false}
                aria-current={tile.key === picked ? "page" : undefined}
                className={`${TILE} ${tile.key === picked ? TILE_ON : TILE_OFF}`}
              >
                {tile.logo === undefined ? (
                  tile.label
                ) : (
                  <SiteLogo site={tile.key!} logo={tile.logo} height={TILE_LOGO} />
                )}
                {tile.waiting && <span className={COUNT_WARN}>{tile.waiting}</span>}
              </Link>
            ))}
          </nav>
        )}
        <div className="flex w-full flex-wrap items-center gap-2 empty:hidden sm:ml-auto sm:w-auto">
          {beside}
          {confirmAll && (
            // Another retailer, or another count: nothing stays half pressed.
            <ConfirmAll key={`${confirmAll.bucket} ${confirmAll.count}`} {...confirmAll} />
          )}
        </div>
      </div>

      {lines.length === 0 ? (
        <p role="status" className="py-20 text-center text-xl font-bold tracking-tight text-white">
          No changes to confirm
        </p>
      ) : (
        <section className="mt-2">
          <div
            aria-hidden
            className={`hidden h-11 items-center text-xs font-semibold text-[var(--color-muted)] ${COLUMNS}`}
          >
            <span>Member</span>
            <span>Change</span>
            <span>When</span>
          </div>
          <ShowMoreList
            first={25}
            step={50}
            label="Show more"
            rows={lines.map((line) => (
              <Row
                key={line.ids[0]}
                line={line}
                logo={picked === null && line.siteKey ? (logos[line.siteKey] ?? null) : undefined}
              />
            ))}
            end={
              total > waiting && (
                <p className="py-4 text-sm text-[var(--color-muted)]">
                  Confirm these to see {total - waiting} older changes.
                </p>
              )
            }
          />
        </section>
      )}
    </>
  );
}

function Row({
  line,
  logo,
}: {
  line: QueueLine;
  /** Shown where the list mixes retailers. */
  logo?: string | null;
}) {
  const { pending, message, run } = useRun();
  const confirm = () => {
    const form = new FormData();
    for (const id of line.ids) form.append("changeId", id);
    run(() => markChangesApplied(form));
  };
  const change = (
    <>
      {logo !== undefined && (
        <span className="mr-2.5 inline-flex align-middle">
          <SiteLogo site={line.siteKey!} logo={logo} height={16} />
        </span>
      )}
      {line.text}
      {line.names.length > 0 && (
        <>
          : <Names names={line.names} />
        </>
      )}
      {line.bot && <span className="text-[var(--color-muted)]"> for {line.bot}’s bot</span>}
      {message && <span className="block text-[var(--color-warn)]">{message.text}</span>}
    </>
  );

  return (
    <li
      className={`${LIST_ROW} ${LIST_ROW_OFF} min-h-[4.5rem] py-2 lg:min-h-13 lg:py-1 ${COLUMNS}`}
    >
      <div className="min-w-0 flex-1">
        <p className="font-semibold break-words text-white">{line.member}</p>
        <div className="text-xs [overflow-wrap:anywhere] text-[var(--color-muted)] lg:hidden">
          {change}
          <span className="block">{line.when}</span>
        </div>
      </div>
      <div className="hidden min-w-0 [overflow-wrap:anywhere] lg:block">{change}</div>
      <span className="hidden lg:block">{line.when}</span>
      <div className="lg:text-right">
        <button
          type="button"
          disabled={pending}
          title={WHEN_TO}
          onClick={confirm}
          className={`${BUTTON_OUTLINE_SM} min-h-11 whitespace-nowrap sm:min-h-9`}
        >
          {pending ? "Saving…" : "Confirm"}
        </button>
      </div>
    </li>
  );
}

function Names({ names }: { names: string[] }) {
  const [all, setAll] = useState(false);
  // One or two over aren't worth a button.
  if (all || names.length <= FIRST_NAMES + 2) return names.join(", ");
  return (
    <>
      {names.slice(0, FIRST_NAMES).join(", ")}{" "}
      <button
        type="button"
        onClick={() => setAll(true)}
        className="rounded-control text-[var(--color-fg)] underline underline-offset-2 hover:text-white"
      >
        and {names.length - FIRST_NAMES} more
      </button>
    </>
  );
}

/** How long it waits for the second press, and how soon that may come. */
const ARMED_MS = 6000;
const DOUBLE_CLICK_MS = 400;

/**
 * The first press only arms it, and a second within a few seconds confirms. Two presses in one
 * double-click are one, and leaving the button disarms it.
 */
function ConfirmAll({
  bucket,
  count,
  seenAt,
  runner,
}: {
  bucket: string;
  count: number;
  /** When the page was read: nothing that arrives after it is confirmed unseen. */
  seenAt: string;
  runner: string | null;
}) {
  const [armedAt, setArmedAt] = useState<number | null>(null);
  const { pending, message, setMessage, run } = useRun();
  const armed = armedAt !== null;

  useEffect(() => {
    if (armedAt === null) return;
    const timer = setTimeout(() => setArmedAt(null), ARMED_MS);
    return () => clearTimeout(timer);
  }, [armedAt]);

  const press = () => {
    const now = Date.now();
    if (armedAt === null) {
      setMessage(null);
      setArmedAt(now);
      return;
    }
    if (now - armedAt < DOUBLE_CLICK_MS) return;
    setArmedAt(null);
    const form = new FormData();
    form.set("bucket", bucket);
    form.set("seenAt", seenAt);
    form.set("expected", String(count));
    if (runner) form.set("runner", runner);
    run(() => confirmAllPendingChanges(form));
  };

  const words = [`Confirm all ${count}`, "Press again to confirm", "Confirming…"];
  const shown = pending ? 2 : armed ? 1 : 0;
  return (
    <>
      <button
        type="button"
        onClick={press}
        onBlur={() => setArmedAt(null)}
        onKeyDown={(event) => event.key === "Escape" && setArmedAt(null)}
        disabled={pending}
        title={WHEN_TO}
        className={`${BUTTON_PRIMARY} inline-grid min-h-11 basis-full items-center text-center whitespace-nowrap sm:min-h-10 sm:basis-auto`}
      >
        {/* Every wording is there, so the button is as wide as its longest and nothing moves. */}
        {words.map((word, i) => (
          <span
            key={word}
            aria-hidden={i !== shown}
            className={`col-start-1 row-start-1 ${i === shown ? "" : "invisible"}`}
          >
            {word}
          </span>
        ))}
      </button>
      {message && (
        <p role="alert" className="basis-full text-sm text-[var(--color-warn)] sm:text-right">
          {message.text}
        </p>
      )}
    </>
  );
}
