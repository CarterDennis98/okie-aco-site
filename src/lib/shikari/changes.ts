import {
  byChange,
  count,
  filled,
  named,
  profilesRow,
  sentence,
  tally,
  type ChangeRow,
  type Changes,
  type ProfileChange,
} from "@/lib/export/changes";
import { MISC_LINE } from "@/lib/products/misc-line";
import { summaryText } from "@/lib/shikari/summary";
import { TARGET_GROUP, groupKey } from "@/lib/shikari/snapshot";
import type {
  BuildReport,
  CheckoutReport,
  ProfileLine,
  RaffleGap,
  WatchdogReport,
} from "@/lib/shikari/types";

/** A rebuilt Shikari backup, as far as its Changes tab goes. */
export type ShikariBuild = {
  position: number;
  fileName: string;
  report: BuildReport;
  /** Every product it runs, by TCIN. */
  products: Record<string, string>;
  /** Whether it runs the Miscellaneous line, and how many of its profiles picked from it. */
  misc: { runs: boolean; picked: number };
  raffleGaps: RaffleGap[];
  /** Its backup is from a newer Shikari than the export was built against. */
  newerVersion: boolean;
};

/**
 * What the export changes in one Shikari backup. `lineElsewhere`: another Shikari instance is set
 * to run the Miscellaneous line, so one that isn't may have been left out by mistake.
 */
export function shikariChanges(build: ShikariBuild, lineElsewhere: boolean): Changes {
  const { report: r } = build;
  const name = (sku: string) => build.products[sku] ?? `SKU ${sku}`;
  return {
    checks: checks(build, lineElsewhere),
    profiles: [{ title: "Profiles", rows: profiles(r) }],
    sections: filled([
      {
        title: "Tasks",
        rows: [
          ...taskRows(r.checkout, name),
          ...profilesRow("Picked no products, so no task", r.checkout.noProducts),
          ...profilesRow("Not in this backup, so no task", r.checkout.missingProfile),
          ...watchdogRows(r.watchdogs, name),
        ],
      },
      {
        title: `${MISC_LINE} tasks`,
        rows: r.misc
          ? [...taskRows(r.misc.checkout, name), ...watchdogRows(r.misc.watchdogs, name)]
          : [],
      },
      { title: "Raffles", rows: raffleRows(r) },
      { title: "Everything else", rows: otherRows(r) },
    ]),
    text: summaryText(build.position, build.fileName, r),
  };
}

function checks(build: ShikariBuild, lineElsewhere: boolean): string[] {
  const { report: r, misc, raffleGaps } = build;
  const said: string[] = [];
  if (build.newerVersion)
    said.push(
      "This backup is from a newer Shikari than this export knows. Check the changes closely.",
    );
  if (r.taskGroup && Object.keys(build.products).length === 0)
    said.push("No Target products are listed, so the checkout tasks have nothing to run.");
  if (raffleGaps.length > 0)
    said.push(
      `Entered in a raffle but not ticked in Members: ${raffleGaps
        .map((gap) => `${gap.member} (${count(gap.profiles, "profile")})`)
        .join(", ")}.`,
    );
  if (misc.runs) {
    const tasks = r.misc
      ? r.misc.checkout.added.length + r.misc.checkout.changed.length + r.misc.checkout.unchanged
      : 0;
    said.push(
      tasks > 0
        ? `${MISC_LINE} tasks can be on Valor 2 too. Start them on one bot only, or members are checked out twice.`
        : `Nobody on this instance picked a ${MISC_LINE} product.`,
    );
  } else if (misc.picked > 0 && lineElsewhere) {
    said.push(
      `${count(misc.picked, "profile")} picked ${MISC_LINE} products, which this instance doesn’t run.`,
    );
  }
  return [...said, ...r.warnings];
}

function profiles(r: BuildReport): ProfileChange[] {
  const why = (line: ProfileLine) => {
    const from =
      line.group && groupKey(line.group) !== groupKey(TARGET_GROUP) ? ` (${line.group})` : "";
    return line.why ? sentence(line.why) + from : undefined;
  };
  const rows = (change: string, lines: ProfileLine[]) =>
    lines.map((line) => ({ name: line.name, change, details: why(line) }));
  return [
    ...rows("New", r.profiles.added),
    ...rows("Activated", r.profiles.activated),
    ...r.profiles.updated.map((line) => ({
      name: line.name,
      change: "Updated",
      details: line.fields?.length ? sentence(line.fields.join(", ")) : undefined,
    })),
    ...rows("Deactivated", r.profiles.deactivated),
    ...rows("Removed", r.profiles.removed),
  ];
}

/** What else can change about a task, where the build's word for it needs more to stand alone. */
const OTHER: Record<string, string> = {
  "proxy group": "New proxies",
  "app password": "New app password",
};

