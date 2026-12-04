import { parseCents } from "@/lib/money";
import { PRODUCT_NAME_LIMIT, SET_NAME_LIMIT, targetSku } from "@/lib/products/product-input";
import { fromZonedInput } from "@/lib/raffles/time";
import { parseEmailList } from "@/lib/services/request-input";

/**
 * Reading what a seller types into the listing form.
 *
 * A LISTING is one win: one product, `qty` units of it, at the retailer's price, for a fee the
 * buyer pays the seller. The bulk form posts many identical wins at once -- "10 of these" -- as
 * one row each, sharing a batch, so each can be claimed, ordered and tracked on its own. A seller
 * can name the account each win is on, one per line, which is how order emails are matched back
 * to the right claim later; or just say how many.
 *
 * Pure, and free of server code: the form checks with the same rules the action enforces.
 */

/**
 * Where wins come from. Premium Bandai's are lottery wins -- peacemaker runs Premium Bandai --
 * and get their own section on the market. Its order emails aren't read (TRACKED_SITES, below),
 * so its claims are moved along by hand.
 */
export const MARKET_SITES = [
  { key: "target", label: "Target" },
  { key: "pokemon-center", label: "Pokémon Center" },
  { key: "premium-bandai", label: "Premium Bandai" },
] as const;

export type MarketSiteKey = (typeof MARKET_SITES)[number]["key"];

/**
 * The retailers whose order emails are read (order-emails.ts). A claim on any other -- Premium
 * Bandai, whose emails we've never seen -- is moved along by its seller, by hand.
 */
export const TRACKED_SITES = ["target", "pokemon-center"] as const satisfies readonly MarketSiteKey[];

export function tracksOrderEmails(siteKey: string): boolean {
  return (TRACKED_SITES as readonly string[]).includes(siteKey);
}

export function isMarketSite(key: string): key is MarketSiteKey {
  return MARKET_SITES.some((site) => site.key === key);
}

export function marketSiteLabel(key: string): string {
  return MARKET_SITES.find((site) => site.key === key)?.label ?? key;
}

const folded = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/**
 * What a listed product is called everywhere it's shown: its set, then its name -- "30th
 * Celebration ETB" -- unless the name already says the set. Plain text; a Discord message
 * escapes it like any other name.
 */
export function productTitle(product: { name: string; setName?: string | null }): string {
  const set = product.setName?.trim();
  if (!set || folded(product.name).includes(folded(set))) return product.name;
  return `${set} ${product.name}`;
}

/**
 * "1 unit", "2 units": what one win buys, said by the fee's "/win" on the Marketplace card and in
 * the #marketplace posts. Never "2 ×" in front of the product's name, where it read as part of
 * the name.
 */
export function unitCount(qty: number): string {
  return `${qty} unit${qty === 1 ? "" : "s"}`;
}

/** Wins posted in one go: more than a big raffle's worth, short of a runaway paste. */
export const MAX_LISTINGS_PER_POST = 50;
/** Units in one win. Raffles give 1 or 2; PKC invites a few. */
export const MAX_QTY_PER_WIN = 10;
export const MAX_NOTE_LENGTH = 300;
/** A deadline has to leave members time to see it. */
export const MIN_DEADLINE_LEAD_MS = 10 * 60_000;
/** And can't park a listing for months. */
export const MAX_DEADLINE_DAYS = 30;
/** Typo guards, not prices anyone sets: $10,000 a unit, $10,000 a fee. */
const MAX_PRICE_CENTS = 1_000_000;
const MAX_FEE_CENTS = 1_000_000;

const HOSTS: Record<MarketSiteKey, RegExp> = {
  target: /(^|\.)target\.com$/i,
  "pokemon-center": /(^|\.)pokemoncenter\.com$/i,
  "premium-bandai": /(^|\.)p-bandai\.com$/i,
};

