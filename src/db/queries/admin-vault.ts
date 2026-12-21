import "server-only";

import { prisma } from "@/db/client";
import type { Prisma } from "@/generated/prisma/client";
import type { VaultScope } from "@/lib/auth/admin-scope";
import { loadMailboxCoverage, mailboxFor } from "@/db/queries/email-coverage";
// VaultEntity as a VALUE, not just a type: the mailbox query filters on it. The generated
// module exports a const and a matching type under each name, so this covers both uses.
import { VaultEntity, type VaultAction } from "@/generated/prisma/enums";
import { isExpired, maskedLabel } from "@/lib/vault/card";
import { providerForEmail } from "@/lib/vault/email-providers";
import { OPEN_ERROR } from "@/lib/vault/profile-errors";
import { normalizePhone } from "@/lib/vault/profile-input";
import {
  siteRequiresPhone,
  siteStoresCardCvv,
  siteStyle,
  siteTakesRaffleLogins,
  siteUsesProfiles,
} from "@/lib/sites";
import { EMAIL_BUCKET } from "@/lib/vault/pending-filter";
import {
  isProfileFilterActive,
  matchesProfileFilter,
  type ProfileFilter,
} from "@/lib/vault/profile-filter";

/**
 * Admin reads over the whole vault.
 *
 * Callers MUST have passed `requireAdmin()` first -- nothing here re-checks, because a
 * query module that quietly enforced authorization would make it tempting to skip the
 * guard on the page. Same split as the member queries: reads never decrypt, and the
 * `*_enc` columns are not selected at all. Decryption happens only behind an audit row: the
 * two exports (the export route and lib/shikari/payload.ts) and the app-password reveal.
 *
 * The exceptions are the reads the profiles page makes, which also serve a RUNNER behind
 * `requireAnyAdmin()`: those take a `VaultScope` from `vaultScopeFor` and MUST be given it
 * -- it is what narrows a runner to their own retailers and, within them, to the profiles
 * assigned to them. The per-retailer reads are only ever called with a retailer the page
 * has already checked is in scope.
 */

/**
 * A scope's slice of the change queue: its retailers, its runner, and the mailbox bucket
 * only when the scope asks for it. An app password serves every retailer its owner uses,
 * so it belongs to no one runner -- a runner never sees one, and a full admin's own queue
 * does. An empty scope is a full admin looking at everyone's, and means no restriction.
 *
 * On a retailer the runner is covering (`wholeSites`), the runner part is lifted: every
 * change there, whoever's bot it was stamped for. The retailer part still applies.
 */
function changesIn(scope: VaultScope | undefined): Prisma.VaultChangeWhereInput {
  const parts: Prisma.VaultChangeWhereInput[] = [];
  if (scope?.sites) parts.push({ siteKey: { in: [...scope.sites] } });
  if (scope?.assigneeId) {
    const own: Prisma.VaultChangeWhereInput = scope.withUnassigned
      ? { OR: [{ assigneeId: scope.assigneeId }, { assigneeId: null }] }
      : { assigneeId: scope.assigneeId };
    parts.push(
      scope.wholeSites?.length ? { OR: [own, { siteKey: { in: [...scope.wholeSites] } }] } : own,
    );
  }
  return parts.length > 0 ? { AND: parts } : {};
}

/** A scope's logins. See changesIn; the mailbox bucket has no rows here to include. */
function accountsIn(scope: VaultScope | undefined): Prisma.VaultAccountWhereInput {
  const parts: Prisma.VaultAccountWhereInput[] = [];
  if (scope?.sites) parts.push({ siteKey: { in: [...scope.sites] } });
  if (scope?.assigneeId) {
    const own: Prisma.VaultAccountWhereInput = { assigneeId: scope.assigneeId };
    parts.push(
      scope.wholeSites?.length ? { OR: [own, { siteKey: { in: [...scope.wholeSites] } }] } : own,
    );
  }
  return parts.length > 0 ? { AND: parts } : {};
}

/**
 * A scope's profiles, which are assigned through their account. See changesIn. Exported for the
 * actions that take a profile id from a page (profile-error-actions.ts), which must narrow it to
 * the same reach the page was drawn with.
 */
export function profilesIn(scope: VaultScope | undefined): Prisma.VaultProfileWhereInput {
  const parts: Prisma.VaultProfileWhereInput[] = [];
  if (scope?.sites) parts.push({ siteKey: { in: [...scope.sites] } });
  if (scope?.assigneeId) {
    const own: Prisma.VaultProfileWhereInput = { account: { assigneeId: scope.assigneeId } };
    parts.push(
      scope.wholeSites?.length ? { OR: [own, { siteKey: { in: [...scope.wholeSites] } }] } : own,
    );
  }
  return parts.length > 0 ? { AND: parts } : {};
}

/** Whether a scope reaches this row: on one of its retailers, its runner's or covered whole. */
function holdsRow(scope: VaultScope | undefined, siteKey: string, assigneeId: string): boolean {
  if (scope?.sites && !scope.sites.includes(siteKey)) return false;
  return (
    !scope?.assigneeId || assigneeId === scope.assigneeId || !!scope.wholeSites?.includes(siteKey)
  );
}

/**
 * The changes among `ids` that are still waiting and that this scope's queue holds -- what a
 * row's own Confirm may confirm. Undefined is a full admin, who may confirm anyone's.
 */
export function pendingAmong(
  scope: VaultScope | undefined,
  ids: readonly string[],
): Prisma.VaultChangeWhereInput {
  return { AND: [{ id: { in: [...ids] } }, { appliedAt: null }, changesIn(scope)] };
}

