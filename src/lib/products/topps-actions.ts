"use server";

import { notFound } from "next/navigation";
import { requireAnyAdmin } from "@/lib/auth/guard";
import { SKU_LISTS, mayPostSkus } from "@/lib/products/sku-lists";
import {
  createSku,
  deleteSku,
  setSkuActive,
  updateSku,
  type DeleteSkuResult,
  type SkuResult,
} from "@/lib/products/sku-store";
import { TOPPS_SITE } from "@/lib/products/topps-input";

/**
 * Posting, editing, retiring and deleting the SKUs on Topps Products: full admins, and TOPPS'S
 * RUNNERS -- CrispHeinz, who decides what he runs each drop. Another retailer's runner gets the
 * 404 anyone else does.
 *
 * The writes themselves are every SKU page's -- see sku-store.ts.
 */

const LIST = SKU_LISTS[TOPPS_SITE];

/** Who is posting, once it's settled that they may. */
async function poster(): Promise<string> {
  const viewer = await requireAnyAdmin();
  if (!mayPostSkus(viewer, LIST)) notFound();
  return viewer.discordUserId;
}

export async function createToppsProduct(raw: unknown): Promise<SkuResult> {
  return createSku(await poster(), LIST, raw);
}

export async function updateToppsProduct(raw: unknown): Promise<SkuResult> {
  return updateSku(await poster(), LIST, raw);
}

export async function setToppsProductActive(raw: unknown): Promise<SkuResult> {
  return setSkuActive(await poster(), LIST, raw);
}

export async function deleteToppsProduct(raw: unknown): Promise<DeleteSkuResult> {
  return deleteSku(await poster(), LIST, raw);
}