/** Target's TCIN; Pokémon Center's "10-10425-120"-style item number; Premium Bandai's item code. */
const SKU_RE: Record<MarketSiteKey, RegExp> = {
  target: /^\d{5,12}$/,
  "pokemon-center": /^[A-Za-z0-9][A-Za-z0-9-]{2,39}$/,
  "premium-bandai": /^[A-Za-z0-9][A-Za-z0-9-]{2,39}$/,
};

/** The product and terms: what a whole batch shares, and what an edit changes. */
export type ListingTermsFields = {
  site: string;
  name: string;
  /** The product's set, filled in when it's picked from the SKU list. Optional. */
  setName: string;
  sku: string;
  url: string;
  imageUrl: string;
  qty: string;
  price: string;
  fee: string;
  /** "2026-12-05T21:00", Central -- the raffle editor's datetime-local. */
  deadline: string;
  note: string;
};

export type ListingFields = ListingTermsFields & {
  /** How many wins, when no accounts are listed. */
  count: string;
  /** The winning accounts' emails, one per line: one listing each. Optional. */
  accounts: string;
};

export type ListingTerms = {
  siteKey: MarketSiteKey;
  name: string;
  setName: string | null;
  sku: string | null;
  url: string | null;
  imageUrl: string | null;
  qty: number;
  priceCents: number;
  feeCents: number;
  deadline: Date;
  note: string | null;
};

export type ListingInput = ListingTerms & {
  /** One entry per listing to create: the account it's on, or null. */
  accounts: (string | null)[];
};

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const oneLine = (value: unknown) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();

function httpsUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

