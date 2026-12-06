import type { WebhookEmbed } from "@/lib/discord/webhook";
import { money } from "@/lib/money";
import { WINS_PER_ADDRESS } from "@/lib/marketplace/address-limit";
import { marketSiteLabel, productTitle, unitCount } from "@/lib/marketplace/listing-input";
import { raffleTimeLabel } from "@/lib/raffles/time";
import { plain } from "@/lib/services/messages";

/**
 * The words of every Marketplace message: the #marketplace posts and the DMs.
 *
 * Pure, and tested as text like the generation-services ones. Names, product titles and notes
 * are typed by people, so each goes through `plain()`; mentions never ping (allowed_mentions is
 * empty on every send).
 *
 * The #marketplace posts are embeds, one per post, each kind its own colour, so a run of
 * listings and claims reads as separate posts. A product's link is its embed's title -- never
 * bare text, which Discord would unfurl into a second card of the same product.
 */

type Product = { name: string; setName?: string | null; siteKey: string; qty: number };

/** A listed product: with its page and picture, when the seller gave them. */
type ListedProduct = Product & { url?: string | null; imageUrl?: string | null };

/** "2 × 30th Celebration Booster Bundle" -- a win's units and product, set first. */
export function unitsOf(product: Pick<Product, "name" | "setName" | "qty">): string {
  return `${product.qty > 1 ? `${product.qty} × ` : ""}${plain(productTitle(product))}`;
}

/** "3 wins", "1 win". */
const wins = (n: number) => `${n} win${n === 1 ? "" : "s"}`;

/** Okie red for a listing, and the site's good and warn colours for a claim and a last call. */
export const POST_COLORS = { listed: 0xe30613, claimed: 0x2af598, lastCall: 0xfbbf24 } as const;

/**
 * "Fri, Dec 4, 11:00 PM CT (in 5 hours)": Central, as the site shows it, then Discord's own
 * countdown, which it keeps current in every reader's client.
 */
function deadlineText(deadline: Date): string {
  return `${raffleTimeLabel(deadline)} (<t:${Math.floor(deadline.getTime() / 1000)}:R>)`;
}

/**
 * What a listing and its last call lead with -- how many wins there are and the fee for each, in
 * bold, side by side -- then the deadline. What a win buys and the retail price are second: they
 * go in the footer (`termsFooter`).
 */
function termFields(terms: { winsLabel: string; count: number; feeCents: number; deadline: Date }) {
  return [
    { name: terms.winsLabel, value: `**${terms.count}**`, inline: true },
    { name: "Fee", value: `**${money(terms.feeCents)}** per win`, inline: true },
    { name: "Claim and pay by", value: deadlineText(terms.deadline) },
  ];
}

/**
 * "2 units per win · $49.99 retail each": the secondary terms, small and grey under every post.
 * A footer is plain text: no escaping, and nothing in it is typed by anyone.
 */
function termsFooter(terms: { qty: number; priceCents: number }) {
  return { text: `${unitCount(terms.qty)} per win · ${money(terms.priceCents)} retail each` };
}

/** The post when wins are listed. `url` is the Marketplace, where they're claimed. */
export function listingEmbed(post: {
  sellerName: string;
  product: ListedProduct;
  count: number;
  priceCents: number;
  feeCents: number;
  deadline: Date;
  note: string | null;
  url: string;
}): WebhookEmbed {
  const { product } = post;
  return {
    color: POST_COLORS.listed,
    author: { name: `🆕 New listing · ${marketSiteLabel(product.siteKey)}` },
    title: plain(productTitle(product)),
    url: product.url || post.url,
    description: `From **${plain(post.sellerName)}** · [Claim on the Marketplace](${post.url})`,
    fields: [
      ...termFields({ winsLabel: "Wins listed", count: post.count, feeCents: post.feeCents, deadline: post.deadline }),
      ...(post.note ? [{ name: "Note", value: plain(post.note) }] : []),
    ],
    footer: termsFooter({ qty: product.qty, priceCents: post.priceCents }),
    thumbnail: product.imageUrl ? { url: product.imageUrl } : undefined,
  };
}

