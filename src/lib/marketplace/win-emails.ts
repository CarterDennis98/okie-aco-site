import type { ParsedMail } from "@/lib/marketplace/mime";
import { readOrderEmail, sentFrom } from "@/lib/marketplace/order-emails";

/**
 * Telling a retailer's "you won" email from the rest of its mail -- Target's drawings, Pokémon
 * Center's invitations to purchase, Premium Bandai's lotteries -- and reading what's needed to
 * list the win.
 *
 * WRITTEN WITHOUT SAMPLES (December 2026). order-emails.ts follows real emails; none of these
 * retailers' win emails had been seen when this was written. So it goes by the wording such
 * emails use everywhere -- "you've been selected", "you're a winner", "invited to purchase",
 * "lottery results" -- and leans on the seller, who sees every find before anything is listed:
 * nothing here lists a thing by itself. A loss ("not selected", "better luck next time") is never
 * a win, and neither is an order email, unless its subject itself says so. When real ones turn up,
 * tune the phrases below against them, as order-emails.ts was.
 *
 * What it reads off a win: the retailer (by its sender, Hide My Email's rewrites included), the
 * winning account (the address it was sent to), product ids in its links, a product name from its
 * subject or an "Item:" line, how many units, and when it has to be bought by. Which listed product
 * it is, is matchWinProduct's call, against the SKU list.
 *
 * Pure. The finder (win-finder.ts) brings the mail.
 */

export type WinSiteKey = "target" | "pokemon-center" | "premium-bandai";

const SENDERS: { siteKey: WinSiteKey; domains: string[] }[] = [
  { siteKey: "target", domains: ["target.com"] },
  // Its own mail comes from em.pokemon.com (see order-emails.ts).
  { siteKey: "pokemon-center", domains: ["pokemoncenter.com", "pokemon.com"] },
  // Premium Bandai USA is p-bandai.com.
  { siteKey: "premium-bandai", domains: ["p-bandai.com", "bandai.com"] },
];

/** The IMAP FROM terms that find all three retailers' mail, relayed copies included. */
export const WIN_SEARCH_TERMS = ["target", "pokemon", "bandai"];

/** Each retailer's own zone, for a deadline that names a time but no zone: where it's based. */
const HOME_ZONE: Record<WinSiteKey, string> = {
  target: "America/Chicago",
  "pokemon-center": "America/Los_Angeles",
  "premium-bandai": "America/Los_Angeles",
};

export type WinEmail = {
  /** With its angle brackets; null when the email has none. */
  messageId: string | null;
  at: Date;
  siteKey: WinSiteKey;
  subject: string;
  /** The account that won: the address it was sent to. */
  account: string | null;
  /** Units it's for, when the email says. */
  qty: number | null;
  /** When it has to be bought by, when the email says. */
  expiresAt: Date | null;
  /** That deadline as the email words it: "Dec 6 at 11:59 PM CT", "within 48 hours". */
  expiresText: string | null;
  /** Product ids in its links and text: Target TCINs, Pokémon Center and Premium Bandai item numbers. */
  skus: string[];
  /** The product as the email names it, when it can be told. */
  productName: string | null;
  /** Subject and text folded to plain words, space-padded: what listed names are looked for in. */
  haystack: string;
};

/** The retailer a win email would be from, by its sender. */
export function winRetailerOf(fromAddress: string | null): WinSiteKey | null {
  return SENDERS.find((sender) => sentFrom(fromAddress, sender.domains))?.siteKey ?? null;
}

/** Subjects worth downloading the whole message for: anything a win might be worded as. */
const WINNISH =
  /congrat|\bselected\b|\bchosen\b|\bdrawn\b|\bdrawing\b|\blotter(?:y|ies)\b|\braffle\b|\bwinn(?:er|ers|ing)\b|\bwon\b|\binvit|\blucky\b|\bentry\b|\bresults?\b|complete your purchase|purchase window/i;

/** From headers alone: a retailer's email that might be a win. */
export function mightBeWin(summary: { fromAddress: string | null; subject: string }): boolean {
  return winRetailerOf(summary.fromAddress) !== null && WINNISH.test(summary.subject);
}