const LINK_IN_TEXT = /\bhttps?:\/\/[^\s<>"]+/gi;

/**
 * A name with any links taken out, and the links. Target's Share button copies a product's name
 * and link together, and pasted into the name, the link would ride along into every title.
 */
function withoutLinks(raw: unknown): { text: string; links: string[] } {
  const links: string[] = [];
  const text = oneLine(raw).replace(LINK_IN_TEXT, (link) => {
    // A sentence's full stop or a closing bracket isn't the link's: it stays with the text.
    const bare = link.replace(/[).,;:!?'"\]]+$/, "");
    links.push(bare);
    return ` ${link.slice(bare.length)}`;
  });
  if (links.length === 0) return { text, links };
  // What the link leaves behind: "Name ( )", "Name -", "Name |".
  return { text: oneLine(text.replace(/\(\s*\)|\[\s*\]/g, " ")).replace(/[\s|:;,.–—-]+$/, ""), links };
}

export function parseListingTerms(fields: ListingTermsFields, now: Date = new Date()): Checked<ListingTerms> {
  const site = String(fields.site ?? "");
  if (!isMarketSite(site)) return { ok: false, error: "Pick the retailer." };

  const named = withoutLinks(fields.name);
  const name = named.text;
  if (!name) return { ok: false, error: "Name the product." };
  if (name.length > PRODUCT_NAME_LIMIT) {
    return { ok: false, error: `Keep the product name under ${PRODUCT_NAME_LIMIT} characters.` };
  }

  const set = withoutLinks(fields.setName);
  const setName = set.text || null;
  if (setName && setName.length > SET_NAME_LIMIT) {
    return { ok: false, error: `Keep the set name under ${SET_NAME_LIMIT} characters.` };
  }

  let url: string | null = null;
  // With no link typed in, one pasted with the name is the product's page -- when it's on the
  // retailer's site. Any other is dropped with the rest of the paste.
  const rawUrl =
    String(fields.url ?? "").trim() ||
    ([...named.links, ...set.links].find((link) => {
      const parsed = httpsUrl(link);
      return parsed !== null && HOSTS[site].test(parsed.hostname);
    }) ??
      "");
  if (rawUrl) {
    const parsed = httpsUrl(rawUrl);
    if (!parsed || !HOSTS[site].test(parsed.hostname)) {
      return { ok: false, error: `The link should be the product's page on ${marketSiteLabel(site)}.` };
    }
    // Target's shared links end "#lnk=sametab": nothing the product's page needs.
    parsed.hash = "";
    url = parsed.toString();
  }

  let sku: string | null = oneLine(fields.sku) || null;
  if (!sku && site === "target" && url) sku = targetSku(url);
  if (sku && !SKU_RE[site].test(sku)) {
    return {
      ok: false,
      error:
        site === "target"
          ? "A Target SKU is the TCIN — digits only."
          : `That doesn't look like a ${marketSiteLabel(site)} item number.`,
    };
  }

  let imageUrl: string | null = null;
  const rawImage = String(fields.imageUrl ?? "").trim();
  if (rawImage) {
    const parsed = httpsUrl(rawImage);
    if (!parsed) return { ok: false, error: "The picture should be an https:// link, or left empty." };
    imageUrl = parsed.toString();
  }

  const qtyText = String(fields.qty ?? "").trim();
  if (!/^\d+$/.test(qtyText)) return { ok: false, error: "How many units in each win? A whole number." };
  const qty = Number(qtyText);
  if (qty < 1 || qty > MAX_QTY_PER_WIN) {
    return { ok: false, error: `Units per win should be 1 to ${MAX_QTY_PER_WIN}.` };
  }

  const priceCents = parseCents(String(fields.price ?? ""));
  if (priceCents === null || priceCents < 1 || priceCents > MAX_PRICE_CENTS) {
    return { ok: false, error: "Enter the retail price per unit, like 49.99." };
  }

  const feeCents = parseCents(String(fields.fee ?? ""));
  if (feeCents === null || feeCents < 1 || feeCents > MAX_FEE_CENTS) {
    return { ok: false, error: "Enter your fee for each win, like 25." };
  }

  const deadline = fromZonedInput(String(fields.deadline ?? ""));
  if (!deadline) return { ok: false, error: "Set a deadline: the date and time it has to be claimed by." };
  if (deadline.getTime() < now.getTime() + MIN_DEADLINE_LEAD_MS) {
    return { ok: false, error: "The deadline needs to be at least 10 minutes away." };
  }
  if (deadline.getTime() > now.getTime() + MAX_DEADLINE_DAYS * 86_400_000) {
    return { ok: false, error: `The deadline can be at most ${MAX_DEADLINE_DAYS} days away.` };
  }

  const note = oneLine(fields.note).slice(0, MAX_NOTE_LENGTH) || null;

  return {
    ok: true,
    value: { siteKey: site, name, setName, sku, url, imageUrl, qty, priceCents, feeCents, deadline, note },
  };
}

export function parseListingInput(fields: ListingFields, now: Date = new Date()): Checked<ListingInput> {
  const terms = parseListingTerms(fields, now);
  if (!terms.ok) return terms;

  const typedAccounts = String(fields.accounts ?? "").trim();
  if (typedAccounts) {
    const list = parseEmailList(typedAccounts);
    if (list.invalid.length > 0) {
      return { ok: false, error: `Not an email address: ${list.invalid.slice(0, 3).join(", ")}` };
    }
    if (list.emails.length > MAX_LISTINGS_PER_POST) {
      return { ok: false, error: `At most ${MAX_LISTINGS_PER_POST} wins at a time.` };
    }
    return { ok: true, value: { ...terms.value, accounts: list.emails } };
  }

  const countText = String(fields.count ?? "").trim() || "1";
  if (!/^\d+$/.test(countText)) return { ok: false, error: "How many wins? A whole number." };
  const count = Number(countText);
  if (count < 1 || count > MAX_LISTINGS_PER_POST) {
    return { ok: false, error: `List 1 to ${MAX_LISTINGS_PER_POST} wins at a time.` };
  }
  return { ok: true, value: { ...terms.value, accounts: Array.from({ length: count }, () => null) } };
}
