/**
 * Deliberate port of the Discord bot's normalizers.
 *
 * Source of truth: okie-aco-mirror/src/pas/scrape.js -- `normalizeProfile`,
 * `normalizeProduct`, and `parseQuantity`.
 *
 * These functions produce the primary keys that join checkouts to people and to items.
 * The bot and this app must agree byte for byte: if they drift by a single character,
 * keys silently fork and members get billed for someone else's checkouts. The parity
 * suite in normalize.test.ts asserts agreement against every distinct product and
 * profile string in the real billing-run records.
 *
 * If you change anything here, change it in the bot in the same commit.
 */

import { decodeEntities } from "./entities";

/** "carter - 2" is carter's second profile, not a different person. */
const PROFILE_SUFFIX_RE = /\s*-\s*(\d+)\s*$/;

export type NormalizedProfile = {
  profileRaw: string;
  profileKey: string;
  profileIndex: number | null;
};

export type NormalizedProduct = {
  productKey: string;
  label: string;
  unreadable: boolean;
};

export function normalizeProfile(raw: string | null | undefined): NormalizedProfile | null {
  if (raw === undefined || raw === null) return null;

  const cleaned = String(raw)
    .replace(/\|\|/g, "") // spoiler bars, stripped by the mirror but be defensive
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;

  const match = cleaned.match(PROFILE_SUFFIX_RE);
  const base = match ? cleaned.slice(0, match.index).trim() : cleaned;

  // A profile that is nothing but "- 2" isn't a real name
  if (!base) return { profileRaw: cleaned, profileKey: cleaned.toLowerCase(), profileIndex: null };

  return {
    profileRaw: cleaned,
    profileKey: base.toLowerCase(),
    profileIndex: match ? Number(match[1]) : null,
  };
}

/**
 * What a product is CALLED, as against what it is keyed by. Vendors wrap the name in noise a
 * member should never see:
 *
 *   [(10-10425-120) Pokémon TCG: Mega Evolution-Pitch Black Booster Display Box (36 Packs)](https://www.pokemoncenter.com/product/10-10425-120)
 *     -> Mega Evolution-Pitch Black Booster Display Box (36 Packs)
 *
 *   - a markdown link, from the vendors that link the product (Valor, Refract)
 *   - Valor's retailer id in brackets ahead of the name: Pokémon Center's "10-10425-120",
 *     Best Buy's "6673600"
 *   - "Pokémon Trading Card Game" ahead of nearly every Pokémon product, in all its spellings:
 *     "Pokemon TCG:", "Pokémon Trading Card Game :", "Pokemon Trading Card Games"
 *   - HTML codes in place of characters, as some of Target's names arrive: "Pok&#233;mon"
 *
 * DISPLAY ONLY. The product key is still built from the raw string, so every fee, alias and
 * item already keyed off it keeps matching -- this changes what is read, never what joins.
 *
 * Also applied where labels are READ (the feed, the drop cards, charge lines), because items
 * and bill lines stored before this existed carry the old text, and a curated label may
 * still lead with the phrase. Safe to run twice; the parity suite checks both.
 */
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\(\s*https?:\/\/[^)\s]*\s*\)/g;
const STORE_ID_PREFIX_RE = /^\(\s*(?:\d+(?:-\d+)+|\d{5,})\s*\)\s*/;
const TCG_PREFIX_RE =
  /^pok(?:é|e\u0301?)mon\s+(?:trading\s+card\s+games?|tcg)\b\s*[:\-\u2010-\u2015]?\s*/i;

/** Until there is nothing left to decode, so a second run never changes the name again. */
function decoded(text: string): string {
  const next = decodeEntities(text);
  return next === text ? text : decoded(next);
}

export function productLabel(text: string): string {
  const unlinked = decoded(String(text))
    .replace(MARKDOWN_LINK_RE, "$1")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const named = unlinked.replace(STORE_ID_PREFIX_RE, "") || unlinked;
  // Kept when it is most of the name: "Pokémon Trading Card Game Classic" is a product, and
  // "Classic" is not.
  const rest = named.replace(TCG_PREFIX_RE, "");
  return rest.split(" ").length >= 2 ? rest : named;
}

