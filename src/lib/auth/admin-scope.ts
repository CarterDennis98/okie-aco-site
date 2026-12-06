import { siteKey, siteStyle } from "@/lib/sites";

/**
 * Who administers what.
 *
 * Two kinds of admin:
 *
 *   FULL ADMINS  ADMIN_DISCORD_IDS, an environment allowlist read on every request. Every
 *                retailer, every mailbox, every charge -- and the only people who can move a
 *                profile from one runner to another.
 *   RUNNERS      anyone holding one of the Discord roles in RUNNER_ROLES: somebody who runs
 *                a retailer's bot. Chess on Crunchyroll, Mattel, Menards and Costco,
 *                peacemaker on Premium Bandai, CrispHeinz on Topps, and whoever else is given
 *                the Target role to share that one.
 *
 * A runner's reach is TWO facts, and it takes both. The role says which retailers they MAY
 * be given; a full admin's assignment (VaultAccount.assigneeId) says which profiles they
 * actually have. So a role handed out by mistake opens nothing by itself -- the new runner
 * can be assigned profiles, and until a full admin does, their slice of the retailer is
 * empty. Taking the role away is the fast way to cut someone off; moving their profiles to
 * another runner is the other.
 *
 * A runner COVERING a retailer (see COVERS) reaches every profile on it rather than just their
 * assigned slice, for a dated stretch -- still only with the retailer's role.
 *
 * Roles are read from `discord_members.roles`, which sign-in writes and the bot keeps
 * current between sign-ins (see /api/bot/runner-roles), so a role change lands in seconds
 * rather than at somebody's next login.
 *
 * The FULL-admin tier stays an allowlist, never a role: a full admin decides who gets which
 * members' cards, and a database write or a mis-clicked role must never be enough to hand
 * that power out. A redeploy is still the friction for that.
 *
 * Pure, and kept apart from guard.ts, so the rules can be tested without a database.
 */

/** Every retailer, for a full admin. */
export const ALL_SITES = "all" as const;

export type AdminSites = typeof ALL_SITES | readonly string[];

/**
 * The Discord role that makes someone a runner on each retailer, keyed by site key.
 *
 * In code rather than the environment for the reason payees.ts gives for its handles: which
 * role reaches members' card data belongs in the history, next to the change that made it.
 * Kept in step with RUNNER_ROLE_IDS in the bot (okie-aco-mirror/src/config.js), which is
 * the list it reports holders of.
 *
 * A retailer missing here has no runners -- only full admins reach it.
 */
export const RUNNER_ROLES: Readonly<Record<string, string>> = {
  crunchyroll: "1552031494975914034",
  "premium-bandai": "1553548824817963008",
  target: "1553941817626730526",
  "pokemon-center": "1553941945045487646",
  walmart: "1553942026851196959",
  topps: "1554199946633158881",
  mattel: "1554259902925373471",
  menards: "1567931613340368937",
  // Given to chess on 2026-11-09, when Costco's bot started placing whole orders and Costco
  // profiles started carrying a card and an address for it to export.
  costco: "1569525617408483459",
};

/**
 * Who a retailer's NEW members go to, where the retailer's fees don't already say.
 *
 * A brand-new member's first profile on a retailer lands with whoever that retailer's fees
 * are owed to (payees.ts), and otherwise with the operator -- see pickDefaultAssignee. That
 * ties running a retailer's bot to being paid for it, which doesn't always hold: chess ran
 * Costco from 2026-11-09 while its fees stayed the operator's, until they became his too on
 * 2026-11-20. An entry here sends the new members to the runner and moves no money.
 *
 * Checked after the runner who already holds the member there -- a member's profiles on one
 * retailer travel together -- and only while this runner still holds the retailer's role in
 * RUNNER_ROLES. Without the role the profile goes on down the list, so taking the role away
 * stops new members reaching them at once.
 *
 * Keyed by site key, a plain Discord id, for the reason RUNNER_ROLES is in code: who is handed
 * members' cards belongs in the history, next to the change that did it.
 */
export const DEFAULT_RUNNERS: Readonly<Record<string, string>> = {
  // chess, since 2026-11-09: he runs Costco's bot. Since 2026-11-20 he is also owed its fees
  // (payees.ts), so his payee entry would send him the same members; the two agree.
  costco: "397045810996576266",
};

/** The runner this retailer's new members go to, or null where its fees decide. */
export function defaultRunnerFor(site: string | null | undefined): string | null {
  const key = siteKey(site);
  // Own keys only: "constructor" is a key siteKey can produce, and a plain object inherits one.
  return Object.hasOwn(DEFAULT_RUNNERS, key) ? DEFAULT_RUNNERS[key] : null;
}