/**
 * The post when someone claims: who claimed what, then -- bold, like a listing's -- how many are
 * left and the fee, with the same footer.
 */
export function claimedEmbed(post: {
  buyerName: string;
  sellerName: string;
  product: Product;
  count: number;
  left: number;
  feeCents: number;
  priceCents: number;
  url: string;
}): WebhookEmbed {
  return {
    color: POST_COLORS.claimed,
    description:
      `🛒 **${plain(post.buyerName)}** claimed ${post.count > 1 ? `${wins(post.count)} of ` : ""}` +
      `**${plain(productTitle(post.product))}** from **${plain(post.sellerName)}**\n` +
      (post.left > 0
        ? `**${wins(post.left)} left** at **${money(post.feeCents)}** per win · [Claim on the Marketplace](${post.url})`
        : "**All claimed**"),
    footer: termsFooter({ qty: post.product.qty, priceCents: post.priceCents }),
  };
}

/** The post an hour before unclaimed wins close: laid out as the listing was, with what's left. */
export function lastCallEmbed(post: {
  sellerName: string;
  product: ListedProduct;
  left: number;
  feeCents: number;
  priceCents: number;
  deadline: Date;
  url: string;
}): WebhookEmbed {
  const { product } = post;
  return {
    color: POST_COLORS.lastCall,
    author: { name: `⏰ Last call · ${marketSiteLabel(product.siteKey)}` },
    title: plain(productTitle(product)),
    url: product.url || post.url,
    description: `From **${plain(post.sellerName)}** · [Claim on the Marketplace](${post.url})`,
    fields: termFields({ winsLabel: "Wins left", count: post.left, feeCents: post.feeCents, deadline: post.deadline }),
    footer: termsFooter({ qty: product.qty, priceCents: post.priceCents }),
    thumbnail: product.imageUrl ? { url: product.imageUrl } : undefined,
  };
}

/**
 * The seller's heads-up when a buyer went past the usual wins per address (address-limit.ts):
 * the buyer was warned, and ordering those is the seller's call. No address in a DM.
 */
function addressHeadsUp(buyerName: string, total: number | null | undefined, warned = true): string[] {
  if (!total) return [];
  return [
    `Heads up: ${plain(buyerName)} now has ${total} wins of this going to one address, past the usual ` +
      `${WINS_PER_ADDRESS} per address. ` +
      (warned
        ? "They were told the extra ones may be cancelled, and that it's your call whether to order them."
        : "That came from an edit to their profile or address book, so nobody warned them — it's your call " +
          "whether to order the extra ones."),
  ];
}

/**
 * To the seller, when someone claims their wins. The deadline is the listing's: the raffle's own,
 * so the fee is due by then and the seller still has time to check out.
 */
export function sellerClaimDm(dm: {
  buyerName: string;
  buyerId: string;
  product: Product;
  count: number;
  feeCents: number;
  deadline: Date;
  url: string;
  /** The most wins of this on one address, when the buyer went past the limit. */
  crowdedTotal?: number | null;
}): string {
  return [
    `**${plain(dm.buyerName)} claimed ${dm.count > 1 ? `${wins(dm.count)} of ` : "your win: "}${unitsOf(dm.product)}** (${marketSiteLabel(dm.product.siteKey)}).`,
    `They owe you **${money(dm.feeCents)}** by ${raffleTimeLabel(dm.deadline)}. You'll get a DM when they mark it paid.`,
    ...addressHeadsUp(dm.buyerName, dm.crowdedTotal),
    `Once it arrives, mark it received and check out with their details: <${dm.url}>`,
    `Questions? DM <@${dm.buyerId}>.`,
  ].join("\n");
}

