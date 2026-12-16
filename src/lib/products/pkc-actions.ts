"use server";

import { requireAdmin } from "@/lib/auth/guard";
import { PKC_SITE } from "@/lib/products/pkc-input";
import { SKU_LISTS } from "@/lib/products/sku-lists";
import {
  createSku,
  deleteSku,
  setSkuActive,
  updateSku,
  type DeleteSkuResult,
  type SkuResult,
} from "@/lib/products/sku-store";

/**
 * Posting, editing, retiring and deleting the SKUs on Pokémon Center Products. FULL ADMINS
 * ONLY, like Target's catalog and raffles: a SKU is something every member can sign up for, and
 * these decide the task groups in the operator's Valor export.
 *
 * Kept apart from Target's actions (admin-actions.ts), which are built around sets, product
 * lines and Target links. The writes themselves are every SKU page's -- see sku-store.ts.
 */

const LIST = SKU_LISTS[PKC_SITE];

export async function createPkcProduct(raw: unknown): Promise<SkuResult> {
  const viewer = await requireAdmin();
  return createSku(viewer.discordUserId, LIST, raw);
}

export async function updatePkcProduct(raw: unknown): Promise<SkuResult> {
  const viewer = await requireAdmin();
  return updateSku(viewer.discordUserId, LIST, raw);
}

export async function setPkcProductActive(raw: unknown): Promise<SkuResult> {
  const viewer = await requireAdmin();
  return setSkuActive(viewer.discordUserId, LIST, raw);
}

export async function deletePkcProduct(raw: unknown): Promise<DeleteSkuResult> {
  const viewer = await requireAdmin();
  return deleteSku(viewer.discordUserId, LIST, raw);
}
