import { parseSkuDetails, type SkuFields, type SkuInput } from "@/lib/products/sku-input";

/**
 * What an admin types into "Add product" on Pokémon Center Products, checked.
 *
 * Pokémon Center's item number -- "10-10425-120" -- is the SKU: what members sign up for and
 * what Valor's tasks watch. A product link pasted into the SKU field works too: the number is
 * read out of it. The link members click is built from the number, as the product page
 * Pokémon Center serves for it, so there is no link field to get out of step with the SKU.
 *
 * The rest of a SKU is checked by the rules every SKU page shares -- see sku-input.ts.
 */

/** The retailer these products run on: the vault's key for Pokémon Center. */
export const PKC_SITE = "pokemon-center";

/** The page members sign up on. Its actions refresh it, and Target's links to it. */
export const PKC_PRODUCTS_PATH = "/dashboard/products/pokemon-center";

/** Letters, digits and dashes -- the Marketplace's rule for the same numbers (listing-input.ts). */
const PKC_SKU_RE = /^[A-Za-z0-9][A-Za-z0-9-]{2,39}$/;

/**
 * The number in a product link: pokemoncenter.com/product/10-10425-120/some-slug, with or
 * without www and a locale ("/en-us/product/…"), as the win reader takes them (win-emails.ts).
 */
const PKC_LINK_RE =
  /^https?:\/\/(?:www\.)?pokemoncenter\.com\/(?:[a-z]{2}-[a-z]{2}\/)?product\/([0-9A-Za-z][0-9A-Za-z-]{2,39})(?=[/?#]|$)/i;

/** The item number typed, or read out of a pasted product link; null when it's neither. */
export function pkcSku(raw: string): string | null {
  const typed = raw.trim();
  if (PKC_SKU_RE.test(typed)) return typed;
  return PKC_LINK_RE.exec(typed)?.[1] ?? null;
}

/** The product page members are sent to for a SKU. */
export function pkcProductUrl(sku: string): string {
  return `https://www.pokemoncenter.com/product/${encodeURIComponent(sku)}`;
}

/** The product, or the first thing wrong with it. The rules are a Target product's, less the link. */
export function parsePkcProductInput(
  fields: SkuFields,
): { ok: true; value: SkuInput } | { ok: false; error: string } {
  if (!fields.sku.trim()) return { ok: false, error: "What's the SKU?" };
  const sku = pkcSku(fields.sku);
  if (!sku) {
    return {
      ok: false,
      error:
        "That isn't a Pokémon Center SKU. Type one like 10-10425-120, or paste the product link.",
    };
  }

  const details = parseSkuDetails(fields);
  if (!details.ok) return details;
  return { ok: true, value: { ...details.value, sku, url: pkcProductUrl(sku) } };
}