/** Words that say this person won -- or may buy because they were picked -- and nothing weaker. */
const WIN = new RegExp(
  [
    String.raw`\byou(?:['’]ve| have)? been (?:selected|chosen|drawn|picked)\b`,
    String.raw`\byou (?:were|are) (?:selected|chosen|drawn|picked)\b`,
    String.raw`\byou(?:['’]re| are) (?:a |the |one of (?:the|our) )?(?:lucky )?winners?\b`,
    String.raw`\byou(?:['’]ve| have)? won\b`,
    String.raw`\byour (?:entry|entries|ticket|application) (?:was|were|has been|have been) (?:selected|chosen|drawn|picked)\b`,
    String.raw`\b(?:selected|chosen|drawn|picked) as (?:a |the |one of (?:the|our) )?winners?\b`,
    String.raw`\bwinners? (?:of|in) (?:the |our |this )?(?:drawing|lottery|raffle|draw)\b`,
    String.raw`\b(?:won|winning) (?:the |a |our |this )?(?:drawing|lottery|raffle|draw)\b`,
    String.raw`\bcongrat[a-z]*\b[^.!?\n]{0,80}\b(?:selected|chosen|drawn|won|winner|lottery|drawing|raffle|invit)`,
    String.raw`\b(?:drawing|lottery|raffle|draw) results?\b[^.!?\n]{0,80}\bcongrat`,
    String.raw`\binvit(?:ed|ation)\b[^.!?\n]{0,60}\b(?:to (?:purchase|buy)|purchase)\b`,
  ].join("|"),
  "i",
);

/**
 * A loss, or a win that's gone: never offered. Looked for only where the news is -- the subject
 * and the first lines -- since a real win's fine print can say what happens to entries "not
 * selected" or once the link "is no longer valid".
 */
const LOSS =
  /(?:\bnot|n['’]t) (?:been )?(?:selected|chosen|drawn|picked)\b|\bwere(?:n['’]t| not) (?:selected|chosen|drawn|picked)\b|\bbetter luck\b|\bnot (?:a |one of the )?winners?\b|\bdid(?:n['’]t| not) win\b|\b(?:has|have) (?:now |already )?expired\b/i;
const LOSS_LEAD_CHARS = 600;

const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// ---------------------------------------------------------------------------------------------
// When it has to be bought by

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Real month names only: a looser "dec[a-z]*" would read "decide 5" as a date. */
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;
const WEEKDAY_NAME = String.raw`(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\.?`;
const WEEKDAY = String.raw`(?:${WEEKDAY_NAME},?\s+)?`;
const ZONE = String.raw`\(?\s*(e[sd]?t|c[sd]?t|m[sd]?t|p[sd]?t|eastern|central|mountain|pacific|utc|gmt)\b(?:\s+time)?\s*\)?`;
const CLOCK = String.raw`(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)|(\d{1,2}):(\d{2})`;

const ZONES: Record<string, string> = {
  et: "America/New_York",
  est: "America/New_York",
  edt: "America/New_York",
  eastern: "America/New_York",
  ct: "America/Chicago",
  cst: "America/Chicago",
  cdt: "America/Chicago",
  central: "America/Chicago",
  mt: "America/Denver",
  mst: "America/Denver",
  mdt: "America/Denver",
  mountain: "America/Denver",
  pt: "America/Los_Angeles",
  pst: "America/Los_Angeles",
  pdt: "America/Los_Angeles",
  pacific: "America/Los_Angeles",
  utc: "UTC",
  gmt: "UTC",
};

/** Words before a date that make it the deadline: "buy by", "expires", "until", "no later than". */
const CUE = /\b(?:by|before|until|till|thru|through|no later than|expires?|expiring|ends?|ending|closes?|deadline|valid until)\b[^.!?\n]{0,30}$/i;

/** How far ahead of UTC a zone is at an instant, in ms. */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs))) {
    parts[part.type] = part.value;
  }
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** A wall-clock time in a zone -> the instant. Null for a date that doesn't exist. Two passes, like fromZonedInput. */
export function zonedInstant(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date | null {
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59) return null;
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const probe = new Date(guess);
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  const first = zoneOffsetMs(guess, timeZone);
  let ms = guess - first;
  const second = zoneOffsetMs(ms, timeZone);
  if (second !== first) ms = guess - second;
  return new Date(ms);
}

type Clock = { hour: number; minute: number };

