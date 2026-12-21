import "server-only";

import { prisma } from "@/db/client";
import { readInstanceConfig, type ShikariInstanceConfig } from "@/lib/shikari/config";
import { siteStyle } from "@/lib/sites";
import { NO_OPEN_ERROR } from "@/lib/vault/profile-errors";

/**
 * Reads for the Shikari export page. The operator's only -- the page checks before calling.
 *
 * Nothing here decrypts; the export's secrets come from lib/shikari/payload.ts, once the
 * operator asks for a build, and are audited there.
 */

export const SHIKARI_SITE = "target";

export type ShikariMember = {
  discordUserId: string;
  username: string;
  displayName: string;
  /**
   * Active Target profiles assigned to the operator, without the ones flagged with an error --
   * what the build takes (lib/shikari/payload.ts).
   */
  active: number;
  /** How many of those the main bot runs, and how many spill onto a backup. */
  main: number;
  backup: number;
  /**
   * Their active raffle-only logins on the operator's bot (VaultAccount.raffleOnly), entered in
   * raffles by account-only tasks -- and how they split: the main bot's slots their profiles
   * leave, then a backup (raffleLoginsForBot).
   */
  raffleOnly: { active: number; main: number; backup: number };
};

/**
 * Every member with an active Target profile on the operator's own bot -- or an active
 * raffle-only login, which a member can hold without any profile.
 *
 * The OPERATOR'S ASSIGNMENTS ONLY, like the AYCD export's default: a Shikari instance is the
 * operator's bot, and loading another runner's profiles onto it would run those members
 * twice. Moving profiles between runners is how a member gets onto this list.
 */
export async function getShikariMembers(operatorId: string): Promise<ShikariMember[]> {
  const [profiles, logins, members] = await Promise.all([
    prisma.vaultProfile.groupBy({
      by: ["discordUserId"],
      where: {
        siteKey: SHIKARI_SITE,
        active: true,
        ...NO_OPEN_ERROR,
        account: { assigneeId: operatorId },
      },
      _count: { _all: true },
    }),
    prisma.vaultAccount.groupBy({
      by: ["discordUserId"],
      where: { siteKey: SHIKARI_SITE, raffleOnly: true, active: true, assigneeId: operatorId },
      _count: { _all: true },
    }),
    prisma.discordMember.findMany({
      select: { discordUserId: true, username: true, globalName: true },
    }),
  ]);
  const byId = new Map(members.map((m) => [m.discordUserId, m]));
  const cap = siteStyle(SHIKARI_SITE).profileSoftCap;
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const activeOf = new Map(profiles.map((row) => [row.discordUserId, row._count._all]));
  const loginsOf = new Map(logins.map((row) => [row.discordUserId, row._count._all]));

  return [...new Set([...activeOf.keys(), ...loginsOf.keys()])]
    .map((discordUserId) => {
      const member = byId.get(discordUserId);
      const active = activeOf.get(discordUserId) ?? 0;
      const main = cap === undefined ? active : Math.min(active, cap);
      const raffleOnly = loginsOf.get(discordUserId) ?? 0;
      const raffleMain =
        cap === undefined ? raffleOnly : Math.min(raffleOnly, Math.max(0, cap - active));
      return {
        discordUserId,
        username: member?.username ?? discordUserId,
        displayName: member?.globalName ?? member?.username ?? discordUserId,
        active,
        main,
        backup: active - main,
        raffleOnly: { active: raffleOnly, main: raffleMain, backup: raffleOnly - raffleMain },
      };
    })
    .sort((a, b) => collator.compare(a.username, b.username));
}

/** The saved instance setups, in order. An instance never saved isn't listed. */
export async function getShikariInstances(): Promise<ShikariInstanceConfig[]> {
  const rows = await prisma.shikariInstance.findMany({ orderBy: { position: "asc" } });
  return rows.map((row) => readInstanceConfig(row.config));
}
