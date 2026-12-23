"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { requireMember } from "@/lib/auth/guard";
import { TARGET_PRODUCTS_PATH } from "@/lib/products/paths";
import { MAX_QTY, defaultQtyFor } from "@/lib/products/qty";
import { SKU_LISTS } from "@/lib/products/sku-lists";

/**
 * A member picking which drop products they want to be run for, and how many of each.
 *
 * Every write is narrowed to the signed-in member: the id comes from the guard, never the
 * request, and a profile id in the request counts only if it is theirs and on the product's
 * retailer. A Server Action is a public POST endpoint, so that check lives here rather than
 * in what the page chose to render.
 */

const qty = z.number().int().min(1).max(MAX_QTY);
const input = z
  .object({
    productIds: z.array(z.uuid()).min(1).max(200),
    // off: not run for these. all: every profile they hold there, now and later.
    // some: exactly the profiles listed.
    mode: z.enum(["off", "all", "some"]),
    profileIds: z.array(z.uuid()).max(500).default([]),
    // How many each checkout buys, for every profile it runs on. Null: the product's default
    // (defaultQtyFor). Up to MAX_QTY whatever the product's limit: past it is warned about on
    // the page, never refused here. Left out, the qty stays as it is.
    qty: qty.nullable().optional(),
    // Profiles that buy a number of their own instead. Read only with `qty`.
    profileQty: z.record(z.uuid(), qty).default({}),
  })
  .strict();

export type ChoiceResult = { ok: true } | { ok: false; error: string };

export async function saveProductChoice(raw: unknown): Promise<ChoiceResult> {
  const viewer = await requireMember();
  const parsed = input.safeParse(raw);
  if (!parsed.success)
    return { ok: false, error: "That didn't save. Reload the page and try again." };
  const productIds = [...new Set(parsed.data.productIds)];
  const profileIds = [...new Set(parsed.data.profileIds)];
  const { mode, qty, profileQty } = parsed.data;

  // Retired products can still be switched OFF -- a member tidying up shouldn't be told no --
  // but nothing retired can be switched on.
  const products = await prisma.dropProduct.findMany({
    where: { id: { in: productIds }, ...(mode === "off" ? {} : { active: true }) },
    select: { id: true, siteKey: true, maxQty: true },
  });
  if (products.length !== productIds.length) {
    return { ok: false, error: "That product isn't available any more. Reload the page." };
  }

  if (mode === "some" && profileIds.length === 0) {
    return { ok: false, error: "Pick at least one profile, or switch it off." };
  }
  const named = [...new Set([...(mode === "some" ? profileIds : []), ...Object.keys(profileQty)])];
  if (named.length > 0) {
    const sites = [...new Set(products.map((p) => p.siteKey))];
    const mine = await prisma.vaultProfile.count({
      where: {
        id: { in: named },
        discordUserId: viewer.discordUserId,
        siteKey: { in: sites },
      },
    });
    if (mine !== named.length) return { ok: false, error: "Those aren't your profiles." };
  }

  try {
    await prisma.$transaction(async (tx) => {
      if (mode === "off") {
        await tx.productSelection.deleteMany({
          where: { productId: { in: productIds }, discordUserId: viewer.discordUserId },
        });
        return;
      }
      for (const { id: productId, maxQty } of products) {
        const selection = await tx.productSelection.upsert({
          where: { productId_discordUserId: { productId, discordUserId: viewer.discordUserId } },
          create: {
            productId,
            discordUserId: viewer.discordUserId,
            allProfiles: mode === "all",
            qty,
          },
          update: { allProfiles: mode === "all", qty },
          select: { id: true },
        });
        await tx.productSelectionProfile.deleteMany({ where: { selectionId: selection.id } });
        if (mode === "some") {
          await tx.productSelectionProfile.createMany({
            data: profileIds.map((profileId) => ({ selectionId: selection.id, profileId })),
          });
        }
        if (qty === undefined) continue;
        await tx.productSelectionQty.deleteMany({ where: { selectionId: selection.id } });
        // One that's the same as the rest is no number of its own: it follows them.
        const shared = qty ?? defaultQtyFor(maxQty);
        await tx.productSelectionQty.createMany({
          data: Object.entries(profileQty)
            .filter(([, own]) => own !== shared)
            .map(([profileId, own]) => ({ selectionId: selection.id, profileId, qty: own })),
        });
      }
    });
  } catch (error) {
    console.error(
      "products: saving a choice failed",
      error instanceof Error ? error.message : "unknown",
    );
    return { ok: false, error: "That didn't save. Try again." };
  }

  // Pokémon Center's and Topps's SKUs are switched on here too, from their own pages.
  revalidatePath(TARGET_PRODUCTS_PATH);
  for (const list of Object.values(SKU_LISTS)) revalidatePath(list.path);
  return { ok: true };
}
