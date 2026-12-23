import { parseSkuDetails, type ParsedSku, type SkuFields } from "@/lib/products/sku-input";

/**
 * What's typed into "Add product" on Topps Products, checked.
 *
 * A NAME IS ENOUGH. Topps's product pages often aren't up until the drop is, and Makebot runs
 * Topps by keyword, so there may be no link to give and there's never a number to ask for. The
 * link is what members open from the name, and it can be added later.
 *
 * Every product still needs something of its own to be kept under, so the same one can't be
 * posted twice: the handle out of its link ("2026-topps-chrome-football-mega-box"), or failing
 * that the same shape made from its set and name. It's never shown -- Topps has no item number
 * a member would know -- and nothing is run by it.
 *
 * The rest of a SKU is checked by the rules every SKU page shares -- see sku-input.ts.
 */

/** The retailer these products run on: the vault's key for Topps. */
export const TOPPS_SITE = "topps";

/** The page members sign up on. */
export const TOPPS_PRODUCTS_PATH = "/dashboard/products/topps";

/** Topps's US store, by every name it has had. A handle from another of its stores carries that store's name. */
const US_STORES = new Set(["", "www", "shop"]);

/**
 * A pasted Topps link: any page on topps.com or a store of theirs under it, with the product's
 * handle where it's a product's page. Null when it isn't Topps's.
 *
 * A product's page is kept as the bare page -- no collection it was reached through, no variant,
 * no tracking -- and any other page (a release's landing page, say) as it was pasted.
 */
export function toppsLink(raw: string): { url: string; handle: string | null } | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  // On a label boundary: "nottopps.com" ends with it too.
  const store = /^(?:(.+)\.)?topps\.com$/.exec(url.hostname);
  if (!store) return null;
  url.protocol = "https:";

  const encoded = /\/products\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  if (!encoded) return { url: url.href, handle: null };
  let handle = encoded;
  try {
    // Handles carry the odd "®", which arrives percent-encoded.
    handle = decodeURIComponent(encoded);
  } catch {
    // A stray "%": kept as it came.
  }
  const prefix = US_STORES.has(store[1] ?? "") ? "" : `${store[1]}:`;
  return {
    url: `https://${url.hostname}/products/${encoded}`,
    handle: `${prefix}${handle.toLowerCase()}`,
  };
}

/** Words as a Shopify handle has them: "2026 Topps Chrome® — Mega Box" is "2026-topps-chrome-mega-box". */
function handleFrom(words: string): string {
  return words
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * A readable name from a product link, for pre-filling the name: ".../products/2026-topps-
 * chrome-football-mega-box" is "2026 Topps Chrome Football Mega Box". A starting point to
 * correct, never stored without being shown. Null when the link has none to give.
 */
export function nameFromToppsLink(raw: string): string | null {
  const handle = toppsLink(raw)?.handle;
  if (!handle) return null;
  const name = handle
    .replace(/^[^:]+:/, "")
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return name || null;
}

/** The product, or the first thing wrong with it. */
export function parseToppsProductInput(fields: SkuFields): ParsedSku {
  const link = fields.sku.trim() ? toppsLink(fields.sku) : null;
  if (fields.sku.trim() && !link) {
    return {
      ok: false,
      error: "That isn't a link on topps.com. Paste the product's page, or leave it blank.",
    };
  }

  const details = parseSkuDetails(fields, { setOptional: true });
  if (!details.ok) return details;
  const { setName, name } = details.value;
  return {
    ok: true,
    value: {
      ...details.value,
      // A name of nothing but symbols makes no handle, and is kept under itself.
      sku: link?.handle ?? (handleFrom(`${setName} ${name}`) || name.toLowerCase()),
      url: link?.url ?? null,
    },
  };
}
