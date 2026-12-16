import {
  createPkcProduct,
  deletePkcProduct,
  setPkcProductActive,
  updatePkcProduct,
} from "@/lib/products/pkc-actions";
import { PKC_SITE } from "@/lib/products/pkc-input";
import type { SkuSite } from "@/lib/products/sku-lists";
import type { DeleteSkuResult, SkuResult } from "@/lib/products/sku-store";
import {
  createToppsProduct,
  deleteToppsProduct,
  setToppsProductActive,
  updateToppsProduct,
} from "@/lib/products/topps-actions";
import { TOPPS_SITE } from "@/lib/products/topps-input";

/**
 * Each retailer's own posting actions, for the one editor that serves every SKU page. Separate
 * Server Actions rather than one that takes a retailer: who may post is decided inside each, so
 * no request can name its way past a retailer's rule.
 */
export const SKU_ACTIONS: Readonly<
  Record<
    SkuSite,
    {
      create: (request: unknown) => Promise<SkuResult>;
      update: (request: unknown) => Promise<SkuResult>;
      setActive: (request: unknown) => Promise<SkuResult>;
      remove: (request: unknown) => Promise<DeleteSkuResult>;
    }
  >
> = {
  [PKC_SITE]: {
    create: createPkcProduct,
    update: updatePkcProduct,
    setActive: setPkcProductActive,
    remove: deletePkcProduct,
  },
  [TOPPS_SITE]: {
    create: createToppsProduct,
    update: updateToppsProduct,
    setActive: setToppsProductActive,
    remove: deleteToppsProduct,
  },
};
