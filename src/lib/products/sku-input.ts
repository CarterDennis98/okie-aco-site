import { parseCents } from "@/lib/money";
import { PRODUCT_NAME_LIMIT, parseSetName } from "@/lib/products/product-input";

/**
 * What goes into "Add product" on a retailer's own SKU page, and the rules they all share.
 *
 * The retailers differ only in what identifies a SKU -- Pokémon Center's item number, a Topps
 * product link -- so each one's module reads that (pkc-input.ts, topps-input.ts) and the rest
 * is checked here, the same way for both. Target's products have their own (product-input.ts):
 * they're built around sets, lines and limits these don't have.
 *
 * Pure, and shared: the dialog runs it to show a problem before anything is sent, and the
 * Server Action runs it again on what actually arrived, since a crafted POST skips the form.
 */

export type SkuFields = {
  /** What identifies it, as typed: an item number, or a product link. */
  sku: string;
  name: string;
  setName: string;
  price: string;
  /** The PAS fee per unit, as typed. Blank for none. */
  pasFee: string;
  imageUrl: string;
};

export type SkuInput = {
  sku: string;
  name: string;
  /** "" where the retailer's SKUs needn't name a set, and this one doesn't. */
  setName: string;
  /** The product's page; null where a SKU can go up without one, and this one did. */
  url: string | null;
  priceCents: number | null;
  pasFeeCents: number | null;
  imageUrl: string | null;
};

export type ParsedSku = { ok: true; value: SkuInput } | { ok: false; error: string };

export const EMPTY_SKU: SkuFields = {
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

/** Everything about a SKU but its identity, or the first thing wrong with it. A Target product's rules. */
export function parseSkuDetails(
  fields: SkuFields,
  { setOptional = false }: { setOptional?: boolean } = {},
):
  | {
      ok: true;
      value: Pick<SkuInput, "name" | "setName" | "priceCents" | "pasFeeCents" | "imageUrl">;
    }
  | { ok: false; error: string } {
  const name = fields.name.trim().replace(/\s+/g, " ");
  if (!name) return { ok: false, error: "Give it a name." };
  if (name.length > PRODUCT_NAME_LIMIT) return { ok: false, error: "That name is too long." };

  let setName = "";
  if (!setOptional || fields.setName.trim()) {
    const set = parseSetName(fields.setName);
    if (!set.ok) return set;
    setName = set.value;
  }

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

  return { ok: true, value: { name, setName, priceCents, pasFeeCents, imageUrl } };
}
