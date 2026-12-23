import "server-only";

import { prisma } from "@/db/client";
import { NO_OPEN_ERROR } from "@/lib/vault/profile-errors";
import {
  rafflesByLogin,
  rafflesByProfile,
  type EntryChoice,
  type EntryRow,
} from "@/lib/raffles/entries";

/**
 * Reads for raffles and members' entries in them.
 *
 * No secrets live here. Member-scoped reads take `discordUserId` as a required argument,
 * sourced only from the guard, like every other member query.
 */

export type RaffleRow = {
  id: string;
  sku: string;
  name: string;
  /** Null for none given. */
  setName: string | null;
  url: string;
  imageUrl: string | null;
  priceCents: number | null;
  /** The PAS fee per unit on a win; null for none listed. See Raffle.pasFeeCents. */
  pasFeeCents: number | null;
  startsAt: Date;
  dueAt: Date;
  createdAt: Date;
};

const RAFFLE_SELECT = {
  id: true,
  sku: true,
  name: true,
  setName: true,
  url: true,
  imageUrl: true,
  priceCents: true,
  pasFeeCents: true,
  startsAt: true,
  dueAt: true,
  createdAt: true,
} as const;

/**
 * A retailer's raffles still taking entries, soonest due first. `includeClosed` adds the ones
 * that are due, after them -- for the page's "Closed" list, and the export's groups.
 */
export async function getRaffles(
  siteKey: string,
  { includeClosed = false, now = new Date() }: { includeClosed?: boolean; now?: Date } = {},
): Promise<RaffleRow[]> {
  const rows = await prisma.raffle.findMany({
    where: { siteKey, ...(includeClosed ? {} : { dueAt: { gt: now } }) },
    orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }],
    select: RAFFLE_SELECT,
  });
  // Closed ones after every open one, most recently closed first: an admin's list leads with
  // what members can still enter.
  const open = rows.filter((r) => r.dueAt > now);
  const closed = rows.filter((r) => r.dueAt <= now).reverse();
  return [...open, ...closed];
}

/** Whether a member has a raffle to enter, or an entry in a closed one. */
export async function hasRaffles(discordUserId: string): Promise<boolean> {
  const raffle = await prisma.raffle.findFirst({
    where: { OR: [{ dueAt: { gt: new Date() } }, { entries: { some: { discordUserId } } }] },
    select: { id: true },
  });
  return raffle !== null;
}

/**
 * One member's entries on a retailer, by raffle id. A raffle they haven't entered is absent.
 * Each lists its full profiles and raffle-only logins together, as the page offers them.
 */
export async function getMemberRaffleEntries(
  discordUserId: string,
  siteKey: string,
): Promise<Record<string, EntryChoice>> {
  const rows = await prisma.raffleEntry.findMany({
    where: { discordUserId, raffle: { siteKey } },
    select: {
      raffleId: true,
      allProfiles: true,
      profiles: { select: { profileId: true } },
      accounts: { select: { accountId: true } },
    },
  });
  return Object.fromEntries(
    rows.map((row) => [
      row.raffleId,
      {
        all: row.allProfiles,
        profileIds: [
          ...row.profiles.map((p) => p.profileId),
          ...row.accounts.map((a) => a.accountId),
        ],
      },
    ]),
  );
}

/**
 * One member's RAFFLE-ONLY logins on a retailer, by email, for the raffle sign-up to offer
 * beside their full profiles -- and nowhere else: a product pick never sees them. Named by
 * their email, which is all there is to name one by.
 */
export async function getMemberRaffleLogins(
  discordUserId: string,
  siteKey: string,
): Promise<{ id: string; email: string; active: boolean }[]> {
  const rows = await prisma.vaultAccount.findMany({
    where: { discordUserId, siteKey, raffleOnly: true },
    select: { id: true, email: true, active: true },
  });
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return rows.sort((a, b) => collator.compare(a.email, b.email));
}

/** Every entry in a retailer's raffles -- or these members' only. */
export async function getRaffleEntries(
  siteKey: string,
  discordUserIds?: string[],
): Promise<EntryRow[]> {
  const rows = await prisma.raffleEntry.findMany({
    where: {
      raffle: { siteKey },
      ...(discordUserIds ? { discordUserId: { in: discordUserIds } } : {}),
    },
    select: {
      raffleId: true,
      discordUserId: true,
      allProfiles: true,
      profiles: { select: { profileId: true } },
      accounts: { select: { accountId: true } },
    },
  });
  return rows.map((row) => ({
    raffleId: row.raffleId,
    discordUserId: row.discordUserId,
    allProfiles: row.allProfiles,
    profileIds: row.profiles.map((p) => p.profileId),
    accountIds: row.accounts.map((a) => a.accountId),
  }));
}

export type RaffleCount = {
  /** Members with an active profile it enters, full or raffle-only. */
  members: number;
  /** Active full profiles it enters. */
  profiles: number;
  /** Active raffle-only logins it enters. */
  logins: number;
  /** Entries on file, whatever their profiles: what deleting it deletes. */
  entries: number;
};

/**
 * How many members, ACTIVE profiles and active raffle-only logins each raffle would enter, for
 * an admin's view of the page -- on every runner's bot. Counted by the rules the export builds
 * entry tasks with, so the two never disagree.
 */
export async function getRaffleCounts(siteKey: string): Promise<Record<string, RaffleCount>> {
  const [raffles, entries] = await Promise.all([
    getRaffles(siteKey, { includeClosed: true }),
    getRaffleEntries(siteKey),
  ]);
  const members = [...new Set(entries.map((e) => e.discordUserId))];
  const [profiles, logins] = await Promise.all([
    prisma.vaultProfile.findMany({
      // As the exports read them: active, and none flagged with an error.
      where: { siteKey, active: true, ...NO_OPEN_ERROR, discordUserId: { in: members } },
      select: { id: true, discordUserId: true },
    }),
    // A raffle-only login has no profile to flag, so switched on is all it takes.
    prisma.vaultAccount.findMany({
      where: { siteKey, active: true, raffleOnly: true, discordUserId: { in: members } },
      select: { id: true, discordUserId: true },
    }),
  ]);

  const counts: Record<string, RaffleCount> = {};
  const idBySku = new Map(raffles.map((r) => [r.sku, r.id]));
  const owners = new Map<string, Set<string>>();
  for (const raffle of raffles) {
    counts[raffle.id] = { members: 0, profiles: 0, logins: 0, entries: 0 };
  }
  for (const entry of entries) if (counts[entry.raffleId]) counts[entry.raffleId].entries += 1;
  const tally = (
    rows: { id: string; discordUserId: string }[],
    entered: Map<string, string[]>,
    field: "profiles" | "logins",
  ) => {
    for (const row of rows) {
      for (const sku of entered.get(row.id) ?? []) {
        const id = idBySku.get(sku);
        if (!id) continue;
        counts[id][field] += 1;
        owners.set(id, (owners.get(id) ?? new Set<string>()).add(row.discordUserId));
      }
    }
  };
  tally(profiles, rafflesByProfile(profiles, entries, raffles), "profiles");
  tally(logins, rafflesByLogin(logins, entries, raffles), "logins");
  for (const [id, who] of owners) counts[id].members = who.size;
  return counts;
}