/** To the buyer, as the receipt: what they claimed, what they owe and by when, how to pay. */
export function buyerClaimDm(dm: {
  sellerName: string;
  sellerId: string;
  product: Product;
  count: number;
  feeCents: number;
  deadline: Date;
  paymentLine: string;
  paymentNote: string | null;
  url: string;
}): string {
  const note = dm.paymentNote ? `\n-# ${plain(dm.paymentNote)}` : "";
  return [
    `**You claimed ${dm.count > 1 ? `${wins(dm.count)} of ` : ""}${unitsOf(dm.product)}** from ${plain(dm.sellerName)} (${marketSiteLabel(dm.product.siteKey)}).`,
    `You owe ${plain(dm.sellerName)} **${money(dm.feeCents)}** by ${raffleTimeLabel(dm.deadline)} — they order once it's paid.`,
    `Pay ${plain(dm.sellerName)}: ${dm.paymentLine}${note}`,
    "",
    `Sent it? Press **Mark paid** on the claim so they know: <${dm.url}>`,
    `Questions? DM <@${dm.sellerId}>.`,
  ].join("\n");
}

/** To the seller, when the buyer presses "Mark paid": check it arrived, then order in time. */
export function buyerPaidDm(dm: {
  buyerName: string;
  buyerId: string;
  product: Product;
  count: number;
  feeCents: number;
  deadline: Date;
  url: string;
}): string {
  return [
    `**${plain(dm.buyerName)} marked the ${money(dm.feeCents)} fee paid** for ${dm.count > 1 ? `${wins(dm.count)} of ` : ""}${unitsOf(dm.product)}.`,
    `Check it arrived, mark it received, then check out by ${raffleTimeLabel(dm.deadline)}: <${dm.url}>`,
    `Not there? DM <@${dm.buyerId}>.`,
  ].join("\n");
}

/** To the seller, when a buyer switches the card or address on claims not yet ordered. */
export function checkoutChangedDm(dm: {
  buyerName: string;
  product: Product;
  count: number;
  /** Which win, as the claim's page numbers it, when only one of several changed. */
  win?: number | null;
  url: string;
  /** The most wins of this on one address, when the change went past the limit. */
  crowdedTotal?: number | null;
  /**
   * It came from the buyer saving the profile, address or card the claim was copied from
   * (claim-refresh.ts), not from them changing the claim -- so nothing asked them about the limit.
   */
  edited?: boolean;
}): string {
  const which = dm.win ? `win ${dm.win} of ` : dm.count > 1 ? `${wins(dm.count)} of ` : "their claim on ";
  const did = dm.edited ? "updated the checkout details" : "changed the checkout details";
  return [
    `**${plain(dm.buyerName)} ${did}** on ${which}${unitsOf(dm.product)}.`,
    ...addressHeadsUp(dm.buyerName, dm.crowdedTotal, !dm.edited),
    `If you'd already exported or copied them, use the new ones: <${dm.url}>`,
  ].join("\n");
}

/** To the buyer, when the order goes through. */
export function orderedDm(dm: { product: Product; orderNumber: string | null; url: string }): string {
  const order = dm.orderNumber ? ` — order ${plain(dm.orderNumber)}` : "";
  return [`**Your ${unitsOf(dm.product)} was ordered**${order}.`, `Follow it here: <${dm.url}>`].join("\n");
}

/**
 * To the buyer, when the seller's order emails moved their claims along. One DM per claim
 * batch and step, however many wins it covers.
 */