export type AdminMemberRow = {
  discordUserId: string;
  username: string;
  displayName: string;
  profileCount: number;
  activeCount: number;
  onBackup: number;
  expiredCards: number;
  missingAppPasswords: number;
  /**
   * Profiles with no USABLE phone number, on a retailer that cannot check out without one.
   *
   * Counts a bot placeholder like "0" as missing, which it is here specifically: Walmart
   * calls or texts the number, so a made-up one -- including the one the AYCD export
   * writes in place of a missing phone -- is no better than none. The same "0" on Pokémon
   * Center is correct and deliberate -- see BOT_SENTINEL_PHONE.
   *
   * Always 0 elsewhere. These are the profiles that were saved before the phone became
   * required and have been failing every order since -- the form now blocks new ones, but
   * the existing ones only get fixed if somebody can see them.
   */
  missingPhone: number;
  /**
   * Logins with no security code, on a retailer that asks for one at checkout.
   *
   * The login-only counterpart to `missingPhone`, and the same kind of problem: the row
   * looks healthy and then fails an order by hand, mid-drop, when the retailer decides to
   * ask. Counted over ACTIVE logins only -- a disabled one isn't being used, so it isn't
   * the thing to chase.
   *
   * Always 0 where the retailer stores no CVV, which is everywhere today -- Costco was the
   * one until it took full profiles. See storesCardCvv.
   */
  missingCvv: number;
  /**
   * Profiles flagged with an open error (lib/vault/profile-errors.ts): out of every export until
   * their owner changes them. Always 0 on a login-only retailer, which has no profiles to flag.
   */
  errorCount: number;
  /**
   * How many of this member's profiles match the search / active filter.
   *
   * Equal to `profileCount` when no filter is set. The counts above stay UNFILTERED on
   * purpose -- "3 match · 18/24 active" is the useful line, and recomputing "active" over
   * a search result would make the roster's own numbers change meaning as you type.
   */
  matchCount: number;
  /**
   * Who holds this member's rows in scope, most first. One entry on a runner's own roster;
   * on a full admin's everyone-view, two or more means the member is split between bots.
   */
  runners: string[];
};

