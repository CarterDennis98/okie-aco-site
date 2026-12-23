import { parseProductInput } from "@/lib/products/product-input";

/**
 * What an admin types into "New raffle" or "Edit raffle", checked.
 *
 * Pure, and shared: the dialog runs it to show a problem before anything is sent, and the
 * Server Action runs it again on what actually arrived, since a crafted POST skips the form.
 *
 * The product half is a product's own check (parseProductInput) -- the same Target link, the
 * same TCIN pulled out of it and held to it, the same name, price, PAS fee and image rules --
 * so a raffle's product is never looser than one listed on Target Products. Picking a listed
 * product only fills these fields in; what's saved is what they say.
 */

export type RaffleFields = {
  url: string;
  sku: string;
  name: string;
  /** The product's set, as typed. Blank for none. */
  setName: string;
  price: string;
  /** The PAS fee per unit on a win, as typed. Blank for none. See Raffle.pasFeeCents. */
  pasFee: string;
  imageUrl: string;
};

export type RaffleInput = {
  sku: string;
  name: string;
  setName: string | null;
  url: string;
  imageUrl: string | null;
  priceCents: number | null;
  pasFeeCents: number | null;
};

export const EMPTY_RAFFLE: RaffleFields = {
  url: "",
  sku: "",
  name: "",
  setName: "",
  price: "",
  pasFee: "",
  imageUrl: "",
};

/** The raffle, or the first thing wrong with it. */
export function parseRaffleInput(
  fields: RaffleFields,
): { ok: true; value: RaffleInput } | { ok: false; error: string } {
  const hasSet = fields.setName.trim() !== "";
  const product = parseProductInput({
    // A product's own check, but for its set, which a raffle can go without, and its limit,
    // which a raffle doesn't have. The fee is a product's rule too -- blank lists none, $0 says
    // a win is free.
    setName: hasSet ? fields.setName : "None",
    name: fields.name,
    url: fields.url,
    sku: fields.sku,
    price: fields.price,
    pasFee: fields.pasFee,
    imageUrl: fields.imageUrl,
    maxQty: "",
  });
  if (!product.ok) return product;

  const { sku, name, url, imageUrl, priceCents, pasFeeCents } = product.value;
  const setName = hasSet ? product.value.setName : null;
  return { ok: true, value: { sku, name, setName, url, imageUrl, priceCents, pasFeeCents } };
}
