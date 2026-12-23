import { coversSite, type AdminSites } from "@/lib/auth/admin-scope";
import { PKC_PRODUCTS_PATH, PKC_SITE, parsePkcProductInput } from "@/lib/products/pkc-input";
import type { ParsedSku, SkuFields } from "@/lib/products/sku-input";
import {
  TOPPS_PRODUCTS_PATH,
  TOPPS_SITE,
  nameFromToppsLink,
  parseToppsProductInput,
} from "@/lib/products/topps-input";

/**
 * The retailers with a SKU page of their own: a plain list of what's being run, that members
 * switch themselves on for. Pokémon Center since 2026-12-12, Topps since 2026-12-15.
 *
 * One page, one editor and one set of writes serve all of them (components/products/sku-page.tsx,
 * lib/products/sku-store.ts); everything that differs between them is here. Target isn't one: its
 * products come in sets and lines, with limits and raffles, on a page built for that.
 *
 * Pure, and safe in a client component.
 */

export type SkuSite = typeof PKC_SITE | typeof TOPPS_SITE;

export type SkuList = {
  site: SkuSite;
  /** The page members sign up on. */
  path: string;
  /** What its admin_audit actions start with: "pkc_product.create". */
  audit: string;
  parse: (fields: SkuFields) => ParsedSku;
  /** A name to start from, read off what identifies the SKU, where that says one. */
  nameFrom?: (sku: string) => string | null;
  /**
   * Whether the retailer's RUNNERS post here as well as full admins.
   *
   * Topps's do: CrispHeinz runs it, and what he runs is his to say. Pokémon Center's don't: its
   * SKUs decide the task groups in the operator's own Valor export.
   */
  runnersPost: boolean;
  /**
   * Whether the retailer's files on the admin Profiles page can be narrowed to who signed up.
   *
   * On Topps that page is how its bot gets loaded. Pokémon Center's sign-ups go out through the
   * Valor export instead, which builds from them itself.
   */
  filesBySignup: boolean;
  /** Whether a SKU's number means anything to a member. Topps has none; see topps-input.ts. */
  showSku: boolean;
  /** What the field that identifies a SKU is called in its form, and the set's. */
  skuLabel: string;
  setLabel: string;
};

export const SKU_LISTS: Readonly<Record<SkuSite, SkuList>> = {
  [PKC_SITE]: {
    site: PKC_SITE,
    path: PKC_PRODUCTS_PATH,
    audit: "pkc_product",
    parse: parsePkcProductInput,
    runnersPost: false,
    filesBySignup: false,
    showSku: true,
    skuLabel: "SKU",
    setLabel: "Set",
  },
  [TOPPS_SITE]: {
    site: TOPPS_SITE,
    path: TOPPS_PRODUCTS_PATH,
    audit: "topps_product",
    parse: parseToppsProductInput,
    nameFrom: nameFromToppsLink,
    runnersPost: true,
    filesBySignup: true,
    showSku: false,
    skuLabel: "Product link (optional)",
    setLabel: "Set (optional)",
  },
};

/** This retailer's SKU list, or null where members don't sign up from one. */
export function skuListFor(site: string): SkuList | null {
  return Object.hasOwn(SKU_LISTS, site) ? SKU_LISTS[site as SkuSite] : null;
}

/**
 * Whether this viewer posts, edits, retires and deletes on a list: a full admin always, and the
 * retailer's runners where they keep it themselves (`runnersPost`). Read by the page, which
 * offers it, and by the actions, which are what hold.
 */
export function mayPostSkus(
  viewer: { isAdmin: boolean; adminSites: AdminSites },
  list: SkuList,
): boolean {
  return viewer.isAdmin || (list.runnersPost && coversSite(viewer.adminSites, list.site));
}
