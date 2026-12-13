"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { Prisma } from "@/generated/prisma/client";
import { requireAdmin } from "@/lib/auth/guard";
import {
  PKC_PRODUCTS_PATH,
  PKC_SITE,
  parsePkcProductInput,
  type PkcProductInput,
} from "@/lib/products/pkc-input";

/**
 * Posting, editing, retiring and deleting the SKUs on Pokémon Center Products. FULL ADMINS
 * ONLY, like Target's catalog and raffles: a SKU is something every member can sign up for.
 *
 * Kept apart from Target's actions (admin-actions.ts), which are built around sets, product
 * lines and Target links, and narrowed to Pokémon Center's rows: an id from another retailer
 * is "gone", so nothing here can touch a Target product.
 *
 * Every change writes an `admin_audit` row, like every other admin mutation.
 */

export type PkcProductResult = { ok: true; id: string } | { ok: false; error: string };
export type DeletePkcProductResult = { ok: true; picks: number } | { ok: false; error: string };

const fields = z
  .object({
    sku: z.string().max(2000),
    name: z.string().max(400),
    setName: z.string().max(200),
    price: z.string().max(40),
    pasFee: z.string().max(40),
    imageUrl: z.string().max(2000),
  })
  .strict();

const createRequest = z.object({ fields }).strict();
const updateRequest = z.object({ id: z.uuid(), fields }).strict();
const activeRequest = z.object({ id: z.uuid(), active: z.boolean() }).strict();
const deleteRequest = z
  .object({
    id: z.uuid(),
    /** How many members' sign-ups the page showed: if it has moved, nothing is deleted. */
    picks: z.number().int().min(0).max(100_000),
  })
  .strict();

const GONE = "That SKU is gone. Reload the page.";

/** "SKU 10-10425-120 is already posted as “Elite Trainer Box”." */
async function postedAlready(sku: string): Promise<string> {
  const other = await prisma.dropProduct.findUnique({
    where: { siteKey_sku: { siteKey: PKC_SITE, sku } },
    select: { name: true, active: true },
  });
  if (!other) return `SKU ${sku} is already posted.`;
  return (
    `SKU ${sku} is already posted as “${other.name}”` +
    (other.active ? "." : " (retired — restore it instead).")
  );
}

/** One of Pokémon Center's products, or null -- never another retailer's. */
function findPkcProduct(id: string) {
  return prisma.dropProduct.findFirst({
    where: { id, siteKey: PKC_SITE },
    select: {
      sku: true,
      name: true,
      setName: true,
      url: true,
      priceCents: true,
      pasFeeCents: true,
      imageUrl: true,
      active: true,
    },
  });
}

export async function createPkcProduct(raw: unknown): Promise<PkcProductResult> {
  const viewer = await requireAdmin();
  const request = createRequest.safeParse(raw);
  if (!request.success)
    return { ok: false, error: "That SKU didn't arrive whole. Reload the page." };
  const parsed = parsePkcProductInput(request.data.fields);
  if (!parsed.ok) return parsed;
  const value = parsed.value;

  try {
    const id = await prisma.$transaction(async (tx) => {
      const row = await tx.dropProduct.create({
        data: { ...value, siteKey: PKC_SITE, createdBy: viewer.discordUserId },
        select: { id: true },
      });
      await tx.adminAudit.create({
        data: {
          actorDiscordId: viewer.discordUserId,
          action: "pkc_product.create",
          entity: "drop_product",
          entityId: row.id,
          after: value,
        },
      });
      return row.id;
    });
    revalidatePath(PKC_PRODUCTS_PATH);
    return { ok: true, id };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, error: await postedAlready(value.sku) };
    }
    console.error(
      "pkc products: create failed",
      error instanceof Error ? error.message : "unknown",
    );
    return { ok: false, error: "Couldn't save that. Nothing changed — try again." };
  }
}

/**
 * Edits a SKU. Sign-ups stay as members left them -- including when the SKU itself changes,
 * which is how a typo gets fixed. The next export builds its groups from the new number.
 */
