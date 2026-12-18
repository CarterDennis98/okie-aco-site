/**
 * Team roles: who works the generation-services queue, and who sells on the Marketplace. And
 * peacemaker, who alone makes Premium Bandai accounts (BANDAI_GEN_ID, below).
 *
 *   SERVICES  sees every generation request, claims them, takes payment and hands the
 *             results back. Its own role, so the queue can be given to someone who sells
 *             nothing, and vice versa.
 *   TEAM      the Okie team: posts raffle wins and Pokémon Center invitations on the
 *             Marketplace.
 *   SELLER    Marketplace Seller: sells exactly as the team does, without being on it -- so
 *             selling can be handed to a member without the Team role and whatever else that
 *             role opens on Discord.
 *
 * None of them opens anything under /admin: holding one doesn't make anyone a runner or reach
 * a member's profiles. What they do reach is narrow and spelled out where it happens -- a
 * request's own email list for whoever claims it, and a claimed win's copy of the buyer's
 * card for its seller.
 *
 * Read from `discord_members.roles`, like runner roles: sign-in writes every role, and the
 * bot posts the holders of these along with the runner roles (/api/bot/runner-roles), so
 * giving or taking one lands in seconds. A full admin counts as Services and as a seller --
 * the operator is on the team whatever Discord says.
 *
 * In code rather than the environment for the reason RUNNER_ROLES is: who can see members'
 * cards and money belongs in the history, next to the change that granted it. Kept in step
 * with STAFF_ROLE_IDS in the bot (okie-aco-mirror/src/config.js): the site applies only the
 * roles listed here, and the bot reports only the ones listed there.
 *
 * Pure, so the rules test without a database.
 */

import type { GenKind } from "@/generated/prisma/enums";

/** Generation services staff. Given out on Discord; Carter, 2026-12-03. */
export const SERVICES_ROLE = "1578125714388033768";

/** The Okie team, who sell on the Marketplace. Carter, 2026-12-03. */
export const TEAM_ROLE = "1553946958723289159";

/** Marketplace Seller: members outside the team who sell. Carter, 2026-12-03. */
export const SELLER_ROLE = "1578244735720755373";

/** Every team role the bot reports and the site applies, besides the runner roles. */
export const STAFF_ROLES: readonly string[] = [SERVICES_ROLE, TEAM_ROLE, SELLER_ROLE];

export type StaffFlags = {
  /** Works the generation-services queue. */
  isServices: boolean;
  /** Sells on the Marketplace: the Team role or the Marketplace Seller role. */
  isSeller: boolean;
};

/** What these roles make someone. A full admin is both, whatever they hold. */
export function staffFlagsFor(roles: readonly string[], isFullAdmin: boolean): StaffFlags {
  return {
    isServices: isFullAdmin || roles.includes(SERVICES_ROLE),
    isSeller: isFullAdmin || roles.includes(TEAM_ROLE) || roles.includes(SELLER_ROLE),
  };
}

// ---------------------------------------------------------------------------------------------
// Premium Bandai accounts

/**
 * peacemaker: the one person who makes Premium Bandai accounts for members (Carter,
 * 2026-12-18, at peacemaker's request). He makes them on email accounts he provides and hands
 * back both logins for each. Nobody else claims those requests, and he works no others: he
 * isn't given the Services role, so the HME, Target and Pokémon Center requests stay closed
 * to him.
 *
 * A Discord id rather than a role because it's one named person, like a payee
 * (billing/payees.ts). Taking it out -- a deploy -- is what ends it.
 */
export const BANDAI_GEN_ID = "720050977444724868";

/** What members are told to call him. */
export const BANDAI_GEN_NAME = "peacemaker";

/**
 * The kinds of generation request this person works (the request's `kind`): the Services
 * team's HMEs, Target accounts and Pokémon Center sign-ups, peacemaker's Premium Bandai
 * accounts, or both for a full admin -- who reads every request, for support. Empty for
 * everyone else.
 */
export function genKindsOf(viewer: {
  discordUserId: string;
  isAdmin: boolean;
  isServices: boolean;
}): GenKind[] {
  const kinds: GenKind[] = [];
  if (viewer.isServices) kinds.push("SERVICES");
  if (viewer.isAdmin || viewer.discordUserId === BANDAI_GEN_ID) kinds.push("BANDAI");
  return kinds;
}

/**
 * Who may CLAIM a request of this kind. Anyone on the Services team claims its requests, a full
 * admin included, as before. A Bandai request is peacemaker's alone: a full admin can read and
 * cancel one, and step in on one he has claimed, but never takes one.
 */
export function mayClaimKind(
  viewer: { discordUserId: string; isServices: boolean },
  kind: GenKind,
): boolean {
  return kind === "BANDAI" ? viewer.discordUserId === BANDAI_GEN_ID : viewer.isServices;
}

/** The kinds this person may claim: what their "waiting to be claimed" count is of. */
export function claimableKindsOf(viewer: {
  discordUserId: string;
  isAdmin: boolean;
  isServices: boolean;
}): GenKind[] {
  return genKindsOf(viewer).filter((kind) => mayClaimKind(viewer, kind));
}
