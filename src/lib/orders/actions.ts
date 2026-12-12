"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { requireMember } from "@/lib/auth/guard";
import {
  checkMemberOrders,
  ORDERS_REFRESH_COOLDOWN_MS,
  type MailboxTrouble,
  type OrdersCheck,
} from "@/lib/orders/tracking";

/**
 * The member's two controls over order tracking, on their dashboard: Check for updates (read
 * their order emails now, once per five minutes) and the switch that turns it off and on.
 *
 * Only ever the signed-in member's own: every id here is requireMember()'s.
 */

export type OrdersResult = { ok: true; message: string } | { ok: false; error: string };

const DASHBOARD = "/dashboard";

function troubleList(trouble: MailboxTrouble[]): string {
  return trouble.map((t) => `${t.email} (${t.reason})`).join("; ");
}

function says(result: OrdersCheck): OrdersResult {
  if (!result.ok) {
    if (result.kind === "nothing") return { ok: true, message: result.error };
    if (result.kind === "trouble")
      return {
        ok: false,
        error: `Couldn't read your order emails: ${troubleList(result.trouble)}.`,
      };
    return { ok: false, error: result.error };
  }
  const found =
    result.updated === 0
      ? "Read your order emails — nothing new."
      : `Read your order emails — ${result.updated} update${result.updated === 1 ? "" : "s"}${result.told ? ", and the bot DMed you about it" : ""}.`;
  return result.trouble.length === 0
    ? { ok: true, message: found }
    : { ok: true, message: `${found} Couldn't read ${troubleList(result.trouble)}.` };
}

/** Check for updates: the member's order mailboxes, read now. */
export async function checkMyOrders(): Promise<OrdersResult> {
  const viewer = await requireMember();
  const now = new Date();
  // The cooldown, claimed with a conditional stamp, so two presses at once read once.
  const claimed = await prisma.discordMember.updateMany({
    where: {
      discordUserId: viewer.discordUserId,
      orderTrackingOffAt: null,
      OR: [
        { ordersRefreshedAt: null },
        { ordersRefreshedAt: { lte: new Date(now.getTime() - ORDERS_REFRESH_COOLDOWN_MS) } },
      ],
    },
    data: { ordersRefreshedAt: now },
  });
  if (claimed.count === 0) {
    const member = await prisma.discordMember.findUnique({
      where: { discordUserId: viewer.discordUserId },
      select: { orderTrackingOffAt: true, ordersRefreshedAt: true },
    });
    if (!member) return { ok: false, error: "Reload the page and try again." };
    if (member.orderTrackingOffAt)
      return { ok: false, error: "Order tracking is switched off. Switch it on first." };
    const waitMs =
      ORDERS_REFRESH_COOLDOWN_MS - (now.getTime() - (member.ordersRefreshedAt?.getTime() ?? 0));
    const minutes = Math.max(1, Math.ceil(waitMs / 60_000));
    return {
      ok: false,
      error: `Just checked. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
    };
  }

  const result = await checkMemberOrders(viewer.discordUserId, { mode: "manual", now });
  revalidatePath(DASHBOARD);
  return says(result);
}

const switchInput = z.object({ on: z.boolean() }).strict();

/**
 * The switch. Off: nothing more is read for it, no DMs, and what it found is deleted -- each
 * order's status, and where the reads had got to. On again: the mailboxes are read afresh, the
 * first time quietly, as for anyone new.
 */
export async function setOrderTracking(raw: unknown): Promise<OrdersResult> {
  const viewer = await requireMember();
  const parsed = switchInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const discordUserId = viewer.discordUserId;

  if (parsed.data.on) {
    await prisma.discordMember.updateMany({
      where: { discordUserId },
      data: { orderTrackingOffAt: null },
    });
    revalidatePath(DASHBOARD);
    return {
      ok: true,
      message:
        "Order tracking is on. Your order emails are read every three hours while an order's on its way — the first read within three hours, or now with Check for updates.",
    };
  }

  await prisma.$transaction([
    prisma.discordMember.updateMany({
      where: { discordUserId, orderTrackingOffAt: null },
      data: { orderTrackingOffAt: new Date() },
    }),
    prisma.emailCredential.updateMany({
      where: { discordUserId },
      data: { ordersReadThrough: null },
    }),
    prisma.checkoutOrder.deleteMany({
      where: { checkout: { profile: { is: { discordUserId } } } },
    }),
  ]);
  revalidatePath(DASHBOARD);
  return {
    ok: true,
    message:
      "Order tracking is off: your order emails aren't read for it, and what it found is deleted.",
  };
}
