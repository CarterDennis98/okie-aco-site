import { unitCount } from "@/lib/marketplace/listing-input";

/**
 * How a claim is summed up for the buyer, one property to a line: on the Marketplace's My claims
 * list and at the top of a claim's own page. Plain text.
 */

/**
 * How many wins, and what each one buys: "2 units", "2 wins, 1 unit each". Said on a line of its
 * own rather than as "2 wins of 2 ×" in front of the product's name, where it read as part of the
 * name (see unitCount). Wins cancelled since are counted after it, unless all of them were: the
 * status already says so.
 */
export function winsLine(wins: number, qty: number, cancelled = 0): string {
  const line = wins > 1 ? `${wins} wins, ${unitCount(qty)} each` : unitCount(qty);
  return cancelled > 0 && cancelled < wins ? `${line} · ${cancelled} cancelled` : line;
}

/**
 * What the seller checks out with, each profile or address once: "jint4ma", "jint4ma, jint4ma - 2".
 * A profile's label starts with its retailer ("Target · jint4ma"), left off where that's the
 * listing's own site, which is said on a line of its own. Past three, the first two and how many
 * more.
 */
export function checkoutLine(sources: string[], siteLabel: string): string {
  const prefix = `${siteLabel} · `;
  const names = [
    ...new Set(
      sources.map((source) => (source.startsWith(prefix) ? source.slice(prefix.length) : source)),
    ),
  ];
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} + ${names.length - 2} more`;
}

/**
 * When it's due, as the order emails had it, split into a label and a date: "Arrives Thu, Dec 24"
 * is { label: "Arrives", date: "Thu, Dec 24" }, and a preorder's "Releases Fri, Dec 11" likewise.
 * Anything else is labelled "Due".
 */
export function dueLine(estimate: string): { label: string; date: string } {
  const text = estimate.trim();
  const match = /^(Arrives|Releases)\s+(.+)$/.exec(text);
  return match ? { label: match[1], date: match[2] } : { label: "Due", date: text };
}
