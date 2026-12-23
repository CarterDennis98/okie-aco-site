/**
 * What an export changes in one instance's backup, in the words its Changes tab shows. Each bot
 * turns its own build report into this (shikari/changes.ts, valor/changes.ts), so the page draws
 * both the same way.
 *
 * A change many profiles share is one line with how many, and opens to who.
 */

/** A profile that changed: "rowan - 2", "Updated", "New card, CVV". */
export type ProfileChange = { name: string; change: string; details?: string };

export type ChangeRow = {
  label: string;
  value: string;
  /** What the line opens to. Empty: the line says it all. */
  names: { label?: string; items: string[] }[];
};

export type Changes = {
  /** Worth reading before downloading. None of them stop it. */
  checks: string[];
  profiles: { title: string; rows: ProfileChange[] }[];
  sections: { title: string; rows: ChangeRow[] }[];
  /** The same, as text to paste somewhere. */
  text?: string;
};

export const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "3 new, 2 removed", leaving out the zeroes. Empty when they all are. */
export const tally = (parts: [number, string][]) =>
  parts
    .filter(([n]) => n > 0)
    .map(([n, what]) => `${n.toLocaleString("en-US")} ${what}`)
    .join(", ");

export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Lists of names that aren't empty. */
export const named = (lists: [string, string[]][]): ChangeRow["names"] =>
  lists.filter(([, items]) => items.length > 0).map(([label, items]) => ({ label, items }));

/** A line that says how many profiles, and opens to which. Nothing when there are none. */
export const profilesRow = (label: string, items: string[]): ChangeRow[] =>
  items.length > 0 ? [{ label, value: count(items.length, "profile"), names: [{ items }] }] : [];

/** Each change once with everyone it happened to, the most profiles first. */
export function byChange(changes: { what: string; profile: string }[]): ChangeRow[] {
  const profiles = new Map<string, string[]>();
  for (const { what, profile } of changes)
    profiles.set(what, [...(profiles.get(what) ?? []), profile]);
  return [...profiles]
    .sort((a, b) => b[1].length - a[1].length)
    .flatMap(([what, items]) => profilesRow(what, items));
}

/** Sections with something in them. */
export const filled = (sections: Changes["sections"]) => sections.filter((s) => s.rows.length > 0);
