"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ChangeSummary, CopyButton } from "@/components/export/shikari-summary";
import { LeadDot, Status } from "@/components/ui/status";
import {
  BUTTON_OUTLINE,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  PANEL,
  TABLE_HEAD,
} from "@/components/ui/styles";
import { MISC_LINE } from "@/lib/products/misc-line";
import type { TableDiff } from "@/lib/shikari/diff";
import { summaryText } from "@/lib/shikari/summary";
import type {
  BuildReport,
  CheckoutReport,
  ProfileLine,
  RaffleGap,
  RaffleReport,
  WatchdogReport,
  WatchList,
} from "@/lib/shikari/types";

/**
 * What each rebuilt backup holds that the uploaded one didn't -- read before anything is
 * downloaded, and summed up again after.
 *
 * Two views of the same change, deliberately: the builder's own account of what it did, in
 * words, and underneath it a table-by-table count taken by comparing the two FILES, which
 * knows nothing about what the builder meant to do. If the two ever disagree, the file is
 * the truth -- and a file that touched a table no export may touch is not offered at all.
 *
 * Above both, the short version (shikari-summary.tsx): which profiles are new, activated,
 * updated, deactivated or removed. It is what stays on screen once the files are downloaded,
 * with the full review folded away beneath it.
 */

export type BuiltInstance = {
  position: number;
  sourceName: string;
  fileName: string;
  /** Profiles the vault says this instance runs. */
  profiles: number;
  /** Raffle-only logins it enters in raffles: Target logins with no profile. */
  raffleLogins: number;
  productNames: Record<string, string>;
  /** Whether it runs the Miscellaneous line, and how many of its profiles picked from it. */
  misc: { runs: boolean; picked: number };
  report: BuildReport | null;
  diff: TableDiff[];
  forbidden: string[];
  /** The rebuilt file, or null when it must not be downloaded. */
  bytes: Uint8Array | null;
  error: string | null;
};

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** "3 added · 12 updated", leaving out the zeroes; "no changes" when everything is. */
function tally(parts: [number, string][]): string {
  const said = parts.filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`);
  return said.length > 0 ? said.join(" · ") : "no changes";
}

function Block({
  title,
  summary,
  changed,
  children,
}: {
  title: string;
  summary: string;
  changed: boolean;
  children?: ReactNode;
}) {
  return (
    <details open={changed} className="border-t border-[var(--color-edge)] py-2.5">
      <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-semibold text-white">{title}</span>
        <span className={changed ? "text-[var(--color-fg)]" : "text-[var(--color-muted)]"}>
          {summary}
        </span>
      </summary>
      {children && <div className="mt-2 space-y-2 pl-1 text-xs">{children}</div>}
    </details>
  );
}

function Names({
  label,
  items,
  tone = "fg",
}: {
  label: string;
  items: string[];
  tone?: "fg" | "warn" | "muted";
}) {
  if (items.length === 0) return null;
  const color =
    tone === "warn"
      ? "text-[var(--color-warn)]"
      : tone === "muted"
        ? "text-[var(--color-muted)]"
        : "text-[var(--color-fg)]";
  // Amber means something taken out, or missing from the backup: a warning, so it gets a
  // warning's dot as well as its colour.
  return (
    <p className={`flex gap-1.5 ${color}`}>
      {tone === "warn" && <LeadDot tone="warn" />}
      <span className="min-w-0">
        <span className="font-medium">{label}:</span> {items.join(", ")}
      </span>
    </p>
  );
}

function profileLines(lines: ProfileLine[]) {
  return lines.map((line) => (
    <li key={line.name}>
      <span className="text-white">{line.name}</span>
      {line.owner && <span className="text-[var(--color-muted)]"> · {line.owner}</span>}
      {line.fields && line.fields.length > 0 && (
        <span className="text-[var(--color-muted)]"> — {line.fields.join(", ")}</span>
      )}
    </li>
  ));
}

function watchSummary(lists: WatchList[], names: Record<string, string>) {
  if (lists.length === 0) return <p className="text-[var(--color-muted)]">None</p>;
  return (
    <ol className="list-inside list-decimal space-y-0.5">
      {lists.map((list, i) => (
        <li key={i}>
          {list.interval ? `${list.interval}ms` : "—"} · {n(list.skus.length, "product")}
          <span className="text-[var(--color-muted)]">
            {" "}
            (
            {list.skus
              .slice(0, 4)
              .map((sku) => names[sku] ?? sku)
              .join(", ")}
            {list.skus.length > 4 ? ", …" : ""})
          </span>
        </li>
      ))}
    </ol>
  );
}

function CheckoutBlock({
  title,
  checkout,
  name,
  children,
}: {
  title: string;
  checkout: CheckoutReport;
  name: (sku: string) => string;
  /** Said after what was removed: who got no task, and why. */
  children?: ReactNode;
}) {
  return (
    <Block
      title={title}
      changed={checkout.added.length + checkout.changed.length + checkout.removed.length > 0}
      summary={tally([
        [checkout.added.length, "added"],
        [checkout.changed.length, "changed"],
        [checkout.removed.length, "removed"],
        [checkout.unchanged, "unchanged"],
      ])}
    >
      {checkout.added.length > 0 && (
        <Names
          label="Added"
          items={checkout.added.map((t) => `${t.profile} (${n(t.skus, "product")})`)}
        />
      )}
      {checkout.changed.length > 0 && (
        <div>
          <p className="font-medium text-[var(--color-fg)]">Changed</p>
          <ul className="mt-0.5 space-y-0.5">
            {checkout.changed.map((t) => (
              <li key={t.profile}>
                <span className="text-white">{t.profile}</span>
                {t.added.length > 0 && (
                  <span className="text-[var(--color-good)]">
                    {" "}
                    + {t.added.map(name).join(", ")}
                  </span>
                )}
                {t.removed.length > 0 && (
                  <span className="text-[var(--color-warn)]">
                    {" "}
                    − {t.removed.map(name).join(", ")}
                  </span>
                )}
                {t.qty.length > 0 && (
                  <span className="text-[var(--color-fg)]">
                    {" "}
                    · qty{" "}
                    {t.qty
                      .map((q) => `${name(q.sku)} ${q.from ?? "—"} → ${q.to ?? "—"}`)
                      .join(", ")}
                  </span>
                )}
                {t.other.length > 0 && (
                  <span className="text-[var(--color-muted)]"> · {t.other.join(", ")}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Names label="Removed" items={checkout.removed.map((t) => t.profile)} tone="warn" />
      {children}
      <Names
        label="Tasks for profiles in other groups, left alone"
        items={checkout.untouched}
        tone="muted"
      />
    </Block>
  );
}

function WatchdogBlock({
  title,
  watchdogs,
  names,
}: {
  title: string;
  watchdogs: WatchdogReport;
  names: Record<string, string>;
}) {
  return (
    <Block
      title={title}
      changed={
        JSON.stringify(watchdogs.before) !== JSON.stringify(watchdogs.after) ||
        watchdogs.remote.before !== watchdogs.remote.after
      }
      summary={`${watchdogs.before.length} → ${watchdogs.after.length} on products, remote ${watchdogs.remote.before} → ${watchdogs.remote.after}`}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="font-medium text-[var(--color-muted)]">Before</p>
          {watchSummary(watchdogs.before, names)}
        </div>
        <div>
          <p className="font-medium text-[var(--color-fg)]">After</p>
          {watchSummary(watchdogs.after, names)}
        </div>
      </div>
    </Block>
  );
}

/**
 * The raffle groups: one per raffle anyone here is entered in, each with how it's left -- how
 * many of its entries are set to enter the drawing, and how many to check its status -- and
 * its entries added, changed and taken out. And the groups no raffle needs any more, taken out.
 *
 * "To enter" is the number to act on: the tasks to start after loading the backup. It is said
 * first and in the foreground wherever there are any, and muted where there are none.
 */
function RaffleBlock({ raffles }: { raffles: RaffleReport }) {
  const sum = (count: (group: RaffleReport["groups"][number]) => number) =>
    raffles.groups.reduce((total, group) => total + count(group), 0);
  const entering = sum((g) => g.entering);
  const checking = sum((g) => g.checking);
  const added = sum((g) => g.added.length);
  const changed = sum((g) => g.changed.length);
  const removed = sum((g) => g.removed.length);
  const switched = sum((g) => g.switched);
  const touched =
    added + changed + removed + switched + raffles.removed.length > 0 ||
    raffles.groups.some((g) => g.created || g.renamedFrom);
  return (
    <Block
      title="Raffles"
      changed={touched}
      summary={
        raffles.groups.length === 0 && raffles.removed.length === 0
          ? "none"
          : tally([
              [raffles.groups.length, raffles.groups.length === 1 ? "group" : "groups"],
              [entering, "to enter"],
              [checking, "checking status"],
              [added, "added"],
              [changed, "changed"],
              [removed, "removed"],
              [switched, "switched to checking"],
              [
                raffles.removed.length,
                raffles.removed.length === 1 ? "group taken out" : "groups taken out",
              ],
            ])
      }
    >
      {raffles.groups.length > 0 && (
        <p className="text-[var(--color-muted)]">
          A new entry is set to &ldquo;Enter drawing&rdquo;. One Shikari has already run is switched
          to &ldquo;Check drawing status&rdquo;; one it hasn&rsquo;t run yet stays on &ldquo;Enter
          drawing&rdquo; until it has.
        </p>
      )}
      {raffles.groups.map((g) => (
        <div key={g.sku}>
          <p>
            <span className="font-medium text-white">{g.name}</span>{" "}
            <span className="text-[var(--color-muted)]">· {g.product} · </span>
            <span
              className={g.entering > 0 ? "text-[var(--color-fg)]" : "text-[var(--color-muted)]"}
            >
              {g.entering} to enter
            </span>
            <span className="text-[var(--color-muted)]">
              {" "}
              · {g.checking} checking status
              {g.created && " · new group"}
              {g.renamedFrom && ` · renamed from “${g.renamedFrom}”`}
            </span>
          </p>
          <div className="mt-0.5 space-y-0.5 pl-3">
            <Names label="Added, to enter" items={g.added} />
            <Names
              label="Changed"
              items={g.changed.map((c) => `${c.profile} (${c.what.join(", ")})`)}
            />
            {g.switched > 0 && (
              <p className="text-[var(--color-fg)]">
                <span className="font-medium">Switched to &ldquo;Check drawing status&rdquo;:</span>{" "}
                {n(g.switched, "entry", "entries")} Shikari has run
              </p>
            )}
            <Names label="Removed" items={g.removed} tone="warn" />
            <Names label="Won — checkout task left exactly as it is" items={g.won} tone="muted" />
            <Names label="Others' tasks, left alone" items={g.untouched} tone="muted" />
          </div>
        </div>
      ))}
      <Names
        label="Groups taken out"
        items={raffles.removed.map((g) => `${g.name} (${g.why}; ${n(g.tasks, "task")})`)}
        tone="warn"
      />
      <Names
        label="Entered, but not a profile in this backup, so no entry"
        items={raffles.missingProfile}
        tone="warn"
      />
      <Names
        label="Raffle-only logins entered, but given no entry"
        items={raffles.missingLogin}
        tone="warn"
      />
      {raffles.template === "built-in" && (
        <p className="text-[var(--color-muted)]">
          No Draw task in this backup to copy, so new entries use Shikari&rsquo;s standard one.
        </p>
      )}
      {raffles.loginTemplate === "profile" && (
        <p className="text-[var(--color-muted)]">
          No account-only Draw task in this backup to copy, so new raffle-only entries are made like
          a profile&rsquo;s, signing in with the login instead.
        </p>
      )}
    </Block>
  );
}

/** Checkout tasks a group holds after the export: kept, changed or new. */
const miscTasks = (r: BuildReport | null) =>
  r?.misc
    ? r.misc.checkout.added.length + r.misc.checkout.changed.length + r.misc.checkout.unchanged
    : 0;

/** What became of "Target - Miscellaneous", said under the instance's name when it's news. */
function MiscNote({ built, report: r }: { built: BuiltInstance; report: BuildReport }) {
  const misc = r.misc;
  if (built.misc.runs) {
    if (miscTasks(r) === 0) {
      return (
        <p className="mt-0.5 text-xs text-[var(--color-muted)]">
          Runs the {MISC_LINE} line, but none of this instance&rsquo;s profiles picked from it.
        </p>
      );
    }
    if (!misc?.created) return null;
    return (
      <p className="mt-0.5 text-xs text-[var(--color-fg)]">
        Task group &ldquo;{misc.name}&rdquo; is new in this backup, for the {MISC_LINE} line&rsquo;s
        picks.
      </p>
    );
  }
  // Emptied: said only when there was something in it to take out.
  const out = misc
    ? misc.checkout.removed.length + misc.watchdogs.before.length + misc.watchdogs.remote.before
    : 0;
  if (!misc || out === 0) return null;
  return (
    <p className="mt-0.5 text-xs text-[var(--color-fg)]">
      Task group &ldquo;{misc.name}&rdquo; is emptied ({n(out, "task")} out): this instance
      doesn&rsquo;t run the {MISC_LINE} line, so only Valor has its tasks, if its export has
      &ldquo;Target tasks&rdquo; on.
    </p>
  );
}

/**
 * The Miscellaneous line across the whole export, once any instance runs it: Valor's second
 * instance can run it too (its export's "Target tasks" box), so only one bot's tasks should be
 * started; and profiles on an instance that doesn't run it have only Valor's, if any.
 */
function MiscWarnings({ built }: { built: BuiltInstance[] }) {
  if (!built.some((b) => b.misc.runs)) return null;
  const tasks = built.reduce((sum, b) => sum + (b.misc.runs ? miscTasks(b.report) : 0), 0);
  const missed = built.filter((b) => !b.misc.runs && b.misc.picked > 0);
  if (tasks === 0 && missed.length === 0) return null;
  const where = missed
    .map(
      (b, i) =>
        `${i === 0 ? n(b.misc.picked, "profile") : b.misc.picked} on Instance ${b.position}`,
    )
    .join(" and ");
  const one = missed.length === 1;
  return (
    <div
      role="alert"
      className="rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-4 py-3 text-sm"
    >
      {tasks > 0 && (
        <>
          <p className="font-semibold text-white">
            The {MISC_LINE} line is on Shikari, and can be on Valor too.
          </p>
          <p className="mt-1 text-[var(--color-muted)]">
            Valor&rsquo;s export builds the line&rsquo;s tasks too when its second instance has
            &ldquo;Target tasks&rdquo; on. Start them on one bot only for each drop, or members get
            checked out twice.
          </p>
        </>
      )}
      {missed.length > 0 && (
        <p className={tasks > 0 ? "mt-2 text-[var(--color-fg)]" : "font-semibold text-white"}>
          {where} picked from the {MISC_LINE} line, which{" "}
          {one ? "that instance doesn't" : "those instances don't"} run: their picks are on Valor
          only, and only with its &ldquo;Target tasks&rdquo; on. Tick &ldquo;{MISC_LINE}
          tasks&rdquo; on {one ? "it" : "them"} to run them on Shikari.
        </p>
      )}
    </div>
  );
}

function InstanceReview({
  built,
  done,
  onDownload,
}: {
  built: BuiltInstance;
  done: boolean;
  onDownload: () => void;
}) {
  const r = built.report;

  return (
    <section className={`${PANEL} p-5 sm:p-6`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-white">Instance {built.position}</h3>
          <p className="text-xs text-[var(--color-muted)]">
            From {built.sourceName} · {n(built.profiles, "profile")}
            {built.raffleLogins > 0
              ? ` and ${n(built.raffleLogins, "raffle-only login")}`
              : ""}{" "}
            from the vault
            {r?.version ? ` · Shikari ${r.version}` : ""}
          </p>
          {r?.taskGroup?.renamedFrom && (
            <p className="mt-0.5 text-xs text-[var(--color-fg)]">
              Task group &ldquo;{r.taskGroup.renamedFrom}&rdquo; is rebuilt and renamed &ldquo;
              {r.taskGroup.name}&rdquo;.
            </p>
          )}
          {r?.taskGroup?.created && (
            <p className="mt-0.5 text-xs text-[var(--color-fg)]">
              Task group &ldquo;{r.taskGroup.name}&rdquo; is new in this backup.
            </p>
          )}
          {r && <MiscNote built={built} report={r} />}
        </div>
        {done && built.bytes && (
          <button type="button" onClick={onDownload} className={BUTTON_OUTLINE}>
            Download again
          </button>
        )}
      </div>

      {built.error && (
        <p
          role="alert"
          className="mt-3 rounded-panel border border-[var(--color-brand)]/50 bg-[var(--color-brand)]/10 px-3 py-2 text-sm"
        >
          {built.error} This backup won&rsquo;t be exported.
        </p>
      )}
      {built.forbidden.length > 0 && (
        <p
          role="alert"
          className="mt-3 rounded-panel border border-[var(--color-brand)]/50 bg-[var(--color-brand)]/10 px-3 py-2 text-sm"
        >
          The rebuilt file changed {built.forbidden.join(", ")}, which no export may touch, so it
          won&rsquo;t be offered. This is a bug — nothing was downloaded.
        </p>
      )}

      {r && (
        <div className="mt-4 space-y-3">
          {r.warnings.length > 0 && (
            <ul className="space-y-1 rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-3 py-2 text-xs text-[var(--color-fg)]">
              {r.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
          <ChangeSummary position={built.position} fileName={built.fileName} report={r} />
          {done ? (
            // Downloaded: the summary is the point now, and the rest is there if it's wanted.
            <details>
              <summary className={`${BUTTON_QUIET} cursor-pointer`}>Full review</summary>
              <ReviewDetails built={built} report={r} />
            </details>
          ) : (
            <ReviewDetails built={built} report={r} />
          )}
        </div>
      )}
    </section>
  );
}

function ReviewDetails({ built, report: r }: { built: BuiltInstance; report: BuildReport }) {
  const name = (sku: string) => built.productNames[sku] ?? `SKU ${sku}`;
  const changedTables = built.diff.filter((d) => d.added + d.removed + d.changed > 0);
  const groupsRemoved = r.groupsRemoved.profile.length + r.groupsRemoved.task.length;
  return (
    <div>
      <Block
        title="Groups"
        changed={groupsRemoved > 0}
        summary={tally([
          [groupsRemoved, "removed"],
          [r.profiles.kept.length, "other profile groups left as they were"],
        ])}
      >
        <Names label="Profile groups removed" items={r.groupsRemoved.profile} tone="warn" />
        <Names label="Task groups emptied by this export, removed" items={r.groupsRemoved.task} />
        <Names
          label="Left as they were"
          items={r.profiles.kept.map((g) => `${g.group} (${g.count}, ${g.why})`)}
          tone="muted"
        />
        <Names
          label="Second copies of a profile above, removed"
          items={r.profiles.duplicates}
          tone="warn"
        />
      </Block>

      <Block
        title="Logins"
        changed={r.accounts.added.length + r.accounts.updated.length + r.accounts.removed > 0}
        summary={tally([
          [r.accounts.added.length, "added"],
          [r.accounts.updated.length, "passwords changed"],
          [r.accounts.removed, "removed"],
          [r.accounts.unchanged, "unchanged"],
        ])}
      >
        <Names label="Added" items={r.accounts.added} />
        <Names label="New password" items={r.accounts.updated} />
        {r.accounts.removed > 0 && (
          <p className="text-[var(--color-muted)]">
            {n(r.accounts.removed, "Target login")} no profile left here uses, with
            {r.accounts.removed === 1 ? " its" : " their"} saved session, removed.
          </p>
        )}
        <Names
          label="No password on the site, login left as it is"
          items={r.accounts.noPassword}
          tone="muted"
        />
      </Block>

      <Block
        title="IMAP"
        changed={r.imap.added.length + r.imap.updated.length + r.imap.removed > 0}
        summary={tally([
          [r.imap.added.length, "added"],
          [r.imap.updated.length, "updated"],
          [r.imap.removed, "removed"],
          [r.imap.unchanged, "unchanged"],
        ])}
      >
        <Names label="Added" items={r.imap.added} />
        <Names label="Updated" items={r.imap.updated} />
        {r.imap.removed > 0 && (
          <p className="text-[var(--color-muted)]">
            {n(r.imap.removed, "mailbox", "mailboxes")} no profile or task here uses, removed.
          </p>
        )}
      </Block>

      {r.proxies.length > 0 && (
        <Block title="Proxies" changed summary={n(r.proxies.length, "list") + " replaced"}>
          <ul className="space-y-0.5">
            {r.proxies.map((p) => (
              <li key={p.group}>
                <span className="text-white">{p.group}</span>: {p.before.toLocaleString("en-US")} →{" "}
                {p.after.toLocaleString("en-US")} ({p.changed.toLocaleString("en-US")} rows
                rewritten, added or removed
                {p.browsersMoved > 0 && `; ${n(p.browsersMoved, "browser")} re-pinned`})
              </li>
            ))}
          </ul>
        </Block>
      )}

      <CheckoutBlock title="Checkout tasks" checkout={r.checkout} name={name}>
        <Names label="Picked no products, so no task" items={r.checkout.noProducts} tone="muted" />
        <Names
          label="Not a profile in this backup, so no task"
          items={r.checkout.missingProfile}
          tone="warn"
        />
      </CheckoutBlock>
      <WatchdogBlock title="Watchdogs" watchdogs={r.watchdogs} names={built.productNames} />

      {r.misc && (
        <>
          <CheckoutBlock
            title={`${MISC_LINE} checkout tasks`}
            checkout={r.misc.checkout}
            name={name}
          />
          <WatchdogBlock
            title={`${MISC_LINE} watchdogs`}
            watchdogs={r.misc.watchdogs}
            names={built.productNames}
          />
        </>
      )}

      <Block
        title="Profile updates"
        changed={r.wipes.added.length + r.wipes.kept.length + r.wipes.removed > 0}
        summary={tally([
          [r.wipes.added.length, r.wipes.added.length === 1 ? "new wipe task" : "new wipe tasks"],
          [r.wipes.kept.length, "kept, not run yet"],
          [r.wipes.removed, "cleared"],
        ])}
      >
        {r.wipes.added.length + r.wipes.kept.length > 0 && (
          <p className="text-[var(--color-muted)]">
            A profile gets a wipe when it&rsquo;s new to this backup, this export changes its card,
            an address or its login, or a change to it is still unconfirmed. A wipe Shikari
            hasn&rsquo;t run yet stays until it has; one it has run is cleared.
          </p>
        )}
        {r.wipes.added.length > 0 && <ul className="space-y-0.5">{profileLines(r.wipes.added)}</ul>}
        <Names
          label="Kept from an earlier export, not run yet"
          items={r.wipes.kept.map((line) => line.name)}
          tone="muted"
        />
        {r.wipes.template === "built-in" && (
          <p className="text-[var(--color-muted)]">
            No Wipe Account task in this backup to copy, so these use Shikari&rsquo;s standard one.
          </p>
        )}
      </Block>

      <RaffleBlock raffles={r.raffles} />

      <details className="border-t border-[var(--color-edge)] pt-2.5">
        <summary className="cursor-pointer text-sm">
          <span className="font-semibold text-white">The file itself</span>{" "}
          <span className="text-[var(--color-muted)]">
            {changedTables.length === 0
              ? "identical"
              : `${n(changedTables.length, "table")} differ`}
          </span>
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[28rem] text-xs tabular-nums">
            <thead>
              {/* The counts are right-aligned so their digits line up, with the gutter on
                  their left. Each <th> restates the row's weight: browsers set th to bold. */}
              <tr className={`${TABLE_HEAD} text-left`}>
                <th className="py-1 pr-3 font-semibold">Table</th>
                <th className="py-1 pl-3 text-right font-semibold">Rows</th>
                <th className="py-1 pl-3 text-right font-semibold">Added</th>
                <th className="py-1 pl-3 text-right font-semibold">Changed</th>
                <th className="py-1 pl-3 text-right font-semibold">Removed</th>
              </tr>
            </thead>
            <tbody>
              {built.diff.map((d) => {
                const touched = d.added + d.removed + d.changed > 0;
                return (
                  <tr
                    key={d.table}
                    className={touched ? "text-[var(--color-fg)]" : "text-[var(--color-muted)]/70"}
                  >
                    <td className="py-0.5 pr-3">{d.table}</td>
                    <td className="py-0.5 pl-3 text-right">
                      {d.before.toLocaleString("en-US")}
                      {d.after !== d.before && ` → ${d.after.toLocaleString("en-US")}`}
                    </td>
                    <td className="py-0.5 pl-3 text-right">{d.added || ""}</td>
                    <td className="py-0.5 pl-3 text-right">{d.changed || ""}</td>
                    <td className="py-0.5 pl-3 text-right">{d.removed || ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export function ShikariReview({
  built,
  raffleGaps,
  done,
  onBack,
  onConfirm,
  onDownload,
  onStartOver,
}: {
  built: BuiltInstance[];
  /** Members with raffle entries no instance here holds: said once, above every instance. */
  raffleGaps: RaffleGap[];
  done: boolean;
  onBack: () => void;
  onConfirm: () => void;
  onDownload: (instance: BuiltInstance) => void;
  onStartOver: () => void;
}) {
  const ready = built.filter((b) => b.bytes);
  const blocked = built.length - ready.length;

  return (
    <div className="space-y-6">
      {raffleGaps.length > 0 && (
        <div
          role="alert"
          className="rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-4 py-3 text-sm"
        >
          <p className="font-semibold text-white">
            {raffleGaps.length === 1
              ? "A member entered in a raffle isn't ticked on the instance that runs them."
              : `${raffleGaps.length} members entered in a raffle aren't ticked on the instance that runs them.`}
          </p>
          <p className="mt-1 text-[var(--color-muted)]">
            An instance in this export would run these profiles, but their member isn&rsquo;t ticked
            on it, so no backup here holds their entries. Go back and tick them, unless leaving them
            out is on purpose. Profiles that run on a bot this export doesn&rsquo;t include
            aren&rsquo;t listed.
          </p>
          <ul className="mt-2 space-y-0.5 text-xs">
            {raffleGaps.map((gap, index) => (
              // Two members can go by one display name: the place in the list tells them apart.
              <li key={`${index}-${gap.member}`}>
                <span className="font-medium text-white">{gap.member}</span>
                <span className="text-[var(--color-muted)]">
                  {" "}
                  · {n(gap.profiles, "profile")} · {n(gap.raffles, "raffle")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <MiscWarnings built={built} />
      {done ? (
        <div
          role="status"
          className="rounded-panel border border-[var(--color-good)]/40 bg-[var(--color-good)]/5 px-4 py-3 text-sm"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <p className="font-semibold text-white">
              {n(ready.length, "backup")} downloaded. Restore each one into its Shikari instance.
            </p>
            <CopyButton
              label={built.length === 1 ? "Copy summary" : "Copy all summaries"}
              text={built
                .flatMap((b) => (b.report ? [summaryText(b.position, b.fileName, b.report)] : []))
                .join("\n\n")}
            />
          </div>
          <p className="mt-1 text-[var(--color-muted)]">
            Pending profile changes are still pending — once the backups are loaded, confirm them on
            the admin{" "}
            <Link
              href="/admin/profiles"
              className="underline underline-offset-2 hover:text-[var(--color-fg)]"
            >
              Profiles page
            </Link>
            . If a download didn&rsquo;t start, use its Download again button.
          </p>
        </div>
      ) : (
        <div className="rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-4 py-3 text-sm">
          <p className="font-semibold text-white">Review before anything downloads.</p>
          <p className="mt-1 text-[var(--color-muted)]">
            This is exactly what each backup will hold. Nothing has been saved anywhere yet, and
            exporting won&rsquo;t confirm any pending changes.
          </p>
        </div>
      )}

      {built.map((b) => (
        <InstanceReview key={b.position} built={b} done={done} onDownload={() => onDownload(b)} />
      ))}

      <div className="flex flex-wrap items-center gap-3">
        {done ? (
          <button type="button" onClick={onStartOver} className={BUTTON_OUTLINE}>
            Start over
          </button>
        ) : (
          <>
            <button type="button" onClick={onBack} className={BUTTON_OUTLINE}>
              Back to setup
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={ready.length === 0}
              className={BUTTON_PRIMARY}
            >
              Confirm and download {n(ready.length, "backup")}
            </button>
            {blocked > 0 && (
              <Status tone="warn">
                {n(blocked, "instance")} can&rsquo;t be exported — see above.
              </Status>
            )}
          </>
        )}
      </div>
    </div>
  );
}
