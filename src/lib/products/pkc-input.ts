import { parseCents } from "@/lib/money";
import { PRODUCT_NAME_LIMIT, parseSetName } from "@/lib/products/product-input";

/**
 * What an admin types into "Post SKU" on Pokémon Center Products, checked.
 *
 * Pure, and shared: the dialog runs it to show a problem before anything is sent, and the
 * Server Action runs it again on what actually arrived, since a crafted POST skips the form.
 *
 * Pokémon Center's item number -- "10-10425-120" -- is the SKU: what members sign up for and
 * what Valor's tasks watch. A product link pasted into the SKU field works too: the number is
 * read out of it. The link members click is built from the number, as the product page
 * Pokémon Center serves for it, so there is no link field to get out of step with the SKU.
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

export type PkcProductFields = {
  /** The item number, or a product link to read it from. */
  sku: string;
  name: string;
  setName: string;
  price: string;
  /** The PAS fee per unit, as typed. Blank for none. */
  pasFee: string;
  imageUrl: string;
};

export type PkcProductInput = {
  sku: string;
  name: string;
  setName: string;
  url: string;
  priceCents: number | null;
  pasFeeCents: number | null;
  imageUrl: string | null;
};

export const EMPTY_PKC_PRODUCT: PkcProductFields = {
  sku: "",
  name: "",
  setName: "",
  price: "",
  pasFee: "",
  imageUrl: "",
};

function httpsUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** The product, or the first thing wrong with it. The rules are a Target product's, less the link. */
export function parsePkcProductInput(
  fields: PkcProductFields,
): { ok: true; value: PkcProductInput } | { ok: false; error: string } {
  if (!fields.sku.trim()) return { ok: false, error: "What's the SKU?" };
  const sku = pkcSku(fields.sku);
  if (!sku) {
    return {
      ok: false,
      error:
        "That isn't a Pokémon Center SKU. Type one like 10-10425-120, or paste the product link.",
    };
  }

  const name = fields.name.trim().replace(/\s+/g, " ");
  if (!name) return { ok: false, error: "Give it a name." };
  if (name.length > PRODUCT_NAME_LIMIT) return { ok: false, error: "That name is too long." };

  const set = parseSetName(fields.setName);
  if (!set.ok) return set;

  let priceCents: number | null = null;
  if (fields.price.trim()) {
    priceCents = parseCents(fields.price);
    if (priceCents === null || priceCents === 0)
      return { ok: false, error: "That price isn't a number." };
  }

  // Blank lists no fee. $0 is one: a product run for free says so.
  let pasFeeCents: number | null = null;
  if (fields.pasFee.trim()) {
    pasFeeCents = parseCents(fields.pasFee);
    if (pasFeeCents === null) return { ok: false, error: "That PAS fee isn't a number." };
  }

  let imageUrl: string | null = null;
  if (fields.imageUrl.trim()) {
    const image = httpsUrl(fields.imageUrl);
    if (!image) return { ok: false, error: "The image needs an https:// link." };
    imageUrl = image.href;
  }

  return {
    ok: true,
    value: {
      sku,
      name,
      setName: set.value,
      url: pkcProductUrl(sku),
      priceCents,
      pasFeeCents,
      imageUrl,
    },
  };
}
