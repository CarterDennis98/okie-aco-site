import "server-only";

import { prisma } from "@/db/client";
import { loadMailboxCoverage, mailboxFor } from "@/db/queries/email-coverage";
import { TRACKED_SITES, tracksOrderEmails } from "@/lib/marketplace/order-emails";
import { openWhere, trackedMailboxes } from "@/lib/orders/tracking";
import { siteKey, siteStyle } from "@/lib/sites";

/**
 * Order tracking's state for the member's dashboard: on or off, whether any order is on its
 * way, and what's stopping one being tracked.
 *
 * Takes requireMember()'s id, like every member query (member.ts).
 */

export type OrderTrackingSummary = {
  on: boolean;
  /** Target and Pokémon Center orders with an order number, on their way. */
  following: number;
  /** Mailboxes whose password was refused on a read: not read again until a new one's saved. */
  refused: string[];
  /** Per retailer: their logins' emails with no app password, whose orders can't be tracked. */
  uncovered: { label: string; emails: string[] }[];
  /** Whether there's anything to show: Target or Pokémon Center logins, or orders. */
  relevant: boolean;
};

export async function getOrderTracking(
  discordUserId: string,
  now = new Date(),
): Promise<OrderTrackingSummary> {
  const [member, open, accounts, coverage, mailboxes] = await Promise.all([
    prisma.discordMember.findUnique({
      where: { discordUserId },
      select: { orderTrackingOffAt: true },
    }),
    prisma.checkout.findMany({
      where: { ...openWhere(now), profile: { is: { discordUserId } } },
      select: { site: true },
    }),
    prisma.vaultAccount.findMany({
      where: { discordUserId, active: true, siteKey: { in: [...TRACKED_SITES] } },
      select: { email: true, siteKey: true },
    }),
    loadMailboxCoverage(discordUserId),
    trackedMailboxes([discordUserId]),
  ]);
  const mine = mailboxes.get(discordUserId) ?? [];
  const following = open.filter((row) => tracksOrderEmails(siteKey(row.site))).length;

  const uncovered = new Map<string, Set<string>>();
  for (const account of accounts) {
    if (mailboxFor(coverage, account.email)) continue;
    const set = uncovered.get(account.siteKey) ?? new Set<string>();
    set.add(account.email.toLowerCase());
    uncovered.set(account.siteKey, set);
  }

  return {
    on: !member?.orderTrackingOffAt,
    following,
    refused: mine.filter((m) => m.ordersRefusedAt).map((m) => m.email),
    uncovered: [...uncovered].map(([key, emails]) => ({
      label: siteStyle(key).label,
      emails: [...emails],
    })),
    relevant: accounts.length > 0 || following > 0,
  };
}