export function normalizeProduct(
  raw: string | null | undefined,
  aliases: Record<string, string> = {},
): NormalizedProduct {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return { productKey: "__unknown__", label: "(no product listed)", unreadable: true };
  }

  const cleaned = String(raw).replace(/\*\*/g, "").replace(/\s+/g, " ").trim();

  const alias = aliases[cleaned.toLowerCase()];
  if (alias)
    return { productKey: alias.toLowerCase(), label: productLabel(alias), unreadable: false };

  // Bare SKUs (Swft) are meaningless to a member reading their bill
  const unreadable = /^\d{6,}$/.test(cleaned);

  return { productKey: cleaned.toLowerCase(), label: productLabel(cleaned), unreadable };
}

export function parseQuantity(raw: string | number | null | undefined): {
  quantity: number;
  assumed: boolean;
} {
  if (raw === undefined || raw === null) return { quantity: 1, assumed: true };

  const digits = String(raw).replace(/[^\d]/g, "");
  const parsed = Number.parseInt(digits, 10);

  if (!Number.isFinite(parsed) || parsed < 1) return { quantity: 1, assumed: true };

  return { quantity: parsed, assumed: false };
}

/**
 * Alias lookups are case-insensitive on the raw string, matching the bot's
 * loadProductAliases(). Call this on rows from the item_aliases table before
 * passing them to normalizeProduct.
 */
export function toAliasMap(rows: { aliasKey: string; label: string }[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const row of rows) map[row.aliasKey.toLowerCase()] = row.label;
  return map;
}

/**
 * Does an ignore entry cover this profile key?
 *
 * Port of `isIgnored` in okie-aco-mirror/src/pas/profiles.js -- see the parity suite.
 *
 * An entry matches the key itself AND its whole numbered family, so one entry of
 * "pkc" covers "pkc 1" through "pkc 30". House profiles are named after the retailer
 * and numbered per account, and new numbers appear constantly, so an exact-match list
 * goes stale as soon as another account is added.
 *
 * Only a trailing number separated by a space or hyphen counts as an index. Real
 * member usernames often END in digits ("devin24", "thisisgold0220") with no
 * separator, and those must never be swept into a family.
 */
const FAMILY_INDEX_RE = /^[\s-]+\d+$/;

export function isIgnored(profileKey: string | null | undefined, ignoreList: string[]): boolean {
  if (!profileKey) return false;
  const key = String(profileKey).trim().toLowerCase();

  return ignoreList.some((entry) => {
    if (key === entry) return true;
    if (!key.startsWith(entry)) return false;
    return FAMILY_INDEX_RE.test(key.slice(entry.length));
  });
}

export type MappingEntry = { userId: string; billable?: boolean; note?: string };

/**
 * Finds the mapping entry covering a profile key, exact first, then family.
 * Port of `findMapping` in okie-aco-mirror/src/pas/profiles.js -- see the parity suite.
 *
 * Family entries let one command cover a numbered set: "pkc" owns pkc 1..30,
 * "sahab walmart" owns sahab walmart 1..N. Prefix anchoring keeps families apart --
 * "sahab walmart 3" does not start with "walmart", so it is never swallowed by the
 * operator's own walmart family. Exact entries win over families.
 */
export function findMapping(
  profileKey: string | null | undefined,
  map: Record<string, MappingEntry>,
): (MappingEntry & { matchedBy: string; family: boolean }) | null {
  if (!profileKey) return null;
  const key = String(profileKey).trim().toLowerCase();

  if (map[key]) return { ...map[key], matchedBy: key, family: false };

  for (const [entry, value] of Object.entries(map)) {
    if (!key.startsWith(entry)) continue;
    if (FAMILY_INDEX_RE.test(key.slice(entry.length))) {
      return { ...value, matchedBy: entry, family: true };
    }
  }
  return null;
}
