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
  /** The words on the page and in the editor that are this retailer's own. */
  copy: {
    skuLabel: string;
    skuPlaceholder: string;
    skuHint: string;
    namePlaceholder: string;
    setLabel: string;
    setPlaceholder: string;
    imagePlaceholder: string;
    /** Under the editor's title: what posting one does, and what editing one does. */
    posting: string;
    editing: string;
    /** To whoever posts here, while nothing is posted. */
    empty: string;
    retired: string;
  };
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
    copy: {
      skuLabel: "SKU",
      skuPlaceholder: "10-10425-120",
      skuHint:
        "Pokémon Center’s item number, or paste the product link and the number is read from it. It’s what Valor’s tasks watch.",
      namePlaceholder: "Elite Trainer Box",
      setLabel: "Set name",
      setPlaceholder: "Mega Evolution — Ascended Heroes",
      imagePlaceholder: "https://www.pokemoncenter.com/images/…",
      posting:
        "Members can sign up as soon as it’s posted. The Valor export builds a task group for each combination of SKUs signed up for.",
      editing:
        "Sign-ups stay as members left them. The next Valor export builds from what you save.",
      empty:
        "No SKUs are posted. “Post SKU” puts one up for members to sign up for; once any is up, the Valor export offers to build from the sign-ups.",
      retired:
        "Off the page and out of the Valor export. Restoring one brings back every sign-up as it was.",
    },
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
    copy: {
      skuLabel: "Product link (optional)",
      skuPlaceholder: "https://shop.topps.com/products/…",
      skuHint: "What members open from the name. Leave it blank if the page isn’t up yet.",
      namePlaceholder: "2026 Topps Chrome Football Mega Box",
      setLabel: "Set name (optional)",
      setPlaceholder: "2026 Topps Chrome Football",
      imagePlaceholder: "https://cdn.shopify.com/…",
      posting:
        "Members can sign up as soon as it’s posted. The Topps files on the admin Profiles page can then hold only who did.",
      editing: "Sign-ups stay as members left them.",
      empty:
        "No SKUs are posted. “Post SKU” puts one up for members to sign up for; once any is up, the Topps files on the admin Profiles page can hold only who did.",
      retired:
        "Off the page, with its sign-ups out of the files on the admin Profiles page. Restoring one brings back every sign-up as it was.",
    },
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