export type Cover = {
  /** Discord ids: a member's own id, for someone signing in through a stand-in account. */
  runners: readonly string[];
  /** When it ends by itself, as an ISO instant. */
  until: string;
};

/**
 * Runners COVERING a whole retailer for a while, keyed by site key. On it they see, export
 * and confirm the changes of EVERY profile, whoever it is assigned to -- not just their slice.
 *
 * For when whoever runs a retailer is away and a drop may still land. An assignment can't
 * express it: a profile has exactly one assignee, and the point is that two runners both see
 * the whole list and split the members between their own bots by agreement. Nothing is moved,
 * so ending it touches no assignment and no bill -- fees still follow payees.ts.
 *
 * Still TWO facts, like a runner's ordinary reach: an entry here AND the retailer's role in
 * RUNNER_ROLES, held by the account actually signed in. Taking the role away still cuts
 * someone off in seconds, and an entry left behind opens nothing for someone without the
 * role. Each entry also ends by itself at `until`.
 *
 * NOT widened: moving profiles between runners, and mailboxes (the reveals, the IMAP page),
 * which stay a full admin's. On a retailer whose bot reads emailed codes, though, the
 * runner's app-password file would cover every profile there too, so think before listing
 * one of those. Pokémon Center has no logins and no codes.
 *
 * In code for the reason RUNNER_ROLES is: who can reach whose cards belongs in the history.
 */
export const COVERS: Readonly<Record<string, Cover>> = {
  // chess and CrispHeinz, while the operator is away the week of 2026-12-07, in case a drop
  // lands: both see the whole list and split the members between their own bots. Each needs
  // the Pokémon Center role on the account they sign in with -- CrispHeinz's alt, while he
  // is on it (stand-ins.ts).
  "pokemon-center": {
    runners: ["397045810996576266", "1099014657127223417"],
    // The end of Sunday 13 December, Central.
    until: "2026-12-14T06:00:00Z",
  },
};

/** A retailer's cover, or null when nobody is covering it. Not checked against the clock. */
export function coverOf(site: string | null | undefined): Cover | null {
  const key = siteKey(site);
  // Own keys only, for the reason defaultRunnerFor gives.
  return Object.hasOwn(COVERS, key) ? COVERS[key] : null;
}

/**
 * The retailers this person is covering right now: listed in `covers`, among their own
 * retailers (so holding the role), and before the entry's `until`. Empty for a full admin,
 * who reaches every profile anyway. An `until` that doesn't parse covers nothing.
 */
export function coveredSitesFor(
  discordUserId: string,
  adminSites: AdminSites,
  now: Date = new Date(),
  covers: Readonly<Record<string, Cover>> = COVERS,
): string[] {
  if (adminSites === ALL_SITES) return [];
  return Object.entries(covers)
    .filter(
      ([site, cover]) =>
        adminSites.includes(site) &&
        cover.runners.includes(discordUserId) &&
        now.getTime() < Date.parse(cover.until),
    )
    .map(([site]) => site)
    .sort();
}

/** `process.env`, or a stand-in for it in a test. Only ADMIN_DISCORD_IDS is read. */
type Env = Record<string, string | undefined>;