export function progressDm(dm: {
  step: "ORDERED" | "SHIPPED" | "DELIVERED";
  product: Product;
  count: number;
  orderNumbers: string[];
  trackingLinks: string[];
  /** Target called it a preorder. */
  preorder?: boolean;
  /** "Arrives Thu, Nov 12", "Releases Fri, Dec 11". */
  estimate?: string | null;
  url: string;
}): string {
  const what = dm.count > 1 ? `${dm.count} of your wins of ${unitsOf(dm.product)}` : `Your ${unitsOf(dm.product)}`;
  const preordered = dm.step === "ORDERED" && dm.preorder;
  const verb = preordered ? "preordered" : { ORDERED: "ordered", SHIPPED: "shipped", DELIVERED: "delivered" }[dm.step];
  const be = dm.step === "SHIPPED" ? "" : dm.count > 1 ? "were " : "was ";
  const orders = dm.step === "ORDERED" && dm.orderNumbers.length
    ? ` — order${dm.orderNumbers.length > 1 ? "s" : ""} ${dm.orderNumbers.slice(0, 5).map(plain).join(", ")}`
    : "";
  const lines = [`**${what} ${be}${verb}**${orders}.`];
  if (dm.estimate && dm.step !== "DELIVERED") lines.push(`${plain(dm.estimate)}.`);
  if (preordered) {
    lines.push(`${marketSiteLabel(dm.product.siteKey)} charges the card about a week before it releases — keep that card able to pay.`);
  }
  for (const link of dm.trackingLinks.slice(0, 3)) lines.push(`Track it: <${link}>`);
  lines.push(`-# From ${marketSiteLabel(dm.product.siteKey)}'s emails to the seller. Follow it here: <${dm.url}>`);
  return lines.join("\n");
}

/** The order emails that are news without moving a claim along. */
export type OrderUpdate = "delayed" | "release_moved" | "payment_soon";

/**
 * To the buyer, when the seller's order emails say their order is late, its release date
 * moved, or the preorder's card is about to be charged. One DM per claim batch and kind.
 */
export function orderUpdateDm(dm: {
  kind: OrderUpdate;
  product: Product;
  count: number;
  /** "Arrives Thu, Nov 19", "Releases Fri, Dec 11". */
  estimate: string | null;
  sellerId: string;
  url: string;
}): string {
  const site = marketSiteLabel(dm.product.siteKey);
  const what = dm.count > 1 ? `${dm.count} of your wins of ${unitsOf(dm.product)}` : `your ${unitsOf(dm.product)}`;
  const date = dm.estimate ? plain(dm.estimate.replace(/^(?:Arrives|Releases) /, "")) : null;
  const lines: string[] = [];
  if (dm.kind === "delayed") {
    lines.push(`**${site} says ${what} may arrive late**${date ? ` — the new estimate is ${date}` : ""}.`);
    lines.push("It hasn't shipped yet; you'll hear when it does.");
  } else if (dm.kind === "release_moved") {
    lines.push(`**${site} changed the release date** of ${what}${date ? ` — it's now ${date}` : ""}.`);
  } else {
    lines.push(`**${site} will charge the card for ${what} soon**${date ? ` — about a week before it releases on ${date}` : ""}.`);
    lines.push(`Make sure that card can pay, or ${site} may cancel the order. Card trouble? Tell <@${dm.sellerId}> now.`);
  }
  lines.push(`-# From ${site}'s emails to the seller. Follow it here: <${dm.url}>`);
  return lines.join("\n");
}

/** To the seller, when one of their order emails says a claimed order was cancelled. */
export function orderCancelledDm(dm: { product: Product; orderNumber: string; buyerName: string; url: string }): string {
  return [
    `**${marketSiteLabel(dm.product.siteKey)} says order ${plain(dm.orderNumber)} was cancelled** — that's ${plain(dm.buyerName)}'s claim on ${unitsOf(dm.product)}.`,
    `If that's right, cancel the claim so they know where they stand: <${dm.url}>`,
  ].join("\n");
}

/** To the buyer, when the seller cancels their claim. */
export function claimCancelledDm(dm: {
  product: Product;
  sellerName: string;
  sellerId: string;
  reason: string | null;
  feePaid: boolean;
  url: string;
}): string {
  const reason = dm.reason ? `: ${plain(dm.reason)}` : ".";
  const money_ = dm.feePaid
    ? `You'd paid the fee — sort out the refund with <@${dm.sellerId}>.`
    : "You don't owe the fee for it.";
  return [
    `**Your claim on ${unitsOf(dm.product)} was cancelled** by ${plain(dm.sellerName)}${reason}`,
    money_,
    `Details: <${dm.url}>`,
  ].join("\n");
}
