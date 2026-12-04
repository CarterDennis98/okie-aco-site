import "server-only";

import { prisma } from "@/db/client";
import {
  fallbackPaymentInfo,
  parseStoredHandles,
  type StaffPaymentInfo,
} from "@/lib/staff/payment";

/**
 * Team members' payment info, and their names.
 *
 * Nothing secret: handles are published to exactly the members who owe that person money.
 */

/** One team member's payment info: their own, else their PAS payee handles, else null. */
export async function getStaffPayment(discordUserId: string): Promise<StaffPaymentInfo | null> {
  const row = await prisma.staffPayment.findUnique({ where: { discordUserId } });
  if (row) return { handles: parseStoredHandles(row.handles), note: row.note };
  return fallbackPaymentInfo(discordUserId);
}

/** Several at once, for a list of claims or listings. Missing ids map to null. */
export async function getStaffPayments(
  ids: readonly string[],
): Promise<Map<string, StaffPaymentInfo | null>> {
  const unique = [...new Set(ids)];
  const rows = unique.length
    ? await prisma.staffPayment.findMany({ where: { discordUserId: { in: unique } } })
    : [];
  const saved = new Map(rows.map((row) => [row.discordUserId, row]));
  return new Map(
    unique.map((id) => {
      const row = saved.get(id);
      return [
        id,
        row
          ? { handles: parseStoredHandles(row.handles), note: row.note }
          : fallbackPaymentInfo(id),
      ];
    }),
  );
}

/** Display names, for "claimed by" and "listed by". An unknown id falls back to itself. */
export async function getMemberNames(ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const rows = await prisma.discordMember.findMany({
    where: { discordUserId: { in: unique } },
    select: { discordUserId: true, username: true, globalName: true },
  });
  const names = new Map(rows.map((r) => [r.discordUserId, r.globalName ?? r.username]));
  return new Map(unique.map((id) => [id, names.get(id) ?? id]));
}
