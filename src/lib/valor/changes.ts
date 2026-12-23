import {
  byChange,
  filled,
  named,
  profilesRow,
  sentence,
  tally,
  count,
  type ChangeRow,
  type Changes,
  type ProfileChange,
} from "@/lib/export/changes";
import { MISC_LINE } from "@/lib/products/misc-line";
import type {
  MiscReport,
  MiscTaskLine,
  ProfilesReport,
  TaskGroupReport,
  ValorProfileLine,
  ValorReport,
} from "@/lib/valor/types";

/** What the export changes in one Valor backup. */
export function valorChanges(
  r: ValorReport,
  /** Product names, by SKU. */
  products: Record<string, string>,
  /** Said before the build's own warnings. */
  checks: string[],
): Changes {
  // A task set up to be copied from watches a word rather than a SKU.
  const name = (sku: string) => products[sku] ?? (/\d/.test(sku) ? `SKU ${sku}` : `“${sku}”`);
  return {
    checks: [...checks, ...r.warnings],
    profiles: [
      { title: "Pokémon Center profiles", rows: profiles(r.pkc.profiles) },
      ...(r.misc
        ? [{ title: "Target profiles", rows: profiles(r.misc.profiles, r.misc.skipped) }]
        : []),
    ],
    sections: filled([
      { title: "Pokémon Center tasks", rows: pkcRows(r, name) },
      ...(r.misc
        ? [
            { title: `${MISC_LINE} tasks`, rows: miscRows(r.misc, name) },
            { title: "Everything else", rows: otherRows(r.misc) },
          ]
        : []),
    ]),
  };
}

function profiles(
  report: Omit<ProfilesReport, "moved"> & { moved?: ValorProfileLine[] },
  skipped: ValorProfileLine[] = [],
): ProfileChange[] {
  const rows = (change: string, lines: ValorProfileLine[]) =>
    lines.map((line) => {
      const details = line.fields?.length ? line.fields.join(", ") : line.why;
      return { name: line.name, change, details: details && sentence(details) };
    });
  const removed = new Set(report.removed.map((line) => line.name));
  return [
    ...rows("New", report.added),
    ...rows("Updated", report.updated),
    ...rows("Moved", report.moved ?? []).map((row) => ({
      ...row,
      details: row.details ?? "Between the main and backup bots",
    })),
    // One that was here before is removed, for the same reason.
    ...rows(
      "Skipped",
      skipped.filter((line) => !removed.has(line.name)),
    ),
    ...rows("Removed", report.removed),
  ];
}

function pkcRows(r: ValorReport, name: (sku: string) => string): ChangeRow[] {
  const change = (g: TaskGroupReport) =>
    tally([
      [g.added.length, "new"],
      [g.removed.length, "removed"],
      [g.renamed, "renamed"],
      [g.retargeted ?? 0, "changed"],
    ]);
  const row = (label: string, g: TaskGroupReport): ChangeRow[] => {
    const value = change(g);
    if (!value) return [];
    return [
      {
        label,
        value: g.emptied ? count(g.removed.length, "task") + " removed" : value,
        names: named([
          ["Task group", g.skus ? [g.name] : []],
          ["Proxies", g.proxy ? [g.proxy] : []],
          ["New", g.added],
          ["Removed", g.emptied ? [] : g.removed],
        ]),
      },
    ];
  };
  return [
    ...r.pkc.skuGroups.flatMap((g) => row((g.skus ?? []).map(name).join(", "), g)),
    ...r.pkc.taskGroups.flatMap((g) => row(g.name, g)),
    ...r.pkc.removedGroups.map((g) => ({
      label: `Removed ${g.name}`,
      value: count(g.tasks, "task"),
      names: [],
    })),
    ...(r.pkc.mode === "skus"
      ? profilesRow(
          "Signed up for nothing, so no task",
          r.pkc.idle.map((line) => line.name),
        )
      : []),
  ];
}

function miscRows({ tasks }: MiscReport, name: (sku: string) => string): ChangeRow[] {
  const qty = (lines: MiscTaskLine[]) =>
    new Map(lines.flatMap((line) => line.skus.map((sku) => [sku, line.qty] as const)));
  const products = (lines: MiscTaskLine[]) => count(qty(lines).size, "product");
  const kept = tasks.changed.filter((c) => c.before.length > 0 && c.after.length > 0);
  return [
    ...byChange(
      kept.flatMap(({ profile, ...c }) => {
        const [before, after] = [qty(c.before), qty(c.after)];
        return [
          ...[...after.keys()]
            .filter((sku) => !before.has(sku))
            .map((sku) => ({ what: `Added ${name(sku)}`, profile })),
          ...[...before.keys()]
            .filter((sku) => !after.has(sku))
            .map((sku) => ({ what: `Removed ${name(sku)}`, profile })),
          ...[...after]
            .filter(([sku, to]) => before.has(sku) && before.get(sku) !== to)
            .map(([sku, to]) => ({ what: `${name(sku)}: ${before.get(sku)} to ${to}`, profile })),
        ];
      }),
    ),
    ...profilesRow(
      "New tasks",
      tasks.changed
        .filter((c) => c.before.length === 0)
        .map((c) => `${c.profile} (${products(c.after)})`),
    ),
    ...profilesRow(
      "Removed tasks",
      tasks.changed.filter((c) => c.after.length === 0).map((c) => c.profile),
    ),
  ];
}

function otherRows({ accounts, imap }: MiscReport): ChangeRow[] {
  const row = (label: string, value: string, names: ChangeRow["names"]): ChangeRow[] =>
    value ? [{ label, value, names }] : [];
  return [
    ...row(
      "Logins",
      tally([
        [accounts.added.length, "new"],
        [accounts.updated.length, accounts.updated.length === 1 ? "new password" : "new passwords"],
        [accounts.removed, "removed"],
      ]),
      named([
        ["New", accounts.added],
        ["New password", accounts.updated],
      ]),
    ),
    ...row(
      "App passwords",
      tally([
        [imap.added.length, "new"],
        [imap.updated.length, "updated"],
        [imap.removed, "removed"],
      ]),
      named([
        ["New", imap.added],
        ["Updated", imap.updated],
      ]),
    ),
  ];
}