function clockOf(match: RegExpExecArray | RegExpMatchArray, at: number): Clock | null {
  // 12-hour: groups at, at+1, at+2; 24-hour: at+3, at+4.
  if (match[at] !== undefined) {
    let hour = Number(match[at]);
    const minute = Number(match[at + 1] ?? 0);
    if (hour < 1 || hour > 12 || minute > 59) return null;
    const pm = /^p/i.test(match[at + 2] ?? "");
    if (hour === 12) hour = 0;
    return { hour: pm ? hour + 12 : hour, minute };
  }
  if (match[at + 3] !== undefined) {
    const hour = Number(match[at + 3]);
    const minute = Number(match[at + 4]);
    return hour <= 23 && minute <= 59 ? { hour, minute } : null;
  }
  return null;
}

type DateMention = { index: number; end: number; year: number | null; month: number; day: number };

/** Every date a text names, in the shapes US retailers write them. */
function datesIn(text: string): DateMention[] {
  const found: DateMention[] = [];
  const named = new RegExp(String.raw`\b${WEEKDAY}${MONTH}\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4})\b)?`, "gi");
  for (const m of text.matchAll(named)) {
    const index = m.index ?? 0;
    found.push({
      index,
      end: index + m[0].length,
      month: MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1,
      day: Number(m[2]),
      year: m[3] ? Number(m[3]) : null,
    });
  }
  // US order, month first. A scale like "1/100" names no real day, and is dropped later.
  for (const m of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/g)) {
    const index = m.index ?? 0;
    const year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : null;
    found.push({ index, end: index + m[0].length, month: Number(m[1]), day: Number(m[2]), year });
  }
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const index = m.index ?? 0;
    found.push({ index, end: index + m[0].length, year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) });
  }
  return found.sort((a, b) => a.index - b.index);
}

/**
 * The deadline in some text: the first date with a cue before it ("by", "until", "expires") --
 * with its time and zone when it gives them, before or after the date -- that isn't before the
 * email was sent; or "within 48 hours". No time means the end of that day; no zone, the
 * retailer's own.
 */