function taskRows(checkout: CheckoutReport, name: (sku: string) => string): ChangeRow[] {
  return [
    ...byChange(
      checkout.changed.flatMap(({ profile, added, removed, qty, other }) => [
        ...added.map((sku) => ({ what: `Added ${name(sku)}`, profile })),
        ...removed.map((sku) => ({ what: `Removed ${name(sku)}`, profile })),
        ...qty.map((q) => ({
          what: `${name(q.sku)}: ${q.from ?? "no quantity"} to ${q.to ?? "no quantity"}`,
          profile,
        })),
        ...other.map((what) => ({ what: OTHER[what] ?? sentence(what), profile })),
      ]),
    ),
    ...profilesRow(
      "New tasks",
      checkout.added.map((t) => `${t.profile} (${count(t.skus, "product")})`),
    ),
    ...profilesRow(
      "Removed tasks",
      checkout.removed.map((t) => t.profile),
    ),
  ];
}

function watchdogRows(watchdogs: WatchdogReport, name: (sku: string) => string): ChangeRow[] {
  const { before, after, remote } = watchdogs;
  if (JSON.stringify(before) === JSON.stringify(after) && remote.before === remote.after) return [];
  return [
    {
      label: "Watchdogs",
      value: `${after.length} on products, ${remote.after} remote`,
      names: after.map((list) => ({
        label: list.interval ? `${list.interval} ms` : "No delay",
        items: list.skus.map(name),
      })),
    },
  ];
}

/**
 * A line per raffle group, opening to its raffles. "To enter" is the number to act on: on the
 * line, the tasks to start once the backup is loaded; on a raffle, the profiles still to enter.
 */
function raffleRows({ raffles }: BuildReport): ChangeRow[] {
  const progress = (of: { entering: number; checking: number }) =>
    tally([
      [of.entering, "to enter"],
      [of.checking, "checking status"],
    ]);
  return [
    ...raffles.groups.map((g) => ({
      label: g.name,
      value: `${count(g.entering + g.checking, "task")}: ${progress(g)}`,
      names: named([
        ["Raffles", g.raffles.map((raffle) => `${raffle.name} (${progress(raffle)})`)],
        ["Renamed from", g.renamedFrom ? [g.renamedFrom] : []],
        ["New", g.added],
        ["Changed", g.changed.map((c) => `${c.profile} (${c.what.join(", ")})`)],
        ["Removed", g.removed],
        ["Won, left as they are", g.won],
      ]),
    })),
    ...raffles.removed.map((g) => ({
      label: `Removed ${g.name}`,
      value: count(g.tasks, "task"),
      names: [{ items: [sentence(g.why)] }],
    })),
    ...profilesRow("Not in this backup, so not entered", raffles.missingProfile),
    ...(raffles.missingLogin.length > 0
      ? [
          {
            label: "Raffle-only logins not entered",
            value: count(raffles.missingLogin.length, "login"),
            names: [{ items: raffles.missingLogin }],
          },
        ]
      : []),
  ];
}

function otherRows(r: BuildReport): ChangeRow[] {
  const row = (label: string, value: string, names: ChangeRow["names"] = []): ChangeRow[] =>
    value ? [{ label, value, names }] : [];
  const list = (label: string, items: string[]) =>
    row(label, items.length > 0 ? items.join(", ") : "");
  const newGroups = [
    ...(r.taskGroup?.created ? [r.taskGroup.name] : []),
    ...(r.misc?.created ? [r.misc.name] : []),
  ];
  return [
    ...row(
      "Logins",
      tally([
        [r.accounts.added.length, "new"],
        [
          r.accounts.updated.length,
          r.accounts.updated.length === 1 ? "new password" : "new passwords",
        ],
        [r.accounts.removed, "removed"],
        [r.accounts.noPassword.length, "with no password saved"],
      ]),
      named([
        ["New", r.accounts.added],
        ["New password", r.accounts.updated],
        ["No password saved", r.accounts.noPassword],
      ]),
    ),
    ...row(
      "App passwords",
      tally([
        [r.imap.added.length, "new"],
        [r.imap.updated.length, "updated"],
        [r.imap.removed, "removed"],
      ]),
      named([
        ["New", r.imap.added],
        ["Updated", r.imap.updated],
      ]),
    ),
    ...r.proxies.flatMap((p) =>
      row(
        `${p.group} proxies`,
        `${p.before.toLocaleString("en-US")} to ${p.after.toLocaleString("en-US")}`,
      ),
    ),
    ...row(
      "Profile wipes",
      tally([
        [r.wipes.added.length, "new"],
        [r.wipes.kept.length, "not run yet"],
      ]),
      named([
        ["New", r.wipes.added.map((w) => (w.why ? `${w.name} (${w.why})` : w.name))],
        ["Not run yet", r.wipes.kept.map((w) => w.name)],
      ]),
    ),
    ...(r.taskGroup?.renamedFrom
      ? row(`Task group ${r.taskGroup.renamedFrom}`, `Renamed ${r.taskGroup.name}`)
      : []),
    ...list("New task groups", newGroups),
    ...list("Removed groups", [...r.groupsRemoved.profile, ...r.groupsRemoved.task]),
    ...profilesRow("Removed second copies", r.profiles.duplicates),
    ...row(
      "Removed unused addresses and cards",
      r.strays > 0 ? r.strays.toLocaleString("en-US") : "",
    ),
  ];
}
