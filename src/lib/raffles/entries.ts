import { skusByProfile, type SelectionRow } from "@/lib/products/selection";

/**
 * Who is entered in what: the rule from a member's raffle entries to the raffles each of their
 * profiles is entered in.
 *
 * A "profile" here is either kind a member can enter with: a full profile, or on Target a
 * RAFFLE-ONLY one -- a login with no address or card (VaultAccount.raffleOnly), which Shikari
 * enters with an account-only task. An entry of every profile covers both kinds.
 *
 * Pure, so it can be tested without a database, and shared: the products page counts by it
 * and the Shikari export builds every raffle task from it.
 */

/**
 * One member's entry in one raffle, as the page holds it: every profile they hold there, or the
 * ones listed -- full profiles' ids and raffle-only logins' ids side by side, since the member
 * picks from one list of both. saveRaffleEntry sorts them back out.
 */
export type EntryChoice = { all: boolean; profileIds: string[] };

export type EntryRow = {
  raffleId: string;
  discordUserId: string;
  allProfiles: boolean;
  /** The full profiles it lists. */
  profileIds: string[];
  /** The raffle-only logins it lists. */
  accountIds: string[];
};

/**
 * The raffles each profile is entered in, as SKUs in `raffles` order.
 *
 * Exactly a product pick's rule (skusByProfile) -- an entry is a pick of a raffle -- so "all
 * profiles" means the same thing in both places: every profile the member holds, including
 * ones added since. A profile entered in nothing maps to an empty list.
 */
export function rafflesByProfile(
  profiles: { id: string; discordUserId: string }[],
  entries: EntryRow[],
  raffles: { id: string; sku: string }[],
): Map<string, string[]> {
  const rows: SelectionRow[] = entries.map((e) => ({
    productId: e.raffleId,
    discordUserId: e.discordUserId,
    allProfiles: e.allProfiles,
    profileIds: e.profileIds,
  }));
  return skusByProfile(profiles, rows, raffles);
}

/**
 * The raffles each RAFFLE-ONLY login is entered in, as SKUs in `raffles` order: rafflesByProfile's
 * rule over the logins an entry lists. An entry of every profile takes in every raffle-only
 * login the member holds there too, ones added since included, as it does their full profiles.
 */
export function rafflesByLogin(
  logins: { id: string; discordUserId: string }[],
  entries: EntryRow[],
  raffles: { id: string; sku: string }[],
): Map<string, string[]> {
  const rows: SelectionRow[] = entries.map((e) => ({
    productId: e.raffleId,
    discordUserId: e.discordUserId,
    allProfiles: e.allProfiles,
    profileIds: e.accountIds,
  }));
  return skusByProfile(logins, rows, raffles);
}

/**
 * What a member's entry comes to, for its row to say: null for none, or every profile ("all") or
 * the ones listed -- by name, active ones only, in the order given, since an export enters no
 * others.
 */
export function enteredWith(
  entry: EntryChoice | undefined,
  profiles: { id: string; name: string; active: boolean }[],
): { all: boolean; names: string[] } | null {
  if (!entry) return null;
  const active = profiles.filter((p) => p.active);
  return {
    all: entry.all,
    names: (entry.all ? active : active.filter((p) => entry.profileIds.includes(p.id))).map(
      (p) => p.name,
    ),
  };
}
