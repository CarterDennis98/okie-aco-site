/**
 * Exporting claims for a seller's bot: which bots there's a file for, the link that asks for one,
 * and what the profiles in it are called.
 *
 * Shared by the export route (api/marketplace/export), which writes the files, and the pages that
 * link to it. Pure, so a client component can import it.
 */

/**
 * The bots a seller can export for, as the picker lists them:
 *
 *   aycd     AYCD's profile JSON, which most bots import. What a link with no `format` gets.
 *   valor    Valor's own profile file. See vault/valor.ts.
 *   shikari  Shikari's profile CSV. See vault/shikari.ts.
 *
 * Every one for every retailer: what a seller runs a win on is theirs to choose, where the
 * operator's own exports follow the bot each retailer runs on (vault/profile-format.ts).
 */
export const SELLER_FORMATS = {
  aycd: "AYCD",
  valor: "Valor",
  shikari: "Shikari",
} as const satisfies Record<string, string>;

export type SellerFormat = keyof typeof SELLER_FORMATS;

export const DEFAULT_SELLER_FORMAT: SellerFormat = "aycd";

export function isSellerFormat(value: unknown): value is SellerFormat {
  return typeof value === "string" && Object.hasOwn(SELLER_FORMATS, value);
}

/** Claims one export takes: more than a seller has open at once, and still a short enough link. */
export const MAX_EXPORT_CLAIMS = 100;

/** The export of these claims, as one file. */
export function exportHref(
  batchIds: readonly string[],
  format: SellerFormat = DEFAULT_SELLER_FORMAT,
): string {
  const claims = batchIds.map((id) => `batch=${encodeURIComponent(id)}`).join("&");
  return `/api/marketplace/export?${claims}${format === DEFAULT_SELLER_FORMAT ? "" : `&format=${format}`}`;
}

/** A username as a profile's name or a file's can hold it. */
export function exportHandle(username: string): string {
  return username.replace(/[^A-Za-z0-9_.-]+/g, "").slice(0, 24) || "buyer";
}

/**
 * What each profile in a file is called in the seller's bot, given its buyers in the file's
 * order: "MP juniper 1", "MP juniper 2", "MP rook 1".
 *
 * Numbered by the name rather than by the buyer, so no two profiles in a file ever share one --
 * not even when two usernames shorten to the same thing. A bot that files profiles by name would
 * keep only one of them, and check out one buyer's win with the other's card.
 */
export function exportNames(usernames: readonly string[]): string[] {
  const used = new Map<string, number>();
  return usernames.map((username) => {
    const handle = exportHandle(username);
    const number = (used.get(handle.toLowerCase()) ?? 0) + 1;
    used.set(handle.toLowerCase(), number);
    return `MP ${handle} ${number}`;
  });
}
