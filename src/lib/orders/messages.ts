import type { OrderNewsKind } from "@/lib/orders/progress";
import { plain } from "@/lib/services/messages";

/**
 * The member's DM about their orders: one per check that found news, however many orders
 * moved -- grouped by what happened, each order on a line of its own. Pure.
 *
 * Every name in it was typed by someone or read from an email -- a product, a profile, a
 * carrier, a date -- so each goes through `plain()`. A tracking link is the carrier's own page
 * (progress.ts trackingHref), in angle brackets so Discord doesn't unfurl a card for each.
 */

export type OrderNews = {
  kind: OrderNewsKind;
  product: string;
  quantity: number;
  siteLabel: string;
  profileName: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  link: string | null;
  /** "Arrives Thu, Dec 18", "Releases Fri, Jan 9". */
  estimate: string | null;
};

const GROUPS: { kind: OrderNewsKind; heading: string }[] = [
  { kind: "shipped", heading: "Shipped" },
  { kind: "delivered", heading: "Delivered" },
  { kind: "delayed", heading: "Running late" },
  { kind: "release_moved", heading: "New release date" },
];

/** Discord's limit for a message is 2000 characters; this leaves room to spare. */
const MAX_LENGTH = 1900;

function line(news: OrderNews): string {
  const what = `${news.quantity > 1 ? `${news.quantity} × ` : ""}**${plain(news.product)}**`;
  const where = [plain(news.siteLabel), news.profileName ? plain(news.profileName) : null]
    .filter(Boolean)
    .join(", ");
  const extra: string[] = [];
  if (news.kind === "shipped") {
    const label = [news.carrier, news.trackingNumber]
      .filter(Boolean)
      .map((part) => plain(part as string))
      .join(" ");
    if (label && news.link) extra.push(`[${label}](<${news.link}>)`);
    else if (label) extra.push(label);
    // Pokémon Center's emails often link Narvar's page and give no number: a long URL otherwise.
    else if (news.link) extra.push(`[Track package](<${news.link}>)`);
  }
  if (news.estimate && news.kind !== "delivered") extra.push(plain(news.estimate));
  return `- ${what} — ${where}${extra.length ? ` · ${extra.join(" · ")}` : ""}`;
}

export function orderUpdatesDm(dm: { news: OrderNews[]; url: string }): string {
  const total = dm.news.length;
  const head =
    total === 1 ? "**An update on one of your orders**" : `**Updates on ${total} of your orders**`;
  const foot = `-# From the retailers' emails in your mailbox. All your orders, and the switch to stop these: <${dm.url}>`;

  const body: string[] = [];
  let length = head.length + foot.length + 2;
  let shown = 0;
  // Once one line doesn't fit, nothing after it goes either: the list stops, it doesn't skip.
  let full = false;
  for (const group of GROUPS) {
    const items = dm.news.filter((news) => news.kind === group.kind);
    if (items.length === 0 || full) continue;
    const heading = `**${group.heading}**`;
    // Room for the heading, its first line, and the "and N more" a cut list ends with.
    if (length + heading.length + line(items[0]).length + 60 > MAX_LENGTH) {
      full = true;
      continue;
    }
    body.push(heading);
    length += heading.length + 1;
    for (const news of items) {
      const text = line(news);
      if (length + text.length + 60 > MAX_LENGTH) {
        full = true;
        break;
      }
      body.push(text);
      length += text.length + 1;
      shown++;
    }
  }
  if (shown < total) body.push(`…and ${total - shown} more on your dashboard.`);
  return [head, ...body, foot].join("\n");
}