export async function updatePkcProduct(raw: unknown): Promise<PkcProductResult> {
  const viewer = await requireAdmin();
  const request = updateRequest.safeParse(raw);
  if (!request.success)
    return { ok: false, error: "That SKU didn't arrive whole. Reload the page." };
  const { id } = request.data;
  const parsed = parsePkcProductInput(request.data.fields);
  if (!parsed.ok) return parsed;
  const value = parsed.value;

  try {
    const found = await findPkcProduct(id);
    if (!found) return { ok: false, error: GONE };
    const before: PkcProductInput = {
      sku: found.sku,
      name: found.name,
      setName: found.setName,
      url: found.url,
      priceCents: found.priceCents,
      pasFeeCents: found.pasFeeCents,
      imageUrl: found.imageUrl,
    };
    await prisma.$transaction([
      prisma.dropProduct.update({ where: { id }, data: value }),
      prisma.adminAudit.create({
        data: {
          actorDiscordId: viewer.discordUserId,
          action: "pkc_product.update",
          entity: "drop_product",
          entityId: id,
          before,
          after: value,
        },
      }),
    ]);
    revalidatePath(PKC_PRODUCTS_PATH);
    return { ok: true, id };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, error: await postedAlready(value.sku) };
    }
    console.error(
      "pkc products: update failed",
      error instanceof Error ? error.message : "unknown",
    );
    return { ok: false, error: "Couldn't save that. Nothing changed — try again." };
  }
}

/**
 * Retire or restore. Retiring takes a SKU off the page and out of the Valor export's groups,
 * and keeps who signed up for it: restoring it brings every sign-up back as it was.
 */
export async function setPkcProductActive(raw: unknown): Promise<PkcProductResult> {
  const viewer = await requireAdmin();
  const request = activeRequest.safeParse(raw);
  if (!request.success) return { ok: false, error: "That didn't arrive whole. Reload the page." };
  const { id, active } = request.data;

  const product = await findPkcProduct(id);
  if (!product) return { ok: false, error: GONE };
  if (product.active === active) return { ok: true, id };

  await prisma.$transaction([
    prisma.dropProduct.update({ where: { id }, data: { active } }),
    prisma.adminAudit.create({
      data: {
        actorDiscordId: viewer.discordUserId,
        action: active ? "pkc_product.restore" : "pkc_product.retire",
        entity: "drop_product",
        entityId: id,
        before: { active: product.active },
        after: { active },
      },
    }),
  ]);
  revalidatePath(PKC_PRODUCTS_PATH);
  return { ok: true, id };
}

/**
 * Deletes a SKU and every member's sign-up for it. Unlike retiring, there's no bringing it
 * back -- which is why the button takes two clicks, and why nothing is deleted if more
 * members have signed up since the page loaded.
 */
export async function deletePkcProduct(raw: unknown): Promise<DeletePkcProductResult> {
  const viewer = await requireAdmin();
  const request = deleteRequest.safeParse(raw);
  if (!request.success) return { ok: false, error: "That didn't arrive whole. Reload the page." };
  const { id } = request.data;

  const product = await findPkcProduct(id);
  if (!product) return { ok: false, error: "That SKU is already gone. Reload the page." };
  const picks = await prisma.productSelection.count({ where: { productId: id } });
  if (picks !== request.data.picks) {
    return {
      ok: false,
      error: "Sign-ups changed since the page loaded. Reload the page and check before deleting.",
    };
  }

  await prisma.$transaction([
    prisma.dropProduct.delete({ where: { id } }),
    prisma.adminAudit.create({
      data: {
        actorDiscordId: viewer.discordUserId,
        action: "pkc_product.delete",
        entity: "drop_product",
        entityId: id,
        before: { ...product, picks },
      },
    }),
  ]);
  revalidatePath(PKC_PRODUCTS_PATH);
  return { ok: true, picks };
}