export function deadlineIn(
  text: string,
  sentAt: Date,
  siteKey: WinSiteKey,
): { at: Date; text: string } | null {
  const after = new RegExp(String.raw`^\s*(?:,|at|@|-|–)?\s*(?:${CLOCK})\s*(?:${ZONE})?`, "i");
  const before = new RegExp(String.raw`(?:${CLOCK})\s*(?:${ZONE})?\s*(?:on\s+)?$`, "i");

  for (const date of datesIn(text)) {
    const head = text.slice(Math.max(0, date.index - 60), date.index);
    const tail = text.slice(date.end, date.end + 40);
    let clock: Clock | null = null;
    let zone: string | null = null;
    let start = date.index;
    let end = date.end;

    const timeAfter = after.exec(tail);
    const timeBefore = timeAfter ? null : before.exec(head);
    if (timeAfter) {
      clock = clockOf(timeAfter, 1);
      zone = timeAfter[6] ?? null;
      end = date.end + timeAfter[0].length;
    } else if (timeBefore) {
      clock = clockOf(timeBefore, 1);
      zone = timeBefore[6] ?? null;
      start = date.index - (head.length - timeBefore.index);
    } else {
      // A zone straight after a bare date: "Dec 6 (PT)".
      const zoned = new RegExp(String.raw`^\s*${ZONE}`, "i").exec(tail);
      if (zoned) {
        zone = zoned[1];
        end = date.end + zoned[0].length;
      }
    }
    if (!CUE.test(text.slice(Math.max(0, start - 60), start))) continue;

    const timeZone = (zone && ZONES[zone.toLowerCase()]) || HOME_ZONE[siteKey];
    const { hour, minute } = clock ?? { hour: 23, minute: 59 };
    let year = date.year ?? sentAt.getUTCFullYear();
    let at = zonedInstant(year, date.month, date.day, hour, minute, timeZone);
    // "Jan 2", sent in late December, is next year's.
    if (at && date.year === null && at.getTime() < sentAt.getTime() - 60 * 86_400_000) {
      year += 1;
      at = zonedInstant(year, date.month, date.day, hour, minute, timeZone);
    }
    if (!at || at.getTime() < sentAt.getTime() - 86_400_000) continue;
    return { at, text: text.slice(start, end).replace(/\s+/g, " ").trim().slice(0, 60) };
  }

  const within = /\bwithin (?:the next )?(\d{1,3}) (hours?|days?)\b|\b(\d{1,3}) (hours?|days?) to (?:purchase|buy|complete|check ?out|claim)\b/i.exec(text);
  if (within) {
    const count = Number(within[1] ?? within[3]);
    const unit = (within[2] ?? within[4]).toLowerCase();
    if (count > 0) {
      const ms = count * (unit.startsWith("day") ? 86_400_000 : 3_600_000);
      return { at: new Date(sentAt.getTime() + ms), text: within[0].replace(/\s+/g, " ").trim() };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// What was won

/** Product ids in the email, in each retailer's shape. Redirect links are read decoded too. */
function skusIn(siteKey: WinSiteKey, mail: Pick<ParsedMail, "text" | "links">): string[] {
  const decoded = mail.links.map((link) => {
    try {
      return decodeURIComponent(link);
    } catch {
      return link;
    }
  });
  const words = [mail.text, ...mail.links, ...decoded].join("\n");
  const found = new Set<string>();
  if (siteKey === "target") {
    for (const m of words.matchAll(/target\.com\/[^\s"'<>]*?\bA-(\d{5,12})\b/gi)) found.add(m[1]);
    for (const m of words.matchAll(/\btcin\s*[=:#]?\s*(\d{5,12})\b/gi)) found.add(m[1]);
  } else if (siteKey === "pokemon-center") {
    for (const m of words.matchAll(/pokemoncenter\.com\/(?:[a-z]{2}-[a-z]{2}\/)?product\/([0-9a-z][0-9a-z-]{2,39})/gi)) {
      found.add(m[1].toLowerCase());
    }
  } else {
    for (const m of words.matchAll(/p-bandai\.com\/(?:[a-z]{2}\/)?item\/([0-9a-z][0-9a-z-]{2,39})/gi)) found.add(m[1].toUpperCase());
  }
  return [...found].slice(0, 5);
}

/** Names that are no product: "You won the lottery" names the lottery. */
const NOT_A_NAME = /^(?:the |our |this |your |an? )?(?:lottery|drawing|raffle|draw|entry|item|items|product|products|it|purchase|order|invitation|opportunity|winner|results?)\b/i;
/** Nor does one that ends in the event: "selected for the Pokémon TCG drawing". */
const AN_EVENT = /\b(?:lottery|drawing|raffle|draw|giveaway|sweepstakes)$/i;

/** Where a name in a subject stops: the deadline, or the next clause. */
const NAME_END = new RegExp(
  String.raw`\s+(?:(?:by|before|until|within|now|today)\b|on\s+(?:${WEEKDAY_NAME}|${MONTH})(?![a-z])).*$`,
  "i",
);

function cleanName(raw: string): string | null {
  const name = raw
    .replace(NAME_END, "")
    .replace(/\s+[-–—|].*$/, "")
    .replace(/[!?.:;,\s]+$/, "")
    .replace(/^["“'‘]+|["”'’]+$/g, "")
    .trim();
  if (name.length < 3 || name.length > 120 || NOT_A_NAME.test(name) || AN_EVENT.test(name)) return null;
  return name;
}

/** "…the lottery for X", "…invited to purchase X", "…won X": in a subject, or a sentence of the body. */
const NAME_PHRASES: RegExp[] = [
  /\b(?:lottery|drawing|raffle|draw|invitation|entry)\s+(?:for|to (?:purchase|buy))\s+(?:the\s+|an?\s+)?(.+)$/i,
  /\bto (?:purchase|buy)\s+(?:the\s+|an?\s+)?(.+)$/i,
  /\b(?:won|winner of|selected for)\s+(?:the\s+|an?\s+)?(.+)$/i,
];

const NAME_LINE = /^(?:item|product|item name|product name|your item|you won|prize)\s*[:\-–]\s*(.{3,120})$/im;

/** The top of the body, a sentence (or line) at a time. */
function leadSentences(text: string): string[] {
  return text
    .slice(0, 1500)
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z"“])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .slice(0, 20);
}

function nameByPhrase(words: string): string | null {
  for (const pattern of NAME_PHRASES) {
    const found = pattern.exec(words);
    if (!found) continue;
    const name = cleanName(found[1]);
    if (name) return name;
  }
  return null;
}

/**
 * The product as the email names it: an "Item:" line, else the subject's "…to purchase X", else
 * the same wording near the top of the body -- "selected in the lottery for X."
 */
function productNameIn(subject: string, text: string): string | null {
  const line = NAME_LINE.exec(text.slice(0, 4000));
  if (line) {
    const name = cleanName(line[1]);
    if (name) return name;
  }
  const fromSubject = nameByPhrase(subject);
  if (fromSubject) return fromSubject;
  for (const sentence of leadSentences(text)) {
    const name = nameByPhrase(sentence);
    if (name) return name;
  }
  return null;
}

/** Units, when the email says: "Qty: 2", "Quantity 2", "up to 2 per customer", "limit 2". */
function qtyIn(text: string): number | null {
  const found =
    /\b(?:qty|quantity)\s*[:x#-]?\s*(\d{1,2})\b/i.exec(text) ??
    /\bup to (\d{1,2})\s*(?:units?|items?|pieces?|boxes|of (?:this|these|them|each)|per (?:customer|order|person|account))\b/i.exec(text) ??
    /\blimit(?:ed to| of)?\s*(\d{1,2})\s*(?:per|units?|items?)\b/i.exec(text);
  if (!found) return null;
  const qty = Number(found[1]);
  return qty >= 1 && qty <= 10 ? qty : null;
}

/**
 * A win email, or null for anything else: another sender, a loss, a sale, an order email. What's
 * wanted is in the subject and the top of the body; fine print further down isn't read for it.
 */
export function readWinEmail(mail: ParsedMail, receivedAt?: Date): WinEmail | null {
  const siteKey = winRetailerOf(mail.fromAddress);
  if (!siteKey) return null;
  if (LOSS.test(mail.subject) || LOSS.test(mail.text.slice(0, LOSS_LEAD_CHARS))) return null;
  const lead = mail.text.slice(0, 2000);
  const subjectWins = WIN.test(mail.subject);
  if (!subjectWins && !WIN.test(lead)) return null;
  // An order email that happens to say "selected" isn't a win -- unless its subject is one.
  if (!subjectWins && readOrderEmail(mail)) return null;

  const at = mail.date ?? receivedAt ?? new Date();
  const words = `${mail.subject}\n${mail.text.slice(0, 6000)}`;
  const deadline = deadlineIn(words, at, siteKey);
  return {
    messageId: mail.messageId,
    at,
    siteKey,
    subject: mail.subject.replace(/\s+/g, " ").trim().slice(0, 200),
    account: mail.recipients[0] ?? null,
    qty: qtyIn(words),
    expiresAt: deadline?.at ?? null,
    expiresText: deadline?.text ?? null,
    skus: skusIn(siteKey, mail),
    productName: productNameIn(mail.subject, mail.text),
    haystack: ` ${fold(words)} `,
  };
}

export type CatalogueProduct = { siteKey: string; name: string; setName: string | null; sku: string };

/**
 * Which listed product a win is for: one whose id is in the email; else the one whose name --
 * and set, when it has one -- the email spells out, the most specific first. "Elite Trainer Box"
 * says nothing without its set, so a product with a set counts only with the set there too; one
 * without (a raffle off the SKU list) needs a name long enough to be its own. Null when nothing
 * fits: the seller names it.
 */
export function matchWinProduct<T extends CatalogueProduct>(win: WinEmail, products: readonly T[]): T | null {
  const own = products.filter((p) => p.siteKey === win.siteKey);
  const bySku = own.find((p) => win.skus.some((sku) => sku.toLowerCase() === p.sku.toLowerCase()));
  if (bySku) return bySku;

  let best: T | null = null;
  let bestScore = 0;
  for (const product of own) {
    const name = fold(product.name);
    const set = product.setName ? fold(product.setName) : "";
    if (name.length < 3 || !win.haystack.includes(` ${name} `)) continue;
    if (set ? !name.includes(set) && !win.haystack.includes(` ${set} `) : name.length < 12) continue;
    const score = name.length + (set && !name.includes(set) ? set.length : 0);
    if (score > bestScore) {
      best = product;
      bestScore = score;
    }
  }
  return best;
}
