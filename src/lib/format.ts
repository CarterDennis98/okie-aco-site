/** Presentation helpers. No money formatting here -- see money.ts. */

/** Central, where every drop is named. */
const ZONE = "America/Chicago";

/** "3 minutes ago", "2 hours ago", "yesterday". Coarse on purpose. */
export function relativeTime(date: Date, now: Date = new Date()): string {
  const seconds = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (minutes < 60) return minutes <= 1 ? "just now" : `${minutes} minutes ago`;
  if (hours < 24) return hours === 1 ? "an hour ago" : `${hours} hours ago`;
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;

  const months = Math.floor(days / 30);
  return months === 1 ? "last month" : `${months} months ago`;
}

/** "Dec 18", in Central, with the year once it isn't this one: "Dec 18, 2025". */
export function shortDate(date: Date, now: Date = new Date()): string {
  const year = (d: Date) => d.toLocaleDateString("en-US", { year: "numeric", timeZone: ZONE });
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: year(date) === year(now) ? undefined : "numeric",
    timeZone: ZONE,
  });
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}

/** "A", "A and B", "A, B and C" -- a list a person reads, not an array dumped on screen. */
export function listNames(names: readonly string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * "Target 12/18/2026": a drop as it's shown. Its stored name, which Discord's messages use too,
 * has a dot in the middle.
 */
export function dropName(label: string): string {
  return label.replace(" · ", " ");
}

/** "12/18/2026", "Premium Bandai 9/27/2026": a name with no need of the date beside it. */
export function namesItsDate(label: string): boolean {
  return /\d{1,2}\/\d{1,2}\/\d{4}/.test(label);
}

/** Thousands separators, for the headline counters. */
export function count(n: number): string {
  return n.toLocaleString("en-US");
}

/** "Rook (@rook.sells)": the username too, when it isn't just the display name again. */
export function person(name: string, username: string | null): string {
  return username && username.toLowerCase() !== name.toLowerCase()
    ? `${name} (@${username})`
    : name;
}