/** Distinct assignees of a member's rows, the one holding most of them first. */
function runnersOf(rows: { assigneeId: string }[]): string[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.assigneeId, (counts.get(row.assigneeId) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/**
 * Every member holding at least one profile on a site, for the picker.
 *
 * Returns EVERY member in scope regardless of the filter, with `matchCount` per row.
 * Dropping non-matching members here would close whoever was already open the moment a
 * search excluded them -- the page validates `?member=` against this list, so it has to
 * stay the full roster and the display filtering happens in the picker.
 *
 * `scope` narrows the roster to one runner's profiles, and a member with none of theirs is
 * not on it. The counts on each row are over the same slice, so a runner reads "3/4 active"
 * for the four profiles they actually run -- the member's others are another bot's business.
 */
export async function getMembersForSite(
  siteKey: string,
  filter?: ProfileFilter,
  scope?: VaultScope,
): Promise<AdminMemberRow[]> {
  // A login-only retailer has no profiles to count, so the roster is built from its
  // accounts instead. Same row shape either way -- see membersWithLogins.
  if (!siteUsesProfiles(siteKey)) return membersWithLogins(siteKey, filter, scope);

  const [profiles, members, coverage] = await Promise.all([
    prisma.vaultProfile.findMany({
      // AND, never a spread: `siteKey` must narrow the scope's retailers, not replace them.
      where: { AND: [profilesIn(scope), { siteKey }] },
      select: {
        discordUserId: true,
        name: true,
        active: true,
        phone: true,
        cardExpMonth: true,
        cardExpYear: true,
        // Selected for the search, not for the roster's own display: the matcher looks at
        // the same fields here as it does in the profile table, so a member counted as
        // matching always has a row to show.
        firstName: true,
        lastName: true,
        shipCity: true,
        shipState: true,
        account: { select: { email: true, assigneeId: true } },
        // Whether it's flagged with an error: counted, and left out of the main-bot slots.
        errors: { where: { clearedAt: null }, select: { id: true }, take: 1 },
      },
    }),
    prisma.discordMember.findMany({
      select: { discordUserId: true, username: true, globalName: true },
    }),
    loadMailboxCoverage(),
  ]);

  const nameById = new Map(members.map((m) => [m.discordUserId, m]));

  const cap = siteStyle(siteKey).profileSoftCap;
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

  const byMember = new Map<string, typeof profiles>();
  for (const profile of profiles) {
    const list = byMember.get(profile.discordUserId) ?? [];
    list.push(profile);
    byMember.set(profile.discordUserId, list);
  }

  const rows: AdminMemberRow[] = [];
  for (const [discordUserId, list] of byMember) {
    list.sort((a, b) => collator.compare(a.name, b.name));

    const active = list.filter((p) => p.active);
    // What the exports take: active, and not flagged with an error. The main-bot slots are
    // filled from these, so a flagged profile gives its slot to the next one, as a switched-off
    // one does.
    const running = active.filter((p) => p.errors.length === 0);
    const member = nameById.get(discordUserId);
    const runners = runnersOf(list.map((p) => p.account));

    rows.push({
      matchCount:
        filter && isProfileFilterActive(filter)
          ? list.filter((p) => matchesProfileFilter({ ...p, email: p.account.email }, filter))
              .length
          : list.length,
      discordUserId,
      username: member?.username ?? discordUserId,
      displayName: member?.globalName ?? member?.username ?? discordUserId,
      profileCount: list.length,
      activeCount: active.length,
      runners,
      // Per RUNNER: each one's bot has its own main/backup split, so a member whose profiles
      // are shared between two runners fills each runner's main bot separately. Counted the
      // way the export splits them -- see onBackup on the profile rows.
      onBackup:
        cap === undefined
          ? 0
          : runners.reduce(
              (sum, runner) =>
                sum +
                Math.max(0, running.filter((p) => p.account.assigneeId === runner).length - cap),
              0,
            ),
      expiredCards: list.filter((p) => isExpired(p.cardExpMonth, p.cardExpYear)).length,
      errorCount: list.filter((p) => p.errors.length > 0).length,
      // Counted over ACTIVE profiles only: a disabled one isn't running, so it isn't
      // failing orders and isn't the thing to chase.
      missingPhone: siteRequiresPhone(siteKey)
        ? active.filter((p) => !normalizePhone(p.phone)).length
        : 0,
      // A profile always carries a CVV -- the form has required one since the first
      // version -- so this is only ever a login-only retailer's gap. See membersWithLogins.
      missingCvv: 0,
      // Counts addresses with nowhere to read a code from. An address that forwards into
      // a mailbox with a password is covered, so it is not missing one -- and a retailer
      // that never sends a code has nothing to miss.
      missingAppPasswords:
        siteStyle(siteKey).usesEmailCodes === false
          ? 0
          : new Set(
              list
                .map((p) => p.account.email.toLowerCase())
                .filter((e) => mailboxFor(coverage, e) === null),
            ).size,
    });
  }

  return rows.sort((a, b) => collator.compare(a.username, b.username));
}

/**
 * The roster on a login-only retailer, in the AdminMemberRow shape.
 *
 * `profileCount` and `activeCount` count LOGINS. The picker's line reads "2/3 active"
 * either way, so a parallel type carrying the same two numbers under different names
 * would only fork the component that renders them.
 *
 * The profile-shaped counts are zero because they cannot apply, not because they are
 * unknown: a login has no card to expire, no phone to be missing, and no soft cap to run
 * past -- nothing about a login belongs to one bot instance. `missingAppPasswords` is the
 * one that still means something, and it means MORE here than elsewhere: where the
 * operator signs in by hand, as on Costco while it was login-only, an address with nowhere
 * to read a code from is a login somebody has to chase mid-drop.
 */
async function membersWithLogins(
  siteKey: string,
  filter?: ProfileFilter,
  scope?: VaultScope,
): Promise<AdminMemberRow[]> {
  const [accounts, cvvless, members, coverage] = await Promise.all([
    prisma.vaultAccount.findMany({
      where: { AND: [accountsIn(scope), { siteKey }] },
      // `cardCvvEnc` and `passwordEnc` are NOT selected -- see the header. Whether a code
      // exists is answered by the NULL filter beside this, so no ciphertext is loaded to
      // settle a yes/no question.
      select: { id: true, discordUserId: true, email: true, active: true, assigneeId: true },
    }),
    // ACTIVE logins with no code on file. Grouped in the database so this is a count per
    // member rather than a set of ids to tally in memory.
    siteStoresCardCvv(siteKey)
      ? prisma.vaultAccount.groupBy({
          by: ["discordUserId"],
          where: { AND: [accountsIn(scope), { siteKey, active: true, cardCvvEnc: null }] },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    prisma.discordMember.findMany({
      select: { discordUserId: true, username: true, globalName: true },
    }),
    loadMailboxCoverage(),
  ]);

  const cvvlessByMember = new Map(cvvless.map((g) => [g.discordUserId, g._count._all]));

  const nameById = new Map(members.map((m) => [m.discordUserId, m]));
  const byMember = new Map<string, typeof accounts>();
  for (const account of accounts) {
    byMember.set(account.discordUserId, [...(byMember.get(account.discordUserId) ?? []), account]);
  }

  const usesEmailCodes = siteStyle(siteKey).usesEmailCodes !== false;
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

  const rows: AdminMemberRow[] = [];
  for (const [discordUserId, list] of byMember) {
    const member = nameById.get(discordUserId);
    rows.push({
      // The email stands in for the name: it is the only text a login has, and the same
      // matcher then searches both surfaces identically -- see getMemberLoginsForAdmin.
      matchCount:
        filter && isProfileFilterActive(filter)
          ? list.filter((a) => matchesProfileFilter({ name: a.email, ...a }, filter)).length
          : list.length,
      discordUserId,
      username: member?.username ?? discordUserId,
      displayName: member?.globalName ?? member?.username ?? discordUserId,
      profileCount: list.length,
      activeCount: list.filter((a) => a.active).length,
      runners: runnersOf(list),
      onBackup: 0,
      expiredCards: 0,
      missingPhone: 0,
      missingCvv: cvvlessByMember.get(discordUserId) ?? 0,
      errorCount: 0,
      missingAppPasswords: usesEmailCodes
        ? new Set(
            list.map((a) => a.email.toLowerCase()).filter((e) => mailboxFor(coverage, e) === null),
          ).size
        : 0,
    });
  }

  return rows.sort((a, b) => collator.compare(a.username, b.username));
}

export type AdminProfileRow = {
  id: string;
  /** The login this profile checks out with, which is what carries the assignment. */
  accountId: string;
  /** The runner whose bot runs it. */
  assigneeId: string;
  name: string;
  active: boolean;
  email: string;
  fullName: string;
  phone: string | null;
  cardLabel: string;
  cardExpiry: string;
  cardExpired: boolean;
  shipping: string;
  billing: string | null;
  /** Where this account's codes land: itself, another inbox, or nowhere. */
  mailbox: string | null;
  updatedAt: Date;
  onBackup: boolean;
  /** The retailer's paid membership (Mattel's Red Line Club), per the member. See sites.ts. */
  hasMembership: boolean;
  /**
   * The error a runner flagged it with, while its owner hasn't changed it since: it is out of
   * every export until then. `flaggedBy` is a Discord id. See lib/vault/profile-errors.ts.
   */
  error: { note: string | null; flaggedAt: Date; flaggedBy: string } | null;
};

function formatAddress(parts: (string | null)[]): string {
  return parts.filter(Boolean).join(", ");
}

/**
 * One member's full picture for a site. Still no secrets.
 *
 * `total` is the unfiltered count, so the table can say "showing 3 of 27" rather than
 * silently presenting a search result as everything the member owns.
 *
 * The bot split is computed BEFORE the filter is applied. A profile's slot on the main bot
 * depends on where it falls in the member's whole active list, so filtering first would
 * have a search for one profile report it as running on the main bot when it doesn't.
 *
 * And it is counted PER RUNNER, because that is how each runner's export splits it: a
 * member with four profiles on one runner and three on another fills two separate main
 * bots. `scope` is applied after that count for the same reason as the search is -- a
 * runner's view of their share must not renumber the slots.
 *
 * Only what the exports take holds a slot: active, and not flagged with an error. A flagged
 * profile gives its slot to the next one in line, as a switched-off one does, so the "Backup
 * bot" statuses here match the backup the export would build.
 */
export async function getMemberVaultForAdmin(
  siteKey: string,
  discordUserId: string,
  filter?: ProfileFilter,
  scope?: VaultScope,
): Promise<{
  rows: AdminProfileRow[];
  total: number;
  /** Exported profiles in the share, by the retailer's membership. See below. */
  membership: { with: number; without: number };
}> {
  const [profiles, coverage] = await Promise.all([
    prisma.vaultProfile.findMany({
      where: { siteKey, discordUserId },
      include: {
        account: { select: { email: true, assigneeId: true, hasMembership: true } },
        errors: OPEN_ERROR,
      },
    }),
    loadMailboxCoverage(discordUserId),
  ]);
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  profiles.sort((a, b) => collator.compare(a.name, b.name));

  const cap = siteStyle(siteKey).profileSoftCap;
  const slots = new Map<string, number>();

  const all = profiles.map((p) => {
    const runner = p.account.assigneeId;
    const error = p.errors[0] ?? null;
    const exported = p.active && !error;
    if (exported) slots.set(runner, (slots.get(runner) ?? 0) + 1);
    const slot = slots.get(runner) ?? 0;
    return {
      id: p.id,
      accountId: p.accountId,
      assigneeId: runner,
      name: p.name,
      active: p.active,
      email: p.account.email,
      fullName: `${p.firstName} ${p.lastName}`.trim(),
      phone: p.phone,
      cardLabel: maskedLabel(p.cardBrand, p.cardLast4),
      cardExpiry: `${p.cardExpMonth}/${p.cardExpYear.slice(-2)}`,
      cardExpired: isExpired(p.cardExpMonth, p.cardExpYear),
      shipping: formatAddress([
        p.shipLine1,
        p.shipLine2,
        `${p.shipCity}, ${p.shipState} ${p.shipPostalCode}`,
      ]),
      billing: p.sameBillingAndShipping
        ? null
        : formatAddress([
            p.billLine1,
            p.billLine2,
            `${p.billCity ?? ""}, ${p.billState ?? ""} ${p.billPostalCode ?? ""}`.trim(),
          ]),
      mailbox: mailboxFor(coverage, p.account.email),
      updatedAt: p.updatedAt,
      onBackup: cap !== undefined && exported && slot > cap,
      hasMembership: p.account.hasMembership,
      error: error
        ? { note: error.note, flaggedAt: error.flaggedAt, flaggedBy: error.flaggedBy }
        : null,
    };
  });

  // The runner's slice, then the search -- both after the slots were counted, and both
  // paired by index against the raw rows, which carry the columns the matcher reads. Doing
  // it here rather than in the `where` above is what keeps `onBackup` and `total` honest.
  const inScope = all
    .map((row, i) => ({ row, raw: profiles[i] }))
    .filter(({ row }) => holdsRow(scope, siteKey, row.assigneeId));
  const shown = filter
    ? inScope.filter(({ raw }) =>
        matchesProfileFilter({ ...raw, email: raw.account.email }, filter),
      )
    : inScope;

  // What each half of a membership split holds for this member: ACTIVE rows in the share with
  // no open error, counted before the search, because that is exactly what the export reads.
  // Lets the page disable the half that would come out empty. See membership in sites.ts.
  const membership = { with: 0, without: 0 };
  for (const { row } of inScope) {
    if (row.active && !row.error) membership[row.hasMembership ? "with" : "without"] += 1;
  }

  return { rows: shown.map(({ row }) => row), total: inScope.length, membership };
}

export type AdminLoginRow = {
  id: string;
  /** The runner who holds this login. */
  assigneeId: string;
  email: string;
  active: boolean;
  /** Where this login's codes land: itself, another inbox, or nowhere. */
  mailbox: string | null;
  /**
   * False when the row carries no password at all.
   *
   * Derived from `password_enc IS NULL` in the database -- the ciphertext is never
   * selected, matching the rule at the top of this file. Worth surfacing because the
   * export SKIPS a passwordless account rather than writing `email:` with nothing after
   * it, so without this the row would simply be missing from the file with no explanation.
   */
  hasPassword: boolean;
  /**
   * Whether a security code is on file, on a retailer that asks for one.
   *
   * Same NULL-filter derivation as `hasPassword`, and worth surfacing for the same
   * reason: a retailer that prompts for the CVV only sometimes, as Costco did, makes a
   * login missing one look perfectly healthy right up until the order it fails. Always
   * false where the retailer stores none -- check `storesCardCvv` before reading it as a gap.
   */
  hasCvv: boolean;
  updatedAt: Date;
};

/**
 * One member's logins on a login-only retailer.
 *
 * The counterpart to `getMemberVaultForAdmin`, and deliberately a separate function
 * rather than a mode of it: there is no card, no address, no name and no bot split here,
 * so every column that one computes would be a null this one has to explain.
 *
 * `total` is the unfiltered count, so the table can say "showing 2 of 7" rather than
 * presenting a search result as everything the member holds.
 */
export async function getMemberLoginsForAdmin(
  siteKey: string,
  discordUserId: string,
  filter?: ProfileFilter,
  scope?: VaultScope,
): Promise<{ rows: AdminLoginRow[]; total: number }> {
  // No bot split to protect here, so the runner's slice can go straight into the query.
  const mine: Prisma.VaultAccountWhereInput = {
    AND: [accountsIn(scope), { siteKey, discordUserId }],
  };
  const [accounts, passwordless, cvvless, coverage] = await Promise.all([
    prisma.vaultAccount.findMany({
      where: mine,
      orderBy: { email: "asc" },
      select: { id: true, email: true, active: true, updatedAt: true, assigneeId: true },
    }),
    prisma.vaultAccount.findMany({
      where: { AND: [mine, { passwordEnc: null }] },
      select: { id: true },
    }),
    prisma.vaultAccount.findMany({
      where: { AND: [mine, { cardCvvEnc: null }] },
      select: { id: true },
    }),
    loadMailboxCoverage(discordUserId),
  ]);

  const missing = new Set(passwordless.map((a) => a.id));
  const missingCvv = new Set(cvvless.map((a) => a.id));
  const rows = accounts.map((account) => ({
    id: account.id,
    assigneeId: account.assigneeId,
    email: account.email,
    active: account.active,
    mailbox: mailboxFor(coverage, account.email),
    hasPassword: !missing.has(account.id),
    hasCvv: !missingCvv.has(account.id),
    updatedAt: account.updatedAt,
  }));

  // The same matcher the roster's counts come from, with the email standing in for the
  // name. A row counted as matching there has to be a row that shows up here.
  const shown = filter
    ? rows.filter((row) => matchesProfileFilter({ name: row.email, ...row }, filter))
    : rows;

  return { rows: shown, total: rows.length };
}

export type AdminUnfinishedLoginRow = {
  id: string;
  discordUserId: string;
  /** The member's Discord display name, or their id when we have no row for them. */
  member: string;
  /** The runner who holds it -- and who will run the profile it becomes. */
  assigneeId: string;
  email: string;
  active: boolean;
  updatedAt: Date;
};

/**
 * Logins on a retailer that takes profiles, with no profile behind them yet.
 *
 * Every Costco login saved before Costco took full profiles (2026-11-09) is one: an email
 * and a password, waiting for its owner to add an address and a card on their Profiles
 * page. None of them is in any export -- the files are built from profiles -- and neither
 * the roster nor the profile table shows them, since both are built from profiles too. So
 * this is the one place a runner can see who still has to finish, and where a full admin
 * can move one to another runner before it is finished.
 *
 * Not a RAFFLE-ONLY login (Target's), which has no profile behind it either but is finished
 * as it is: those are getRaffleLoginsForAdmin's.
 *
 * Always empty on a login-only retailer, where every row is a login and its own table
 * already lists them. Within `scope`, like every read on the profiles page.
 */
export async function getUnfinishedLoginsForAdmin(
  siteKey: string,
  scope?: VaultScope,
): Promise<AdminUnfinishedLoginRow[]> {
  return profileLessLogins(siteKey, scope, false);
}

/**
 * A retailer's RAFFLE-ONLY logins (VaultAccount.raffleOnly): an email and a password a member
 * added to be entered in its raffles, and nothing else. Target's, which the Shikari export
 * enters as account-only Draw tasks.
 *
 * Like the logins still to be finished, on no roster and in no profile table, both being built
 * from profiles, so this is where a runner sees whose they are and a full admin moves one to
 * another runner. Same row shape. Empty on any retailer without raffles, and within `scope`.
 */
export async function getRaffleLoginsForAdmin(
  siteKey: string,
  scope?: VaultScope,
): Promise<AdminUnfinishedLoginRow[]> {
  if (!siteTakesRaffleLogins(siteKey)) return [];
  return profileLessLogins(siteKey, scope, true);
}

/** Logins with no profile behind them on a retailer that takes profiles, of one kind or the other. */
async function profileLessLogins(
  siteKey: string,
  scope: VaultScope | undefined,
  raffleOnly: boolean,
): Promise<AdminUnfinishedLoginRow[]> {
  if (!siteUsesProfiles(siteKey)) return [];

  const accounts = await prisma.vaultAccount.findMany({
    where: { AND: [accountsIn(scope), { siteKey, raffleOnly, profiles: { none: {} } }] },
    select: {
      id: true,
      discordUserId: true,
      assigneeId: true,
      email: true,
      active: true,
      updatedAt: true,
    },
  });
  if (accounts.length === 0) return [];

  const members = await prisma.discordMember.findMany({
    where: { discordUserId: { in: [...new Set(accounts.map((a) => a.discordUserId))] } },
    select: { discordUserId: true, username: true, globalName: true },
  });
  const nameById = new Map(
    members.map((m) => [m.discordUserId, m.globalName ?? m.username] as const),
  );

  // By member, then by address: the operator chases people, not rows.
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return accounts
    .map((account) => ({
      ...account,
      member: nameById.get(account.discordUserId) ?? account.discordUserId,
    }))
    .sort((a, b) => collator.compare(a.member, b.member) || collator.compare(a.email, b.email));
}

// ---------------------------------------------------------------------------
// One member's mailboxes
// ---------------------------------------------------------------------------

export type AdminMailboxRow = {
  id: string;
  email: string;
  verifiedAt: Date | null;
  lastError: string | null;
  /** When a check last ran, pass or fail. Null means nobody has ever tested it. */
  lastCheckedAt: Date | null;
  updatedAt: Date;
  /** Addresses that forward into this mailbox, so one password covers all of them. */
  aliases: string[];
  /** Retailer accounts whose verification codes land here, and where each is used. */
  covers: { email: string; siteKeys: string[] }[];
};

export type AdminMemberEmails = {
  mailboxes: AdminMailboxRow[];
  /**
   * Retailer accounts with nowhere to read a code from. Restricted to retailers that
   * actually email one -- Pokémon Center checks out as a guest, so an uncovered address
   * there is not a gap.
   */
  uncovered: { email: string; siteKeys: string[] }[];
};

/**
 * Every mailbox one member holds an app password for, ACROSS ALL RETAILERS.
 *
 * Deliberately not site-scoped, unlike everything else on the admin profiles page. A
 * mailbox is not a per-retailer thing -- one Gmail commonly covers a member's Target,
 * Walmart and Pokémon Center accounts at once -- and the question this answers is "what
 * are this person's app passwords", which has no site in it. Reaching it by picking a
 * member under one retailer was the only path before, and it showed a third of the answer.
 *
 * Reads no ciphertext. `app_password_enc` is not selected at all; the reveal action
 * fetches it one row at a time and audits each read.
 */
export async function getMemberEmailsForAdmin(discordUserId: string): Promise<AdminMemberEmails> {
  const [credentials, accounts, coverage] = await Promise.all([
    prisma.emailCredential.findMany({
      where: { discordUserId },
      orderBy: { email: "asc" },
      select: {
        id: true,
        email: true,
        verifiedAt: true,
        lastError: true,
        lastCheckedAt: true,
        updatedAt: true,
        aliases: { select: { email: true }, orderBy: { email: "asc" } },
      },
    }),
    prisma.vaultAccount.findMany({
      where: { discordUserId, active: true },
      select: { email: true, siteKey: true },
    }),
    loadMailboxCoverage(discordUserId),
  ]);

  // One account address can appear on several retailers, so collapse to address -> sites
  // before resolving coverage. Otherwise a member with the same email on Target and
  // Walmart shows the address twice under the same mailbox.
  //
  // RETAILERS THAT EMAIL A CODE, ONLY. This whole panel is about reading verification
  // codes, so listing a Pokémon Center account here says an app password serves it -- and
  // nothing does, because guest checkout never sends one. An address used on both Pokémon
  // Center and Walmart keeps only the Walmart chip; one used solely on Pokémon Center
  // drops out entirely rather than appearing as a gap somebody should go and fix.
  const sitesByEmail = new Map<string, Set<string>>();
  for (const account of accounts) {
    if (siteStyle(account.siteKey).usesEmailCodes === false) continue;
    const key = account.email.toLowerCase();
    const set = sitesByEmail.get(key) ?? new Set<string>();
    set.add(account.siteKey);
    sitesByEmail.set(key, set);
  }

  const coversByMailbox = new Map<string, { email: string; siteKeys: string[] }[]>();
  const uncovered: { email: string; siteKeys: string[] }[] = [];

  for (const [email, siteSet] of sitesByEmail) {
    const siteKeys = [...siteSet].sort();
    const mailbox = mailboxFor(coverage, email);

    if (mailbox === null) {
      uncovered.push({ email, siteKeys });
      continue;
    }
    const key = mailbox.toLowerCase();
    coversByMailbox.set(key, [...(coversByMailbox.get(key) ?? []), { email, siteKeys }]);
  }

  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

  return {
    mailboxes: credentials.map((credential) => ({
      id: credential.id,
      email: credential.email,
      verifiedAt: credential.verifiedAt,
      lastError: credential.lastError,
      lastCheckedAt: credential.lastCheckedAt,
      updatedAt: credential.updatedAt,
      aliases: credential.aliases.map((a) => a.email),
      covers: (coversByMailbox.get(credential.email.toLowerCase()) ?? []).sort((a, b) =>
        collator.compare(a.email, b.email),
      ),
    })),
    uncovered: uncovered.sort((a, b) => collator.compare(a.email, b.email)),
  };
}

// ---------------------------------------------------------------------------
// Every mailbox, across every member
// ---------------------------------------------------------------------------

export type AdminImapRow = {
  id: string;
  email: string;
  ownerDiscordId: string;
  /** globalName when they have one, so the roster reads like Discord does. */
  ownerName: string;
  ownerUsername: string;
  /** The provider we recognized the domain as, or null for one saved before it was known. */
  provider: string | null;
  imapHost: string | null;
  imapPort: number | null;
  verifiedAt: Date | null;
  lastError: string | null;
  /** When a check last ran, pass or fail. Null means nobody has ever tested it. */
  lastCheckedAt: Date | null;
  updatedAt: Date;
  /** When the oldest unconfirmed change to this mailbox was made. Null when nothing waits. */
  pendingSince: Date | null;
  /** Addresses that forward in here, so one password covers all of them. */
  aliases: string[];
  /** Retailer accounts whose verification codes land here, and where each is used. */
  covers: { email: string; siteKeys: string[] }[];
};

export type AdminImapView = {
  rows: AdminImapRow[];
  /** Every mailbox on file, ignoring the search. */
  total: number;
  /** How many matched the search. Can exceed `rows.length` -- see IMAP_LIMIT. */
  shown: number;
  /** Distinct members holding at least one mailbox. */
  memberCount: number;
  /** Mailboxes whose last IMAP check failed. */
  failingCount: number;
  /** Retailer accounts with nowhere to read a code from, by owner. */
  uncovered: {
    discordUserId: string;
    username: string;
    accounts: { email: string; siteKeys: string[] }[];
  }[];
  /** Total uncovered addresses, which is what the headline number should say. */
  uncoveredCount: number;
};

/**
 * One member's name, for a page reached by `?member=<id>` alone.
 *
 * Exists so a member with no mailboxes still renders as themselves -- "no app passwords on
 * file" against their name is a real and actionable state, and deriving the name from the
 * mailbox rows would 404 exactly the people worth looking at. Null means the id is not a
 * member, which is a typed URL rather than a state to render.
 */
export async function getMemberIdentity(
  discordUserId: string,
): Promise<{ username: string; displayName: string } | null> {
  const member = await prisma.discordMember.findUnique({
    where: { discordUserId },
    select: { username: true, globalName: true },
  });
  if (!member) return null;
  return { username: member.username, displayName: member.globalName ?? member.username };
}

/**
 * Cap on rendered mailbox rows. Each one carries its aliases and every account it covers,
 * so a few hundred is already a long page; the search is how you get to a specific one,
 * and `shown` reports what the cap left out.
 */
const IMAP_LIMIT = 300;

/**
 * Every app password on file, with who owns it and what it covers.
 *
 * NOT SITE-SCOPED, and that is the whole point. A mailbox belongs to a person: one Gmail
 * routinely serves the same member's Target, Walmart and Pokémon Center accounts, so
 * "what app passwords do we hold" is a question with no retailer in it. Reaching these
 * through a retailer picker showed a slice of the answer and produced one export file per
 * retailer for a credential set that does not split that way.
 *
 * Reads no ciphertext. `app_password_enc` is not selected; the reveal action fetches one
 * row at a time and audits each read.
 */
export async function getAllMailboxesForAdmin(options?: {
  search?: string;
  /** Restrict to one member, for the per-member view. */
  discordUserId?: string;
}): Promise<AdminImapView> {
  const scope = options?.discordUserId ? { discordUserId: options.discordUserId } : {};
  const terms = (options?.search ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 10);

  const [credentials, accounts, members, coverage, pendingChanges] = await Promise.all([
    prisma.emailCredential.findMany({
      where: scope,
      orderBy: { email: "asc" },
      select: {
        id: true,
        email: true,
        discordUserId: true,
        imapHost: true,
        imapPort: true,
        verifiedAt: true,
        lastError: true,
        lastCheckedAt: true,
        updatedAt: true,
        aliases: { select: { email: true }, orderBy: { email: "asc" } },
      },
    }),
    prisma.vaultAccount.findMany({
      where: { active: true, ...scope },
      select: { email: true, siteKey: true, discordUserId: true },
    }),
    prisma.discordMember.findMany({
      select: { discordUserId: true, username: true, globalName: true },
    }),
    // Coverage is deliberately UNSCOPED even for one member: an alias row is unique
    // globally, and scoping it would make an address look uncovered here and covered on
    // the export, which is the one disagreement that costs somebody a code mid-drop.
    loadMailboxCoverage(),
    prisma.vaultChange.findMany({
      where: { appliedAt: null, entity: VaultEntity.EMAIL_CREDENTIAL },
      orderBy: { at: "asc" },
      select: { entityId: true, at: true },
    }),
  ]);

  const memberById = new Map(members.map((m) => [m.discordUserId, m]));

  // Oldest unconfirmed change per mailbox: "waiting since this morning" is the useful
  // sentence, not "since ten minutes ago". Same rule as the member-facing pages.
  const pending = new Map<string, Date>();
  for (const change of pendingChanges) {
    if (!pending.has(change.entityId)) pending.set(change.entityId, change.at);
  }

  // Address -> the retailers it is used on, restricted to retailers that actually email a
  // code. A Pokémon Center account checks out as a guest, so listing it here would claim
  // an app password serves it when nothing does.
  const sitesByEmail = new Map<string, { sites: Set<string>; owner: string }>();
  for (const account of accounts) {
    if (siteStyle(account.siteKey).usesEmailCodes === false) continue;
    const key = account.email.toLowerCase();
    const entry = sitesByEmail.get(key) ?? {
      sites: new Set<string>(),
      owner: account.discordUserId,
    };
    entry.sites.add(account.siteKey);
    sitesByEmail.set(key, entry);
  }

  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const coversByMailbox = new Map<string, { email: string; siteKeys: string[] }[]>();
  const uncoveredByMember = new Map<string, { email: string; siteKeys: string[] }[]>();

  for (const [email, { sites, owner }] of sitesByEmail) {
    const siteKeys = [...sites].sort();
    const mailbox = mailboxFor(coverage, email);
    if (mailbox === null) {
      uncoveredByMember.set(owner, [...(uncoveredByMember.get(owner) ?? []), { email, siteKeys }]);
      continue;
    }
    const key = mailbox.toLowerCase();
    coversByMailbox.set(key, [...(coversByMailbox.get(key) ?? []), { email, siteKeys }]);
  }

  const all: AdminImapRow[] = credentials.map((credential) => {
    const owner = memberById.get(credential.discordUserId);
    return {
      id: credential.id,
      email: credential.email,
      ownerDiscordId: credential.discordUserId,
      // Falls back to the id: a mailbox belonging to someone who has left the server is
      // still a live credential on the bot, and a blank name would read as a broken row.
      ownerName: owner?.globalName ?? owner?.username ?? credential.discordUserId,
      ownerUsername: owner?.username ?? credential.discordUserId,
      provider: providerForEmail(credential.email)?.label ?? null,
      imapHost: credential.imapHost,
      imapPort: credential.imapPort,
      verifiedAt: credential.verifiedAt,
      lastError: credential.lastError,
      lastCheckedAt: credential.lastCheckedAt,
      updatedAt: credential.updatedAt,
      pendingSince: pending.get(credential.id) ?? null,
      aliases: credential.aliases.map((a) => a.email),
      covers: (coversByMailbox.get(credential.email.toLowerCase()) ?? []).sort((a, b) =>
        collator.compare(a.email, b.email),
      ),
    };
  });

  // Every term has to match something, same rule as the profile search: "carter gmail"
  // means that person's Gmail, not everyone's.
  const matches = (row: AdminImapRow) => {
    if (terms.length === 0) return true;
    const haystack = [
      row.email,
      row.ownerName,
      row.ownerUsername,
      row.provider ?? "",
      ...row.aliases,
      ...row.covers.map((c) => c.email),
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  };

  const matched = all.filter(matches);

  return {
    rows: matched.slice(0, IMAP_LIMIT),
    total: all.length,
    shown: matched.length,
    memberCount: new Set(all.map((r) => r.ownerDiscordId)).size,
    failingCount: all.filter((r) => r.lastError !== null).length,
    uncovered: [...uncoveredByMember.entries()]
      .map(([discordUserId, list]) => ({
        discordUserId,
        username: memberById.get(discordUserId)?.username ?? discordUserId,
        accounts: list.sort((a, b) => collator.compare(a.email, b.email)),
      }))
      .sort((a, b) => collator.compare(a.username, b.username)),
    uncoveredCount: [...uncoveredByMember.values()].reduce((sum, list) => sum + list.length, 0),
  };
}

// ---------------------------------------------------------------------------
// Changes waiting to reach the bot
// ---------------------------------------------------------------------------

export type PendingChangeRow = {
  id: string;
  at: Date;
  ownerDiscordId: string;
  username: string;
  /** Who made it: the member for an edit, a full admin for a move between runners. */
  actorDiscordId: string;
  actorName: string;
  /** Whose bot it has to reach. Null for a mailbox change, which is a full admin's. */
  assigneeId: string | null;
  siteKey: string | null;
  siteLabel: string;
  label: string | null;
  action: VaultAction;
  entity: VaultEntity;
  fields: string[];
};

/**
 * How many edits are waiting, per retailer, so the operator can clear one bot at a time.
 *
 * `siteKey` is null on mailbox changes -- an app password belongs to a person, not a
 * retailer -- and those are grouped under their own bucket rather than dropped.
 */
export type PendingChangeGroup = { siteKey: string | null; siteLabel: string; count: number };

/**
 * The pending changes in ONE bucket of a scope's queue, made no later than `seenAt` -- what
 * a tab's "Confirm all" may confirm.
 *
 * Built from the same `changesIn` the queue is, so the button can never reach a change its
 * tab didn't list; and cut off at the moment the page was drawn, so a change that arrived
 * while the operator was reading is not confirmed unseen.
 */
export function pendingInBucket(
  scope: VaultScope | undefined,
  bucket: string,
  seenAt: Date,
): Prisma.VaultChangeWhereInput {
  return {
    AND: [
      { appliedAt: null },
      changesIn(scope),
      bucket === EMAIL_BUCKET ? { siteKey: null } : { siteKey: bucket },
      { at: { lte: seenAt } },
    ],
  };
}

/**
 * Just the number, for the nav badge. Cheap enough to call on every admin page.
 *
 * Counted over the viewer's OWN queue -- their `vaultScopeFor` with no `?runner=` -- so the
 * badge means "things waiting on your bot", not everyone's backlog.
 */
export async function getPendingChangeCount(scope?: VaultScope): Promise<number> {
  return prisma.vaultChange.count({ where: { AND: [{ appliedAt: null }, changesIn(scope)] } });
}

/**
 * The edits a member has made that nobody has confirmed yet.
 *
 * Capped: a bulk import writes one row per profile, so a single upload can put 90 rows in
 * here, and the operator works through them a retailer at a time rather than reading every
 * line. The retailer filter is what makes that practical, and `total` still reports how many
 * there really are.
 */
const PENDING_LIMIT = 200;

export async function getPendingChanges(
  filter?: string,
  scope?: VaultScope,
): Promise<{
  rows: PendingChangeRow[];
  /** ALWAYS every bucket, with unfiltered counts -- these are the filter tabs. */
  groups: PendingChangeGroup[];
  /** Every pending change, regardless of the filter. Drives the heading and the badge. */
  total: number;
  /** The bucket actually in effect, after an unknown value falls back to everything. */
  active: string | null;
  /** How many are in the active bucket, so the list can say what it is showing. */
  shown: number;
}> {
  // Groups first, because they decide whether the requested filter is real. An unrecognized
  // one falls back to everything rather than rendering an empty queue with no tab lit --
  // same rule the charges page applies to its own filter.
  const [grouped, total] = await Promise.all([
    prisma.vaultChange.groupBy({
      by: ["siteKey"],
      where: { AND: [{ appliedAt: null }, changesIn(scope)] },
      _count: { _all: true },
    }),
    getPendingChangeCount(scope),
  ]);

  const buckets = new Set(grouped.map((g) => g.siteKey ?? EMAIL_BUCKET));
  const active = filter && buckets.has(filter) ? filter : null;

  const changes = await prisma.vaultChange.findMany({
    // AND rather than spreading both into one object: the scope and the tab each set
    // `siteKey`, and a spread would let the second silently replace the first.
    where: {
      AND: [
        { appliedAt: null },
        changesIn(scope),
        // Null is a real value here, not "no filter", so the email bucket needs its own token.
        active === EMAIL_BUCKET ? { siteKey: null } : active ? { siteKey: active } : {},
      ],
    },
    orderBy: { at: "desc" },
    take: PENDING_LIMIT,
    select: {
      id: true,
      at: true,
      ownerDiscordId: true,
      actorDiscordId: true,
      assigneeId: true,
      siteKey: true,
      label: true,
      action: true,
      entity: true,
      fields: true,
    },
  });

  const shown = active
    ? (grouped.find((g) => (g.siteKey ?? EMAIL_BUCKET) === active)?._count._all ?? 0)
    : total;

  // One lookup for the names rather than a join per row: `vault_changes.owner_discord_id`
  // is a plain column, not a relation, precisely so a change survives a member leaving.
  const people = [...new Set(changes.flatMap((c) => [c.ownerDiscordId, c.actorDiscordId]))];
  const members = await prisma.discordMember.findMany({
    where: { discordUserId: { in: people } },
    select: { discordUserId: true, username: true, globalName: true },
  });
  const nameById = new Map(members.map((m) => [m.discordUserId, m.globalName ?? m.username]));

  return {
    rows: changes.map((change) => ({
      ...change,
      // Falls back to the id: a change by someone who has since left the server still has
      // to be markable, and showing a blank name would read as a broken row.
      username: nameById.get(change.ownerDiscordId) ?? change.ownerDiscordId,
      actorName: nameById.get(change.actorDiscordId) ?? change.actorDiscordId,
      siteLabel: change.siteKey ? siteStyle(change.siteKey).label : "Email",
    })),
    groups: grouped
      .map((g) => ({
        siteKey: g.siteKey,
        siteLabel: g.siteKey ? siteStyle(g.siteKey).label : "Email",
        count: g._count._all,
      }))
      .sort((a, b) => b.count - a.count),
    total,
    active,
    shown,
  };
}

/**
 * Sites that actually hold something, so the picker only offers real choices.
 *
 * Counts PROFILES, plus every LOGIN with no profile behind it: on a login-only retailer
 * that is all of its rows, and on any other it is a login waiting to be finished, or a
 * raffle-only one (Target's), which the page lists under the export row too. Reading
 * profiles alone would leave a retailer holding only logins out of the picker entirely --
 * Costco, the day it took full profiles, when every row it had was a login -- and a
 * retailer with no picker entry has no export button and no list of who still has to
 * finish, which are the operator's two reasons to open it.
 *
 * Counted within `scope`, so each tab says how many of THIS runner's rows are there.
 */
export async function getVaultSites(
  scope?: VaultScope,
): Promise<{ siteKey: string; count: number }[]> {
  const [profiles, logins] = await Promise.all([
    prisma.vaultProfile.groupBy({
      by: ["siteKey"],
      where: profilesIn(scope),
      _count: { _all: true },
    }),
    prisma.vaultAccount.groupBy({
      by: ["siteKey"],
      where: { AND: [accountsIn(scope), { profiles: { none: {} } }] },
      _count: { _all: true },
    }),
  ]);

  // Summed per retailer rather than concatenated: a retailer can hold both -- profiles,
  // and logins still to be finished -- and two entries with one siteKey means two
  // identical tabs in the picker and a duplicate React key behind them.
  const total = new Map<string, number>();
  for (const group of [...profiles, ...logins]) {
    total.set(group.siteKey, (total.get(group.siteKey) ?? 0) + group._count._all);
  }

  return [...total.entries()]
    .map(([siteKey, count]) => ({ siteKey, count }))
    .sort((a, b) => b.count - a.count);
}
