"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { Prisma } from "@/generated/prisma/client";
import { requireAdmin } from "@/lib/auth/guard";
import { RAFFLES_PATH } from "@/lib/products/paths";
import { parseRaffleInput } from "@/lib/raffles/raffle-input";

/**
 * Listing raffles, editing them and taking them down. FULL ADMINS ONLY, like the product catalog: a raffle
 * is something every member can be entered in, on every runner's bot.
 *
 * Every change writes an `admin_audit` row, like every other admin mutation.
 */

export type RaffleResult = { ok: true; id: string } | { ok: false; error: string };
export type DeleteRaffleResult = { ok: true } | { ok: false; error: string };

/** Only Target has raffles today, as only Target has products. */
const SITE = "target";

const fields = z
  .object({
    url: z.string().max(2000),
    sku: z.string().max(40),
    name: z.string().max(400),
    setName: z.string().max(400),
    price: z.string().max(40),
    pasFee: z.string().max(40),
    imageUrl: z.string().max(2000),
  })
  .strict();

const createRequest = z.object({ fields }).strict();
const updateRequest = z.object({ id: z.uuid(), fields }).strict();
const deleteRequest = z.object({ id: z.uuid() }).strict();

/** All an admin sets on a raffle: what the audit keeps of it, before and after. */
const DETAILS = {
  sku: true,
  name: true,
  setName: true,
  url: true,
  imageUrl: true,
  priceCents: true,
  pasFeeCents: true,
} as const;

/** "SKU 1012850572 is already listed: “Elite Trainer Box”." */
async function alreadyRaffled(sku: string): Promise<string> {
  const other = await prisma.raffle.findUnique({
    where: { siteKey_sku: { siteKey: SITE, sku } },
    select: { name: true },
  });
  return `SKU ${sku} is already listed${other ? `: “${other.name}”` : ""}.`;
}

export async function createRaffle(raw: unknown): Promise<RaffleResult> {
  const viewer = await requireAdmin();
  const request = createRequest.safeParse(raw);
  if (!request.success)
    return { ok: false, error: "That raffle didn't arrive whole. Reload the page." };
  const parsed = parseRaffleInput(request.data.fields);
  if (!parsed.ok) return parsed;
  const value = parsed.value;

  try {
    const id = await prisma.$transaction(async (tx) => {
      const row = await tx.raffle.create({
        data: { ...value, siteKey: SITE, createdBy: viewer.discordUserId },
        select: { id: true },
      });
      await tx.adminAudit.create({
        data: {
          actorDiscordId: viewer.discordUserId,
          action: "raffle.create",
          entity: "raffle",
          entityId: row.id,
          after: value,
        },
      });
      return row.id;
    });
    revalidatePath(RAFFLES_PATH);
    return { ok: true, id };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, error: await alreadyRaffled(value.sku) };
    }
    console.error("raffles: create failed", error instanceof Error ? error.message : "unknown");
    return { ok: false, error: "Couldn't save that. Nothing changed — try again." };
  }
}

/**
 * Edits a raffle: its product and its PAS fee. Entries stay as members left them -- including
 * when the product changes, which is how a wrong link gets fixed.
 */
export async function updateRaffle(raw: unknown): Promise<RaffleResult> {
  const viewer = await requireAdmin();
  const request = updateRequest.safeParse(raw);
  if (!request.success)
    return { ok: false, error: "That raffle didn't arrive whole. Reload the page." };
  const { id } = request.data;
  const parsed = parseRaffleInput(request.data.fields);
  if (!parsed.ok) return parsed;
  const value = parsed.value;

  try {
    const before = await prisma.raffle.findUnique({ where: { id }, select: DETAILS });
    if (!before) return { ok: false, error: "That raffle is gone. Reload the page." };
    await prisma.$transaction([
      prisma.raffle.update({ where: { id }, data: value }),
      prisma.adminAudit.create({
        data: {
          actorDiscordId: viewer.discordUserId,
          action: "raffle.update",
          entity: "raffle",
          entityId: id,
          before,
          after: value,
        },
      }),
    ]);
    revalidatePath(RAFFLES_PATH);
    return { ok: true, id };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, error: await alreadyRaffled(value.sku) };
    }
    console.error("raffles: update failed", error instanceof Error ? error.message : "unknown");
    return { ok: false, error: "Couldn't save that. Nothing changed — try again." };
  }
}

/**
 * Takes a raffle down, at any point: it goes, and every entry in it. Listing the product again
 * starts with nobody entered, which is why the button asks first. The next Shikari export takes
 * it off every task in each backup.
 */
export async function deleteRaffle(raw: unknown): Promise<DeleteRaffleResult> {
  const viewer = await requireAdmin();
  const request = deleteRequest.safeParse(raw);
  if (!request.success)
    return { ok: false, error: "That request didn't arrive whole. Reload the page." };
  const { id } = request.data;

  const raffle = await prisma.raffle.findUnique({
    where: { id },
    select: { ...DETAILS, _count: { select: { entries: true } } },
  });
  if (!raffle) return { ok: false, error: "That raffle is already gone. Reload the page." };
  const { _count, ...before } = raffle;

  await prisma.$transaction([
    prisma.raffle.delete({ where: { id } }),
    prisma.adminAudit.create({
      data: {
        actorDiscordId: viewer.discordUserId,
        action: "raffle.delete",
        entity: "raffle",
        entityId: id,
        before: { ...before, entries: _count.entries },
      },
    }),
  ]);

  revalidatePath(RAFFLES_PATH);
  return { ok: true };
}
