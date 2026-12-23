import { createHash } from "node:crypto";
import { carrierOf, guessCarrier } from "@/lib/marketplace/carriers";
import type { TRACKED_SITES } from "@/lib/marketplace/listing-input";
import type { ParsedMail } from "@/lib/marketplace/mime";
import { parseCents } from "@/lib/money";
import { matchesMailHost } from "@/lib/vault/email-providers";

/**
 * What a retailer's email says about an order: which order, how far along it is, when it's due,
 * and what it came to.
 *
 * Built on the real thing (December 2026): Target's order placed, about to ship, delivered,
 * delayed and cancelled emails and its three preorder ones, and Pokémon Center's placed, on its
 * way, delivered (sent for it by Narvar) and cancelled ones -- most of them through iCloud's
 * Hide My Email. Each retailer's own subject lines are recognised first; the generic phrases
 * after them ("has shipped", "was delivered") are for wording they change without notice. And
 * nothing is called an order email without an order or tracking number in it, which is what
 * keeps sales emails out ("Deals just arrived!").
 *
 * Pure. The reader (imap-read.ts) brings the mail, mime.ts reads it, match.ts decides which
 * claim each one is about.
 */

/** The retailers whose order emails are read: listing-input.ts TRACKED_SITES. */
export type MarketSiteKey = (typeof TRACKED_SITES)[number];

export { TRACKED_SITES, tracksOrderEmails } from "@/lib/marketplace/listing-input";

export type OrderEmailKind =
  | "ordered"
  | "shipped"
  | "out_for_delivery"
  | "delivered"
  | "cancelled"
  /** Target: "There's a new estimated delivery date" -- not shipped yet, and later than it said. */
  | "delayed"
  /** Target: "Your preorder has a new release date". */
  | "release_moved"
  /** Target: "We'll process your preorder payment soon" -- the card is about to be charged. */
  | "payment_soon";

export type FoundTracking = { carrier: string | null; number: string | null; url: string | null };

export type OrderEmail = {
  messageId: string;
  at: Date;
  siteKey: MarketSiteKey;
  kind: OrderEmailKind;
  subject: string;
  orderNumbers: string[];
  tracking: FoundTracking[];
  /**
   * Target says so: its emails tell a preorder from an order. Never true for Pokémon Center,
   * whose confirmation thanks you "for placing a preorder" whatever was ordered.
   */
  preorder: boolean;
  /** When it's due, as the email has it: "Arrives Thu, Nov 12", "Releases Fri, Dec 11". */
  estimate: string | null;
  /** What the order came to, tax and shipping included. Only its confirmation says. */
  totalCents: number | null;
  recipients: string[];
  /** Subject and body, lowercased with whitespace collapsed: what a shipping address is looked for in. */
  haystack: string;
};

const SENDERS: { siteKey: MarketSiteKey; domains: string[] }[] = [
  // orders@oe.target.com and orders@oe1.target.com.
  { siteKey: "target", domains: ["target.com"] },
  // Pokémon Center's own mail comes from info@em.pokemon.com, its delivery notices from Narvar.
  { siteKey: "pokemon-center", domains: ["pokemoncenter.com", "pokemon.com", "pokemoncenter.narvar.com"] },
];

/**
 * The IMAP FROM terms that find both retailers' mail, relayed copies included: "pokemon" is in
 * em.pokemon.com, pokemoncenter.narvar.com, and Hide My Email's rewrites of both.
 */
export const RETAILER_SEARCH_TERMS = ["target", "pokemon"];

/**
 * A relay's rewrite of the sender: iCloud's Hide My Email turns `orders@oe.target.com` into
 * `orders_at_oe_target_com_k594hv84z473wy_ed4q2938@icloud.com`. `local` is lowercase.
 */
function relayedFrom(local: string, domain: string): boolean {
  const labels = domain.split(".").map((label) => label.replace(/[^a-z0-9-]/g, ""));
  return new RegExp(`_at_(?:[a-z0-9-]+[._])*${labels.join("[._]")}(?:[._]|$)`).test(local);
}

