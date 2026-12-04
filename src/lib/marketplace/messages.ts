import { money } from "@/lib/money";
import { marketSiteLabel, productTitle } from "@/lib/marketplace/listing-input";
import { raffleTimeLabel } from "@/lib/raffles/time";
import { plain } from "@/lib/services/messages";

/**
 * The words of every Marketplace message: the #marketplace posts and the DMs.
 *
 * Pure, and tested as text like the generation-services ones. Names, product titles and notes
 * are typed by people, so each goes through `plain()`; mentions never ping (allowed_mentions is
 * empty on every send).
 */

type Product = { name: string; setName?: string | null; siteKey: string; qty: number };

/** "2 × 30th Celebration Booster Bundle" -- a win's units and product, set first. */
export function unitsOf(product: Pick<Product, "name" | "setName" | "qty">): string {
  return `${product.qty > 1 ? `${product.qty} × ` : ""}${plain(productTitle(product))}`;
}

/** "3 wins", "1 win". */
const wins = (n: number) => `${n} win${n === 1 ? "" : "s"}`;

/** The post when wins are listed. */
export function listingPost(post: {
  sellerName: string;
  product: Product;
  count: number;
  priceCents: number;
  feeCents: number;
  deadline: Date;
  note: string | null;
  url: string;
}): string {
  const note = post.note ? `\n-# ${plain(post.note)}` : "";
  return (
    `🆕 **${plain(post.sellerName)}** listed ${post.count > 1 ? `${wins(post.count)} of ` : "a win: "}` +
    `**${unitsOf(post.product)}** (${marketSiteLabel(post.product.siteKey)})\n` +
    `Fee **${money(post.feeCents)}** per win · retail ${money(post.priceCents)} each · ` +
    `claim and pay by ${raffleTimeLabel(post.deadline)}${note}\n<${post.url}>`
  );
}

/** The post when someone claims. */
export function claimedPost(post: {
  buyerName: string;
  sellerName: string;
  product: Product;
  count: number;
  left: number;
}): string {
  const left = post.left > 0 ? ` · ${post.left} left` : " · all claimed";
  return (
    `🛒 **${plain(post.buyerName)}** claimed ${post.count > 1 ? `${wins(post.count)} of ` : ""}` +
    `**${unitsOf(post.product)}** from **${plain(post.sellerName)}**${left}`
  );
}

/** The post an hour before unclaimed wins close. */
export function lastCallPost(post: {
  sellerName: string;
  product: Product;
  left: number;
  feeCents: number;
  deadline: Date;
  url: string;
}): string {
  return (
    `⏰ Last call: ${wins(post.left)} of **${unitsOf(post.product)}** from **${plain(post.sellerName)}** ` +
    `close ${raffleTimeLabel(post.deadline)} — fee **${money(post.feeCents)}** per win\n<${post.url}>`
  );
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
}): string {
  return [
    `**${plain(dm.buyerName)} claimed ${dm.count > 1 ? `${wins(dm.count)} of ` : "your win: "}${unitsOf(dm.product)}** (${marketSiteLabel(dm.product.siteKey)}).`,
    `They owe you **${money(dm.feeCents)}** by ${raffleTimeLabel(dm.deadline)}. You'll get a DM when they mark it paid.`,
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
}): string {
  const which = dm.win ? `win ${dm.win} of ` : dm.count > 1 ? `${wins(dm.count)} of ` : "their claim on ";
  return [
    `**${plain(dm.buyerName)} changed the checkout details** on ${which}${unitsOf(dm.product)}.`,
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