/** Full admins, in the order they are listed. */
export function fullAdminIds(env: Env = process.env): string[] {
  return [
    ...new Set(
      (env.ADMIN_DISCORD_IDS ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
}

/**
 * The operator: the FIRST full admin listed. Whoever a profile goes to when nothing else
 * claims it -- see pickDefaultAssignee -- and who is owed a fee no runner is.
 *
 * Null when no full admin is configured at all, which nothing can work around: there is
 * then nobody to hold an unclaimed profile.
 */
export function operatorId(env: Env = process.env): string | null {
  return fullAdminIds(env)[0] ?? null;
}

/** The role that makes someone a runner on this retailer, or null if nobody can be one. */
export function runnerRoleFor(site: string | null | undefined): string | null {
  return RUNNER_ROLES[siteKey(site)] ?? null;
}

/** The retailers these roles make someone a runner on, sorted. */
export function runnerSitesFor(roles: readonly string[]): string[] {
  const held = new Set(roles);
  return Object.entries(RUNNER_ROLES)
    .filter(([, role]) => held.has(role))
    .map(([site]) => site)
    .sort();
}

/**
 * What one member may administer: every retailer, a list of them, or none (empty).
 *
 * A full admin who also holds runner roles stays a full admin -- the narrower grant never
 * demotes the wider one.
 */
export function adminSitesFor(
  discordUserId: string,
  roles: readonly string[],
  env: Env = process.env,
): AdminSites {
  if (fullAdminIds(env).includes(discordUserId)) return ALL_SITES;
  return runnerSitesFor(roles);
}

/** Whether these sites include this retailer. Normalizes, like every other site lookup. */
export function coversSite(sites: AdminSites, site: string | null | undefined): boolean {
  if (!site) return false;
  return sites === ALL_SITES || sites.includes(siteKey(site));
}

/** Whether there is anything at all to administer -- what decides if the Admin tab shows. */
export function hasAdminArea(sites: AdminSites): boolean {
  return sites === ALL_SITES || sites.length > 0;
}

/**
 * Whether this viewer may download an export at all -- the export route's first check,
 * made before anything is read.
 *
 * A full admin may ask for anything; what they get is narrowed later, by the request
 * itself. A RUNNER gets exactly one of their own retailers, their own share of it, and:
 *
 *   PROFILES AND LOGINS  on any retailer they run.
 *   APP PASSWORDS        only where a bot reads the emailed code, and only for the mailboxes
 *                        behind their own assigned profiles there -- what their bot needs to
 *                        sign those members in. CrispHeinz's Alpine reads Topps's codes, so
 *                        the file for Topps holds the mailboxes behind the Topps profiles
 *                        assigned to CrispHeinz, and nobody else's.
 *
 * App passwords were full-admin only before that, and the reason still holds: a mailbox
 * serves every retailer its owner uses, so the file hands a runner read access to those
 * members' whole inboxes, not a Topps-shaped slice of them. That is the accepted cost of a
 * bot someone else runs having to read the code. What bounds it is the scope -- never
 * site-less (every mailbox on file), never another retailer's, never another runner's --
 * and the `vault_exports` row each download writes. The reveals and the IMAP page stay a
 * full admin's.
 */
export function mayExport(
  viewer: { discordUserId: string; adminSites: AdminSites },
  request: { site: string; format: string; runner: string | null },
): boolean {
  if (viewer.adminSites === ALL_SITES) return true;
  if (!coversSite(viewer.adminSites, request.site)) return false;
  if (request.runner !== null && request.runner !== viewer.discordUserId) return false;
  if (request.format === "imap") return siteStyle(request.site).usesEmailCodes !== false;
  return true;
}

// ---------------------------------------------------------------------------
// Whose profiles an admin page is showing
// ---------------------------------------------------------------------------

/** The `?runner=` value that means every runner's, for a full admin. */
export const EVERYONE = "all";

/**
 * Whose rows a vault read covers.
 *
 * Built once per request by `vaultScopeFor` and handed to every admin read that spans
 * profiles, logins or their changes. Undefined fields mean "no restriction", so `{}` is a
 * full admin looking at everyone's.
 */
export type VaultScope = {
  /** Retailers in reach. Undefined: every retailer. */
  sites?: readonly string[];
  /** Only rows assigned to this runner. Undefined: anyone's. */
  assigneeId?: string;
  /**
   * Retailers where `assigneeId` is lifted: every row on them, whoever holds it, because the
   * runner is covering them (COVERS). Always among `sites`, never wider.
   */
  wholeSites?: readonly string[];
  /**
   * The change queue only: also the changes no runner owns, which are mailbox edits. They
   * belong to full admins, so a full admin's own queue includes them and a runner's never
   * does.
   */
  withUnassigned?: boolean;
};

/**
 * Whose profiles a page shows, from the viewer and the `?runner=` they asked for.
 *
 *   RUNNER      their own assigned profiles, on their own retailers, always -- and every
 *               profile on a retailer they are covering (`coveringSites`, from the guard).
 *               `requested` is ignored rather than honoured -- the URL can never widen a
 *               runner's view.
 *   FULL ADMIN  their OWN by default (plus the unowned mailbox changes), which is the set
 *               they load onto their bot. `?runner=all` is everyone's; `?runner=<id>` is one
 *               other runner's, which is how the operator checks what chess is holding.
 *
 * `runner` is what the page should render as selected: EVERYONE, or a Discord id.
 */
export function vaultScopeFor(
  viewer: { discordUserId: string; adminSites: AdminSites; coveringSites?: readonly string[] },
  requested?: string | null,
): { scope: VaultScope; runner: string } {
  const self = viewer.discordUserId;
  if (viewer.adminSites !== ALL_SITES) {
    const sites = [...viewer.adminSites];
    // Covering widens WHOSE profiles, never which retailers: only ones they already hold.
    const whole = (viewer.coveringSites ?? []).filter((site) => sites.includes(site));
    return {
      scope: { sites, assigneeId: self, ...(whole.length > 0 ? { wholeSites: whole } : {}) },
      runner: self,
    };
  }
  if (requested === EVERYONE) return { scope: {}, runner: EVERYONE };
  if (requested && requested !== self && /^\d{15,25}$/.test(requested)) {
    return { scope: { assigneeId: requested }, runner: requested };
  }
  return { scope: { assigneeId: self, withUnassigned: true }, runner: self };
}
