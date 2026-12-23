import { skusByProfile, type SelectionRow } from "@/lib/products/selection";
import { raffleDayLabel, raffleTimeLabel, toZonedInput } from "@/lib/raffles/time";

/**
 * Who is entered in what: the rule from a member's raffle entries to the raffles each of their
 * profiles is entered in, and where a raffle stands.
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
 * What a member's entry comes to, for the page to say once entries are due: null for none, or
 * every profile ("all") or the ones listed -- by name, active ones only, in the order given,
 * since an export enters no others.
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

/**
 * What's left of an entry once the profiles in `out` are withdrawn from it: null when nothing
 * it enters is left -- the entry goes -- and otherwise the profiles that stay, listed.
 *
 * `active` is the member's switched-on profiles, the ones an entry runs for. An entry of every
 * profile becomes a list of those; a listed entry keeps its list less `out`, switched-off
 * profiles included. Either way what's left names no profile that wasn't in it, which is all
 * saveRaffleEntry lets through once entries are due.
 */
export function withdrawFrom(
  entry: EntryChoice,
  active: string[],
  out: string[],
): EntryChoice | null {
  const gone = new Set(out);
  const entered = entry.all ? active : active.filter((id) => entry.profileIds.includes(id));
  if (entered.every((id) => gone.has(id))) return null;
  const before = entry.all ? active : entry.profileIds;
  return { all: false, profileIds: before.filter((id) => !gone.has(id)) };
}

/**
 * Where a raffle stands:
 *
 *   upcoming  listed, not started on Target yet -- members can already enter
 *   live      started, entries not yet due
 *   closed    entries are due: nothing more goes in. Withdrawing still works -- an entry,
 *             or some of its profiles (saveRaffleEntry)
 */
export type RafflePhase = "upcoming" | "live" | "closed";

export function rafflePhase(raffle: { startsAt: Date; dueAt: Date }, now: Date): RafflePhase {
  if (now >= raffle.dueAt) return "closed";
  return now >= raffle.startsAt ? "live" : "upcoming";
}

/** A raffle as the page shows it, its times already in words -- see toRaffleView. */
export type RaffleView = {
  id: string;
  sku: string;
  name: string;
  /** The product's set, shown over its name; null for none given. */
  setName: string | null;
  url: string;
  imageUrl: string | null;
  priceCents: number | null;
  /** The PAS fee per unit on a win; null for none listed. */
  pasFeeCents: number | null;
  phase: RafflePhase;
  /** "Fri, Nov 21, 9:00 AM CT". */
  startsLabel: string;
  dueLabel: string;
  /** "Fri, Nov 21". */
  startsDay: string;
  dueDay: string;
  /** "2026-11-21T09:00", Central: what the editor's inputs start from. */
  startsInput: string;
  dueInput: string;
};

/**
 * A raffle for the page. Its times are put into words on the server, once, so the page the
 * server renders and the one the browser takes over agree to the character.
 */
export function toRaffleView(
  raffle: {
    id: string;
    sku: string;
    name: string;
    setName: string | null;
    url: string;
    imageUrl: string | null;
    priceCents: number | null;
    pasFeeCents: number | null;
    startsAt: Date;
    dueAt: Date;
  },
  now: Date,
): RaffleView {
  return {
    id: raffle.id,
    sku: raffle.sku,
    name: raffle.name,
    setName: raffle.setName,
    url: raffle.url,
    imageUrl: raffle.imageUrl,
    priceCents: raffle.priceCents,
    pasFeeCents: raffle.pasFeeCents,
    phase: rafflePhase(raffle, now),
    startsLabel: raffleTimeLabel(raffle.startsAt),
    dueLabel: raffleTimeLabel(raffle.dueAt),
    startsDay: raffleDayLabel(raffle.startsAt),
    dueDay: raffleDayLabel(raffle.dueAt),
    startsInput: toZonedInput(raffle.startsAt),
    dueInput: toZonedInput(raffle.dueAt),
  };
}
