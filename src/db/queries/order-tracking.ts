import "server-only";

import { prisma } from "@/db/client";
import { loadMailboxCoverage, mailboxFor } from "@/db/queries/email-coverage";
import { TRACKED_SITES, tracksOrderEmails } from "@/lib/marketplace/order-emails";
import { openWhere, trackedMailboxes } from "@/lib/orders/tracking";
import { siteKey, siteStyle } from "@/lib/sites";

/**
 * Order tracking's state for the member's dashboard, above their checkouts: on or off, how many
 * orders it's following, when their mailboxes were last read, and what's in its way -- a
 * password refused, a server that asked us to wait, logins whose emails have no app password.
 *
 * Takes requireMember()'s id, like every member query (member.ts).
 */

export type OrderTrackingSummary = {
  on: boolean;
  /** Target and Pokémon Center orders with an order number, on their way. */
  following: number;
  /** The latest read of any of their order mailboxes. */
  lastCheckedAt: Date | null;
  /** Mailboxes whose password was refused on a read: not read again until a new one's saved. */
  refused: string[];
  /** Mailboxes whose server asked us to slow down, and until when. */
  waiting: { email: string; until: Date }[];
  /** Per retailer: their logins there whose email has no app password, so whose orders can't be followed. */
  uncovered: { label: string; count: number }[];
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

  const checked = mine.map((m) => m.ordersCheckedAt?.getTime() ?? 0).filter((t) => t > 0);
  return {
    on: !member?.orderTrackingOffAt,
    following,
    lastCheckedAt: checked.length ? new Date(Math.max(...checked)) : null,
    refused: mine.filter((m) => m.ordersRefusedAt).map((m) => m.email),
    waiting: mine
      .filter((m) => !m.ordersRefusedAt && m.ordersWaitUntil && m.ordersWaitUntil > now)
      .map((m) => ({ email: m.email, until: m.ordersWaitUntil! })),
    uncovered: [...uncovered].map(([key, emails]) => ({
      label: siteStyle(key).label,
      count: emails.size,
    })),
    relevant: accounts.length > 0 || following > 0,
  };
}
