import type { BuildReport, ProfileLine } from "@/lib/shikari/types";

/**
 * What an export changes, as text to paste into a note or a Discord post: which profiles are
 * NEW, ACTIVATED, UPDATED, DEACTIVATED or REMOVED -- the part an operator acts on, or tells
 * members about -- and what else was cleared out. Names and reasons only, never a secret.
 *
 * "Running" is what activated and deactivated turn on: a profile with a Target checkout task
 * that has products to check out, before the export and after it.
 */

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Names gathered under a heading each, the biggest heading first. */
function gathered(lines: ProfileLine[], heading: (line: ProfileLine) => string): string[] {
  const groups = new Map<string, ProfileLine[]>();
  for (const line of lines) groups.set(heading(line), [...(groups.get(heading(line)) ?? []), line]);
  return [...groups]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([label, list]) => `- ${label}: ${list.map((l) => l.name).join(", ")}`);
}

/** One profile a line: "- alice - 1 (alice): CVV". */
function listed(lines: ProfileLine[]): string[] {
  return lines.map((line) => {
    const more = line.fields?.length ? line.fields.join(", ") : line.why;
    return `- ${line.name}${line.owner ? ` (${line.owner})` : ""}${more ? `: ${more}` : ""}`;
  });
}

/** What else went, besides profiles: logins, app passwords, old wipes, strays, groups. */
function alsoRemoved(report: BuildReport): string[] {
  const groups = [
    ...report.groupsRemoved.profile,
    ...report.groupsRemoved.task,
    ...report.raffles.removed.map((g) => g.name),
  ];
  return [
    ...(report.accounts.removed ? [n(report.accounts.removed, "login")] : []),
    ...(report.imap.removed ? [n(report.imap.removed, "app password")] : []),
    ...(report.wipes.removed ? [n(report.wipes.removed, "old wipe task")] : []),
    ...(report.strays
      ? [n(report.strays, "unused address or card", "unused addresses and cards")]
      : []),
    ...(groups.length > 0
      ? [`${groups.length === 1 ? "group" : "groups"} ${groups.map((g) => `“${g}”`).join(", ")}`]
      : []),
  ];
}

export function summaryText(position: number, fileName: string, report: BuildReport): string {
  const p = report.profiles;
  const sections: { title: string; lines: ProfileLine[]; text: string[] }[] = [
    { title: "New", lines: p.added, text: listed(p.added) },
    { title: "Activated", lines: p.activated, text: listed(p.activated) },
    { title: "Updated", lines: p.updated, text: listed(p.updated) },
    {
      title: "Deactivated",
      lines: p.deactivated,
      text: gathered(p.deactivated, (line) => line.why ?? "no reason given"),
    },
    {
      title: "Removed",
      lines: p.removed,
      text: gathered(
        p.removed.map((line) =>
          line.why ? { ...line, name: `${line.name} (${line.why})` } : line,
        ),
        (line) => `from “${line.group ?? "?"}”`,
      ),
    },
  ];
  const changed = sections.filter((s) => s.lines.length > 0);
  const counts = [
    ...changed.map((s) => `${s.lines.length} ${s.title.toLowerCase()}`),
    ...(p.unchanged > 0 ? [`${p.unchanged} unchanged`] : []),
  ];
  const also = alsoRemoved(report);
  return [
    `Shikari ${position}, ${fileName}`,
    counts.join(", ") || "No profile changes",
    ...changed.flatMap((s) => ["", `${s.title} (${s.lines.length})`, ...s.text]),
    ...(also.length > 0 ? ["", `Also taken out: ${also.join(", ")}.`] : []),
  ].join("\n");
}
