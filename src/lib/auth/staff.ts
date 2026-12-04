/**
 * Team roles: who works the generation-services queue, and who sells on the Marketplace.
 *
 *   SERVICES  sees every generation request, claims them, takes payment and hands the
 *             results back. Its own role, so the queue can be given to someone who sells
 *             nothing, and vice versa.
 *   TEAM      posts raffle wins and Pokémon Center invitations on the Marketplace.
 *
 * Neither opens anything under /admin: a team member is not a runner and reaches no member's
 * profiles through these. What they do reach is narrow and spelled out where it happens -- a
 * request's own email list for whoever claims it, and a claimed win's copy of the buyer's
 * card for its seller.
 *
 * Read from `discord_members.roles`, like runner roles: sign-in writes every role, and the
 * bot posts the holders of these two along with the runner roles (/api/bot/runner-roles), so
 * giving or taking one lands in seconds. A full admin counts as both -- the operator is on
 * the team whatever Discord says.
 *
 * In code rather than the environment for the reason RUNNER_ROLES is: who can see members'
 * cards and money belongs in the history, next to the change that granted it. Kept in step
 * with RUNNER_ROLE_IDS in the bot (okie-aco-mirror/src/config.js).
 *
 * Pure, so the rules test without a database.
 */

/** Generation services staff. Given out on Discord; Carter, 2026-12-03. */
export const SERVICES_ROLE = "1578125714388033768";

/** Marketplace sellers. Carter, 2026-12-03. */
export const TEAM_ROLE = "1553946958723289159";

/** Every team role the bot reports and the site applies, besides the runner roles. */
export const STAFF_ROLES: readonly string[] = [SERVICES_ROLE, TEAM_ROLE];

export type StaffFlags = {
  /** Works the generation-services queue. */
  isServices: boolean;
  /** Sells on the Marketplace. */
  isTeam: boolean;
};

/** What these roles make someone. A full admin is both, whatever they hold. */
export function staffFlagsFor(roles: readonly string[], isFullAdmin: boolean): StaffFlags {
  return {
    isServices: isFullAdmin || roles.includes(SERVICES_ROLE),
    isTeam: isFullAdmin || roles.includes(TEAM_ROLE),
  };
}