/** Whether a sender is one of these domains -- itself, or in a relay's rewrite of it. */
export function sentFrom(fromAddress: string | null, domains: readonly string[]): boolean {
  if (!fromAddress) return false;
  const address = fromAddress.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at <= 0) return false;
  const local = address.slice(0, at);
  const host = address.slice(at + 1);
  return domains.some((domain) => matchesMailHost(host, domain) || relayedFrom(local, domain));
}

/** The retailer an email is from, by its sender's domain -- or the domain left in a relay's rewrite of it. */
export function retailerOf(fromAddress: string | null): MarketSiteKey | null {
  return SENDERS.find((sender) => sentFrom(fromAddress, sender.domains))?.siteKey ?? null;
}

/** Each retailer's own subject lines, as they read in December 2026. */
const SUBJECTS: Record<MarketSiteKey, [OrderEmailKind, RegExp][]> = {
  target: [
    // "Sorry, we had to cancel order #102003933074602."
    ["cancelled", /\bhad to cancel\b/i],
    // "Items have arrived from order #102003906700812!"
    ["delivered", /\bitems? (?:have|has) arrived\b/i],
    // "Get ready for something special! Items from order #102003841271479are about to ship."
    // The label's made and the card charged: the tracking number is in it.
    ["shipped", /\b(?:about|ready) to ship\b/i],
    // "Your preorder has a new release date. Order #102003841700400."
    ["release_moved", /\bnew release date\b/i],
    // "Release day is getting closer! We'll process your preorder payment soon #102003841700400"
    ["payment_soon", /\bpre-?order payment\b|\brelease day is getting closer\b/i],
    // "There's a new estimated delivery date for an item from your order ending in 1930."
    ["delayed", /\bnew estimated delivery date\b/i],
    // "Thanks for shopping with us! Here's your order #:102003906587903." -- preorders too.
    ["ordered", /\bhere['’]s your order\b/i],
  ],
  "pokemon-center": [
    // "Thank you for shopping at PokemonCenter.com!" Its "Your Pokémon Center order is on its
    // way!", "Your package has been delivered!" and "Your order has been canceled" are worded
    // the way the general phrases below expect.
    ["ordered", /\bthank you for shopping at pok[eé]mon ?center\b/i],
  ],
};

/** Then the general phrases. First match wins, most final first: a "your order was cancelled" email also says "order". */
const KINDS: [OrderEmailKind, RegExp][] = [
  [
    "cancelled",
    /\bcancel(?:l?ed|lation|ling)\b|\b(?:could ?n[o'’]t|unable to|can[o'’]?t) (?:process|fulfill|complete) (?:your|the|this)\b/i,
  ],
  [
    "delivered",
    /\b(?:was|were|been|got|is|are) delivered\b|^delivered\b|\bdelivered[:!]|\byour (?:package|order|item|shipment)s? (?:has |have )?arrived\b/i,
  ],
  ["out_for_delivery", /\bout for delivery\b/i],
  [
    "shipped",
    /\b(?:has |have |was |were )?shipped\b|\bon (?:its|the|their) way\b|\bshipping (?:confirmation|update|notification)\b|\bis shipping\b|\bin transit\b/i,
  ],
  [
    "delayed",
    /\b(?:delivery|order|package|shipment)s? (?:may be |is |are |has been |have been )?delayed\b|\bnew (?:estimated )?delivery date\b/i,
  ],
  ["release_moved", /\bnew release date\b|\brelease date (?:has )?changed\b/i],
  ["payment_soon", /\bprocess (?:your|the) (?:pre-?order )?payment\b/i],
  [
    "ordered",
    /\border (?:confirmation|confirmed|received|placed|is confirmed)\b|\bthanks?(?: you)? for (?:your |the )?(?:order|purchase)\b|\bwe(?:['’]ve| have)? (?:got|received) your order\b|\byour order (?:#\s*)?[A-Z0-9-]*\s?(?:is confirmed|has been (?:placed|received|confirmed))\b/i,
  ],
];

/**
 * For the top of the body, when the subject doesn't say. Whole phrases only: a confirmation's
 * first lines can mention a "cancellation policy", say it'll "ship soon", or (Pokémon Center's)
 * ask you to update your card "to avoid order cancelation".
 */
const LEAD_KINDS: [OrderEmailKind, RegExp][] = [
  ["cancelled", /\b(?:has been|have been|hence been|was|were|is) cancel(?:l)?ed\b/i],
  [
    "delivered",
    /\b(?:was|were|has been|have been) delivered\b|\byour (?:package|order|item|shipment)s? (?:has |have )?arrived\b/i,
  ],
  ["out_for_delivery", /\bout for delivery\b/i],
  [
    "shipped",
    /\b(?:has|have) shipped\b|\b(?:is|are) on (?:its|their|the) way\b|\bgetting ready to ship\b|\bshipping label has been created\b/i,
  ],
  ["delayed", /\bdelivery may be delayed\b|\bestimated delivery date is now\b/i],
  ["release_moved", /\brelease date has changed\b/i],
  ["payment_soon", /\breauthorize a payment\b/i],
  [
    "ordered",
    /\bthanks?(?: you)? for (?:your |the )?(?:order|purchase)\b|\bthank you for placing an? (?:pre-?)?order\b|\bwe(?:['’]ve| have)? (?:got|received) your order\b|\border (?:is )?confirmed\b/i,
  ],
];

function subjectKind(siteKey: MarketSiteKey, subject: string): OrderEmailKind | null {
  for (const [kind, pattern] of SUBJECTS[siteKey]) if (pattern.test(subject)) return kind;
  for (const [kind, pattern] of KINDS) if (pattern.test(subject)) return kind;
  return null;
}

function kindOf(siteKey: MarketSiteKey, subject: string, text: string): OrderEmailKind | null {
  const fromSubject = subjectKind(siteKey, subject);
  if (fromSubject) return fromSubject;
  const lead = text.slice(0, 600);
  for (const [kind, pattern] of LEAD_KINDS) if (pattern.test(lead)) return kind;
  return null;
}

/** "#912-0024 7390", "912002473906163" -> the same key, for comparing a typed number with a read one. */
export function normalizeOrderNumber(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** The order numbers in some text, in each retailer's shape. */
export function orderNumbersIn(siteKey: MarketSiteKey, text: string): string[] {
  const found = new Set<string>();
  if (siteKey === "target") {
    // Fifteen digits, starting 1020: "Order #102003906587903", "order #:102003906587903", and in
    // one subject run into the next word -- "order #102003841271479are about to ship".
    for (const match of text.matchAll(/\border\b[^0-9\n]{0,12}?(\d{12,16})(?!\d)/gi)) found.add(match[1]);
    // And alone: "We'll process your preorder payment soon #102003841700400".
    for (const match of text.matchAll(/(?<!\d)((?:1020|9120)\d{11})(?!\d)/g)) found.add(match[1]);
  } else {
    // "Order Number: P0041835930".
    for (const match of text.matchAll(/\border\s*(?:number|no\.?|#|id)?\s*[:#]?\s*#?\s*([A-Z]{0,2}\d{8,12})(?![0-9A-Z])/gi)) {
      found.add(match[1].toUpperCase());
    }
  }
  return [...found].slice(0, 5);
}

/** Target's delay email names the order by its last four digits only: "your order ending in 1930". */
export function orderEndingIn(subject: string): string | null {
  return /\border ending in (\d{4})\b/i.exec(subject)?.[1] ?? null;
}

/** Subjects worth downloading the whole message for, when the retailer's own wording isn't recognised. */
const ORDERISH = /order|ship|deliver|cancel|track|package|arriv|on (?:its|the) way|confirm|receipt|purchase|thank/i;

/**
 * From headers alone: is this a retailer email that might be about an order? Every one of
 * Target's order emails puts the order number in its subject, so from Target that or a subject
 * it's known by is required -- its sales emails are many, and say "order" and "ship" all the time.
 */
export function worthReading(summary: { fromAddress: string | null; subject: string }): boolean {
  const siteKey = retailerOf(summary.fromAddress);
  if (!siteKey) return false;
  if (subjectKind(siteKey, summary.subject)) return true;
  if (siteKey === "target") {
    return orderNumbersIn(siteKey, summary.subject).length > 0 || orderEndingIn(summary.subject) !== null;
  }
  return ORDERISH.test(summary.subject);
}

const PREORDER = /\b(?:your|for your) pre-?orders?\b|\bpre-?orders?\(s\)|\bpre-?order(?:ed)? items?\b|\bpre-?order(?:['’]s)? release\b/i;

function preorderIn(siteKey: MarketSiteKey, kind: OrderEmailKind, words: string): boolean {
  if (siteKey !== "target") return false;
  return kind === "release_moved" || kind === "payment_soon" || PREORDER.test(words);
}

const WEEKDAY = String.raw`(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+`;
const MONTH = String.raw`(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?`;
const DATE = String.raw`(?:${WEEKDAY})?${MONTH}\s+\d{1,2}(?:,?\s+\d{4})?`;
const DATES = String.raw`${DATE}(?:\s*[-–—]\s*(?:${DATE}|\d{1,2}(?:,?\s+\d{4})?))?`;

/** Most telling first: a preorder's confirmation has an "Arrives" range, its later emails the release date. */
const ESTIMATES: [string, RegExp][] = [
  // "the release date has changed to Fri, Dec 11."
  ["Releases", new RegExp(String.raw`\brelease date has changed to (${DATE})`, "i")],
  // "charged a week before the item's release date, Dec 11, 2026."
  ["Releases", new RegExp(String.raw`\brelease date,?\s+(${DATE})`, "i")],
  // "The estimated delivery date is now Thu, Nov 19."
  ["Arrives", new RegExp(String.raw`\bestimated delivery date is now (${DATES})`, "i")],
  // "Arrives Thu, Nov 12", "Arrives Mon, Dec 7 - Thu, Dec 10".
  ["Arrives", new RegExp(String.raw`\barrives(?: by)?\s+(${DATES})`, "i")],
];

function estimateIn(words: string): string | null {
  for (const [label, pattern] of ESTIMATES) {
    const found = pattern.exec(words);
    if (!found) continue;
    const date = found[1]
      .replace(/\s+/g, " ")
      .replace(/\s*[-–—]\s*/g, " – ")
      .trim();
    return `${label} ${date}`.slice(0, 60);
  }
  return null;
}

/**
 * The "Order total" on a confirmation: Target's "Order total $105.23", Pokémon Center's "Order
 * Total $176.15". Never a subtotal, and never the payment in a shipping email, which can be for
 * part of an order.
 */
function totalIn(words: string): number | null {
  const found = /\border\s+total\s*:?\s*\$\s*(\d[\d,]{0,8}\.\d{2})(?!\d)/i.exec(words);
  return (found && parseCents(found[1])) || null;
}

const TRACKING_KEYS = /^(?:tracknum|tlabels|trknbr|tracknumbers?|tracking[_-]?(?:numbers?|id)?|inquirynumber\d?|number|tn)$/i;

const CARRIER_HOSTS: [string, string][] = [
  ["ups.com", "UPS"],
  ["usps.com", "USPS"],
  ["fedex.com", "FedEx"],
  ["ontrac.com", "OnTrac"],
  ["lasership.com", "LaserShip"],
  ["dhl.com", "DHL"],
];

function looksLikeTracking(value: string, exclude: Set<string>): boolean {
  const bare = value.replace(/\s+/g, "").toUpperCase();
  if (exclude.has(bare)) return false;
  if (guessCarrier(bare)) return true;
  return /^[A-Z0-9]{10,34}$/.test(bare) && bare.replace(/\D/g, "").length >= 8;
}

/**
 * The number after a "Tracking number:" label: one word, or the run of digit groups USPS
 * prints its numbers in ("9400 1000 0000 0000 0000 00") -- never the words after it.
 */
function firstToken(after: string): string {
  const tokens = after.trim().split(/\s+/);
  if (!/^\d+$/.test(tokens[0] ?? "")) return tokens[0] ?? "";
  let joined = "";
  for (const token of tokens) {
    if (!/^\d+$/.test(token)) break;
    joined += token;
  }
  return joined;
}

function trackingIn(mail: Pick<ParsedMail, "text" | "links">, orderNumbers: string[]): FoundTracking[] {
  const exclude = new Set(orderNumbers);
  const found = new Map<string, FoundTracking>();
  const add = (number: string | null, carrier: string | null, url: string | null) => {
    const bare = number ? number.replace(/\s+/g, "").toUpperCase() : null;
    const key = bare ?? url ?? "";
    if (!key || found.has(key)) return;
    found.set(key, { number: bare, carrier: carrier ?? (bare ? (guessCarrier(bare)?.label ?? null) : null), url });
  };

  // A carrier's own tracking page, linked straight: the surest source.
  for (const link of mail.links) {
    let url: URL;
    try {
      url = new URL(link);
    } catch {
      continue;
    }
    if (url.protocol !== "https:") continue;
    const host = url.hostname.toLowerCase();
    const carrier = CARRIER_HOSTS.find(([domain]) => matchesMailHost(host, domain))?.[1] ?? null;
    for (const [key, value] of url.searchParams) {
      if (!TRACKING_KEYS.test(key)) continue;
      for (const candidate of value.split(/[,\s]+/)) {
        if (looksLikeTracking(candidate, exclude)) add(candidate, carrier, carrier ? link : null);
      }
    }
  }

  // "Tracking Number: 538698740153", Target's "FEDEX GROUND Tracking # 879893253574", and the
  // shapes that need no label.
  for (const match of mail.text.matchAll(/\btracking\s*(?:number|no\.?|#|id)?\s*[:#]?\s*([A-Z0-9][A-Z0-9 ]{8,60})/gi)) {
    const candidate = firstToken(match[1]);
    if (looksLikeTracking(candidate, exclude)) add(candidate, null, null);
  }
  for (const match of mail.text.matchAll(/\b(1Z[0-9A-Z]{16})\b/g)) add(match[1], "UPS", null);
  for (const match of mail.text.matchAll(/\b(9[2-5]\d{2}(?: ?\d{4}){4} ?\d{2})\b/g)) add(match[1], "USPS", null);

  // Name the carrier from the text when the number's shape didn't, and only one is mentioned.
  const named = [...new Set([...mail.text.matchAll(/\b(UPS|USPS|FedEx|OnTrac|LaserShip|DHL)\b/gi)].map((m) => carrierOf(m[1])?.label))].filter(
    (label): label is string => Boolean(label),
  );
  return [...found.values()]
    .map((t) => (t.carrier || named.length !== 1 ? t : { ...t, carrier: named[0] }))
    .slice(0, 5);
}

/** Only these kinds carry a tracking number; in the others a long number is something else. */
const CARRIES_TRACKING = new Set<OrderEmailKind>(["shipped", "out_for_delivery", "delivered"]);
/** And these are past the point where a date it's due means anything. */
const NO_ESTIMATE = new Set<OrderEmailKind>(["delivered", "cancelled"]);

function syntheticMessageId(mail: ParsedMail): string {
  const digest = createHash("sha256")
    .update([mail.date?.toISOString() ?? "", mail.fromAddress ?? "", mail.subject, mail.text.slice(0, 2000)].join("\n"))
    .digest("hex")
    .slice(0, 32);
  return `<${digest}@no-message-id.okie>`;
}

/**
 * An order email, or null for anything else: another sender, a sale, a receipt with nothing
 * to tie it to an order.
 */
export function readOrderEmail(mail: ParsedMail, receivedAt?: Date): OrderEmail | null {
  const siteKey = retailerOf(mail.fromAddress);
  if (!siteKey) return null;
  const kind = kindOf(siteKey, mail.subject, mail.text);
  if (!kind) return null;

  const words = `${mail.subject}\n${mail.text}`;
  const orderNumbers = orderNumbersIn(siteKey, words);
  const tracking = CARRIES_TRACKING.has(kind) ? trackingIn(mail, orderNumbers) : [];
  if (orderNumbers.length === 0 && tracking.every((t) => !t.number)) return null;

  return {
    messageId: mail.messageId ?? syntheticMessageId(mail),
    at: mail.date ?? receivedAt ?? new Date(),
    siteKey,
    kind,
    subject: mail.subject.slice(0, 200),
    orderNumbers,
    tracking,
    preorder: preorderIn(siteKey, kind, words),
    estimate: NO_ESTIMATE.has(kind) ? null : estimateIn(words),
    totalCents: kind === "ordered" ? totalIn(words) : null,
    recipients: mail.recipients,
    haystack: words.toLowerCase().replace(/\s+/g, " "),
  };
}
