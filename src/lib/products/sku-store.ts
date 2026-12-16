import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { Prisma } from "@/generated/prisma/client";
import type { SkuInput } from "@/lib/products/sku-input";
import type { SkuList } from "@/lib/products/sku-lists";

/**
 * The writes behind a retailer's SKU page: posting, editing, retiring and deleting.
 *
 * NOTHING HERE ASKS WHO IS CALLING. Each retailer's own Server Actions do (pkc-actions.ts,
 * topps-actions.ts), then hand over who it was and which list -- a SKU is something every member
 * can sign up for, so who posts is a rule per retailer.
 *
 * Every lookup is narrowed to the list's retailer: an id from another one is "gone", so nothing
 * here can touch a Target product or another list's SKU. Every change writes an `admin_audit`
 * row, like every other admin mutation.
 */

export type SkuResult = { ok: true; id: string } | { ok: false; error: string };
export type DeleteSkuResult = { ok: true; picks: number } | { ok: false; error: string };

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
async function postedAlready(list: SkuList, sku: string): Promise<string> {
  const other = await prisma.dropProduct.findUnique({
    where: { siteKey_sku: { siteKey: list.site, sku } },
    select: { name: true, active: true },
  });
  const subject = list.showSku ? `SKU ${sku}` : "That";
  if (!other) return `${subject} is already posted.`;
  return (
    `${subject} is already posted as “${other.name}”` +
    (other.active ? "." : " (retired — restore it instead).")
  );
}

/** One of this list's SKUs, or null -- never another retailer's. */
function findSku(list: SkuList, id: string) {
  return prisma.dropProduct.findFirst({
    where: { id, siteKey: list.site },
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

export async function createSku(actor: string, list: SkuList, raw: unknown): Promise<SkuResult> {
  const request = createRequest.safeParse(raw);
  if (!request.success)
    return { ok: false, error: "That SKU didn't arrive whole. Reload the page." };
  const parsed = list.parse(request.data.fields);
  if (!parsed.ok) return parsed;
  const value = parsed.value;

  try {
    const id = await prisma.$transaction(async (tx) => {
      const row = await tx.dropProduct.create({
        data: { ...value, siteKey: list.site, createdBy: actor },
        select: { id: true },
      });
      await tx.adminAudit.create({
        data: {
          actorDiscordId: actor,
          action: `${list.audit}.create`,
          entity: "drop_product",
          entityId: row.id,
          after: value,
        },
      });
      return row.id;
    });
    revalidatePath(list.path);
    return { ok: true, id };
  } catch (error) {
    return failed(error, list, value.sku, "create");
  }
}

/**
 * Edits a SKU. Sign-ups stay as members left them -- including when the SKU itself changes,
 * which is how a typo gets fixed. The next export builds from what it is now.
 */
export async function updateSku(actor: string, list: SkuList, raw: unknown): Promise<SkuResult> {
  const request = updateRequest.safeParse(raw);
  if (!request.success)
    return { ok: false, error: "That SKU didn't arrive whole. Reload the page." };
  const { id } = request.data;
  const parsed = list.parse(request.data.fields);
  if (!parsed.ok) return parsed;
  const value = parsed.value;

  try {
    const found = await findSku(list, id);
    if (!found) return { ok: false, error: GONE };
    const before: SkuInput = {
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
          actorDiscordId: actor,
          action: `${list.audit}.update`,
          entity: "drop_product",
          entityId: id,
          before,
          after: value,
        },
      }),
    ]);
    revalidatePath(list.path);
    return { ok: true, id };
  } catch (error) {
    return failed(error, list, value.sku, "update");
  }
}

/** A save that threw: the same SKU posted twice, said as that, or anything else, logged. */
async function failed(
  error: unknown,
  list: SkuList,
  sku: string,
  doing: "create" | "update",
): Promise<{ ok: false; error: string }> {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return { ok: false, error: await postedAlready(list, sku) };
  }
  console.error(
    `${list.site} skus: ${doing} failed`,
    error instanceof Error ? error.message : "unknown",
  );
  return { ok: false, error: "Couldn't save that. Nothing changed — try again." };
}

/**
 * Retire or restore. Retiring takes a SKU off the page and out of what's built from its
 * sign-ups, and keeps who signed up for it: restoring it brings every sign-up back as it was.
 */
export async function setSkuActive(actor: string, list: SkuList, raw: unknown): Promise<SkuResult> {
  const request = activeRequest.safeParse(raw);
  if (!request.success) return { ok: false, error: "That didn't arrive whole. Reload the page." };
  const { id, active } = request.data;

  const product = await findSku(list, id);
  if (!product) return { ok: false, error: GONE };
  if (product.active === active) return { ok: true, id };

  await prisma.$transaction([
    prisma.dropProduct.update({ where: { id }, data: { active } }),
    prisma.adminAudit.create({
      data: {
        actorDiscordId: actor,
        action: `${list.audit}.${active ? "restore" : "retire"}`,
        entity: "drop_product",
        entityId: id,
        before: { active: product.active },
        after: { active },
      },
    }),
  ]);
  revalidatePath(list.path);
  return { ok: true, id };
}

/**
 * Deletes a SKU and every member's sign-up for it. Unlike retiring, there's no bringing it
 * back -- which is why the button takes two clicks, and why nothing is deleted if more
 * members have signed up since the page loaded.
 */
export async function deleteSku(
  actor: string,
  list: SkuList,
  raw: unknown,
): Promise<DeleteSkuResult> {
  const request = deleteRequest.safeParse(raw);
  if (!request.success) return { ok: false, error: "That didn't arrive whole. Reload the page." };
  const { id } = request.data;

  const product = await findSku(list, id);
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
        actorDiscordId: actor,
        action: `${list.audit}.delete`,
        entity: "drop_product",
        entityId: id,
        before: { ...product, picks },
      },
    }),
  ]);
  revalidatePath(list.path);
  return { ok: true, picks };
}
