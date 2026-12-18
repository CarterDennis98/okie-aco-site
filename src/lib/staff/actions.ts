"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/db/client";
import { currentViewer } from "@/lib/auth/guard";
import { genKindsOf } from "@/lib/auth/staff";
import { staffPaymentInput } from "@/lib/staff/payment";

/**
 * A team member, peacemaker or a Marketplace seller saving their own payment info. Theirs only:
 * the id is the guard's, never the request's, and only someone who can claim a request or post a
 * listing has any to keep.
 */

export type SaveResult = { ok: true } | { ok: false; error: string };

export async function saveStaffPayment(raw: unknown): Promise<SaveResult> {
  const viewer = await currentViewer();
  if (!viewer || !(genKindsOf(viewer).length > 0 || viewer.isSeller)) {
    return {
      ok: false,
      error: "Only the Okie team and Marketplace sellers keep payment info here.",
    };
  }

  const parsed = staffPaymentInput.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "That didn't save." };
  }
  const { handles, note } = parsed.data;

  await prisma.staffPayment.upsert({
    where: { discordUserId: viewer.discordUserId },
    create: { discordUserId: viewer.discordUserId, handles, note },
    update: { handles, note },
  });

  revalidatePath("/dashboard/services");
  revalidatePath("/dashboard/marketplace");
  return { ok: true };
}
