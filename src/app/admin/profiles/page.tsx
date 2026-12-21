import Link from "next/link";
import { Fragment } from "react";
import { AdminNav } from "@/components/admin-nav";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { Status } from "@/components/ui/status";
import {
  BUTTON_OUTLINE,
  BUTTON_OUTLINE_SM,
  BUTTON_QUIET,
  FIELD,
  FILTER,
  FILTER_GROUP,
  FILTER_OFF,
  FILTER_ON,
  LABEL,
  PAGE_WIDTH,
  PANEL,
  TABLE_HEAD,
} from "@/components/ui/styles";
import {
  getMemberLoginsForAdmin,
  getMemberVaultForAdmin,
  getMembersForSite,
  getPendingChanges,
  getRaffleLoginsForAdmin,
  getUnfinishedLoginsForAdmin,
  getVaultSites,
  type AdminUnfinishedLoginRow,
} from "@/db/queries/admin-vault";
import { getSignups } from "@/db/queries/products";
import { getAssigneesInUse, getRunnerNames, getRunnersForSite } from "@/db/queries/runners";
import { AccountsExport } from "@/components/vault/accounts-export";
import { AppPasswordsExport } from "@/components/vault/app-passwords-export";
import { ProfilesExport } from "@/components/vault/profiles-export";
import { AdminMemberPicker } from "@/components/vault/admin-member-picker";
import { AdminPendingChanges } from "@/components/vault/admin-pending-changes";
import {
  ProfileErrorFlag,
  ProfileErrorNote,
  ProfileErrorRow,
  ProfileErrorsEditor,
  type SavedError,
} from "@/components/vault/profile-error-editor";
import { MoveAll, RunnerSelect, type RunnerOption } from "@/components/vault/runner-select";
import { getPendingConfirmationCount } from "@/db/queries/admin-charges";
import { EVERYONE, coverOf, operatorId, vaultScopeFor } from "@/lib/auth/admin-scope";
import { chargeScopeOf, requireAnyAdmin } from "@/lib/auth/guard";
import { count, plural, relativeTime } from "@/lib/format";
import { skuListFor } from "@/lib/products/sku-lists";
import {
  siteMembership,
  siteStoresCardCvv,
  siteStoresPassword,
  siteStyle,
  siteUsesAccounts,
  siteUsesProfiles,
} from "@/lib/sites";
import {
  PROFILE_STATUSES,
  isProfileFilterActive,
  parseProfileFilter,
} from "@/lib/vault/profile-filter";
import { siteMailboxFormats, siteProfileFormats } from "@/lib/vault/profile-format";
import { revealAppPasswordForAdmin } from "@/lib/vault/admin-actions";
import { RevealAppPassword } from "@/components/vault/reveal-app-password";

/**
 * Site -> member -> everything about their profiles.
 *
 * `requireAnyAdmin()` is called here, in the page, not in a layout: a layout doesn't
 * re-render on client navigation and doesn't wrap Server Actions. It 404s rather than
 * 403s, so a non-admin can't tell this route exists.
 *
 * ONE RUNNER'S PROFILES AT A TIME. Every read below takes the scope from `vaultScopeFor`:
 * a runner sees the profiles assigned to them on their own retailers and nothing else, and
 * the export route checks the same scope on its own. A full admin opens on their OWN
 * assignments -- the set their bot runs, and the set the export buttons hand over -- and can
 * switch to everyone's, or one other runner's, with the runner tabs. Only a full admin can
 * move profiles between runners; see assign-actions.ts. Mailbox controls stay
 * full-admin-only -- see requireAnyAdmin -- except that a runner whose bot reads emailed
 * codes can EXPORT the app passwords behind their own profiles. See mayExport.
 *
 * Card brand, last four, and expiry only -- never a card number or CVV. The one secret
 * readable here is an app password, behind an explicit reveal that writes a
 * `vault_reveals` row; everything else leaves only through an audited export.
 *
 * APP PASSWORDS AS A WHOLE live on /admin/imap, not here. A mailbox belongs to a person
 * and routinely serves their accounts on three retailers at once, so managing them behind
 * a retailer picker showed a third of the answer and produced one CSV per retailer for a
 * set of credentials that has no retailer in it. The per-profile reveal below stays --
 * that one is a fact about the profile you are looking at.
 */
export const dynamic = "force-dynamic";

export const metadata = { robots: { index: false, follow: false } };

const cell = "px-3 py-2 text-left align-top";

/**
 * The last day a cover runs, in Central: "Sun, Dec 13". A cover ends at a midnight, so the
 * day is read a moment before it -- the midnight itself would name the day after.
 */
function coverEnds(until: string): string {
  return new Date(Date.parse(until) - 1).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "America/Chicago",
  });
}

export default async function AdminProfilesPage({
  searchParams,
}: {
  searchParams: Promise<{
    site?: string;
    member?: string;
    changes?: string;
    q?: string;
    status?: string;
    runner?: string;
    signup?: string;
  }>;
}) {
  const viewer = await requireAnyAdmin();
  const params = await searchParams;
  const { site, member, changes: changeFilter } = params;

  // One filter object, handed to both reads below, so the roster's match counts and the
  // table's rows are decided by the same predicate. See lib/vault/profile-filter.ts.
  const filter = parseProfileFilter(params);
  const filtering = isProfileFilterActive(filter);
  const search = params.q?.trim() || undefined;

  // Whose profiles, handed to every read below so nothing outside it is fetched at all. A
  // runner's is fixed; a full admin's `?runner=` picks one, and defaults to their own.
  const { scope, runner } = vaultScopeFor(viewer, params.runner);
  const ownView = runner === viewer.discordUserId;
  // Rides along on every link and form that stays on this page, and on the export URLs --
  // which default to the viewer's own share, so leaving it off in the own view is correct.
  const runnerParam = ownView ? undefined : runner;

  const [sitesHeld, pending, changes, inUse] = await Promise.all([
    getVaultSites(scope),
    getPendingConfirmationCount(chargeScopeOf(viewer)),
    getPendingChanges(changeFilter, scope),
    viewer.isAdmin ? getAssigneesInUse() : Promise.resolve([]),
  ]);
  // A runner always sees their own retailers, even before anything is assigned to them
  // there: a page that opened on "nothing here" would read as having no access.
  const sites = viewer.isAdmin
    ? sitesHeld
    : (scope.sites ?? []).map(
        (key) => sitesHeld.find((s) => s.siteKey === key) ?? { siteKey: key, count: 0 },
      );

  // The runner tabs: yours, everyone's, then each other person holding anything, most
  // first. Only when there is a choice -- a full admin who holds everything would otherwise
  // get two tabs showing the same list. A runner never gets them.
  const others = inUse.map((r) => r.discordUserId).filter((id) => id !== viewer.discordUserId);
  if (!ownView && runner !== EVERYONE && !others.includes(runner)) others.push(runner);
  const runnerTabs =
    viewer.isAdmin && others.length > 0 ? [viewer.discordUserId, EVERYONE, ...others] : [];

  if (sites.length === 0) {
    const names = await getRunnerNames(runnerTabs.filter((id) => id !== EVERYONE));
    return (
      <>
        <SiteHeader signedIn />
        <main className={`mx-auto ${PAGE_WIDTH} px-5 py-14`}>
          <h1 className="text-2xl font-bold tracking-tight text-white">Profiles</h1>
          <RunnerTabs
            tabs={runnerTabs}
            active={runner}
            viewerId={viewer.discordUserId}
            names={names}
          />
          <p className="mt-4 text-[var(--color-muted)]">
            {runner === EVERYONE
              ? "No profiles have been imported yet."
              : ownView
                ? "Nothing is assigned to you yet."
                : `Nothing is assigned to ${names[runner] ?? runner}.`}
          </p>
        </main>
        <SiteFooter />
      </>
    );
  }

  const siteKey = site && sites.some((s) => s.siteKey === site) ? site : sites[0].siteKey;
  const style = siteStyle(siteKey);
  // A runner COVERING this retailer sees, exports and confirms every profile on it, not just
  // their own -- see COVERS. Said in the intro, with whoever else is covering it, because the
  // export below then hands over the whole list and two bots must not both run it.
  const covering = scope.wholeSites?.includes(siteKey) ?? false;
  const cover = covering ? coverOf(siteKey) : null;
  const coveringWith = (cover?.runners ?? []).filter((id) => id !== viewer.discordUserId);
  // Guest checkout means no login and no emailed code. Every "account" and "app password"
  // control on this page is gated on these -- see the export row below.
  const usesAccounts = siteUsesAccounts(siteKey);
  // Mattel has logins but we keep only their emails, so there is no user:pass file to offer
  // -- the profile export carries the addresses. See storesPassword.
  const storesPassword = siteStoresPassword(siteKey);
  // Mattel's Red Line Club: the profile export splits on it. See membership in sites.ts.
  const membership = siteMembership(siteKey);
  // App passwords are a FULL admin's: a mailbox serves every retailer its owner uses, so the
  // reveals and the IMAP links stay off for a runner even where the retailer reads codes.
  const usesEmailCodes = style.usesEmailCodes !== false && viewer.isAdmin;
  // What a RUNNER gets instead, where their bot has to read the code: one audited file of
  // the app passwords behind their own profiles here, and nothing to reveal on the page.
  // See mayExport.
  const runnerAppPasswords = style.usesEmailCodes !== false && !viewer.isAdmin;
  // A login-only retailer: an email and a password, and no card or address at all, because
  // the order is placed by hand from the member's own account -- Costco, until it took full
  // profiles on 2026-11-09. Every column and every export below that assumes a checkout
  // profile is gated on this. See usesProfiles in sites.ts.
  const usesProfiles = siteUsesProfiles(siteKey);
  const noun = usesProfiles ? "profile" : "login";
  // Whether the profile links carry a format picker: Costco's bot is Hidden AIO and Topps's is
  // Makebot, each of which loads its own CSV as well as AYCD's file. Everywhere else they stay
  // plain AYCD links. Tests in sites.test.ts keep this off retailers with a bot split or a
  // membership split, whose pairs of links have no picker. See ProfilesExport.
  const pickFormat = siteProfileFormats(siteKey).length > 1;
  // The same for the app passwords: Makebot takes its mailboxes as lines of its own, which a
  // full admin can download here too, where every other retailer's are on the IMAP page alone.
  const pickMailboxFormat = siteMailboxFormats(siteKey).length > 1;
  // Where members sign up for what's being run and these files are how the bot gets loaded:
  // Topps. The export row then starts from who signed up. See filesBySignup in sku-lists.ts.
  const skuList = skuListFor(siteKey);
  // Where a login-only retailer prompts for the security code on a saved card, a login
  // without one is a gap worth showing. See storesCardCvv.
  const storesCardCvv = siteStoresCardCvv(siteKey);
  // The FULL roster in scope, filter or no filter: `?member=` is validated against it, so a
  // search that happens to exclude whoever is open must not close them out from under you.
  const [members, runners, unfinished, raffleLogins, signups] = await Promise.all([
    getMembersForSite(siteKey, filter, scope),
    // Who a full admin can move this retailer's profiles to. Nobody else can move anything.
    viewer.isAdmin ? getRunnersForSite(siteKey) : Promise.resolve([]),
    // Logins here with no profile behind them yet -- in no export, and on no roster.
    getUnfinishedLoginsForAdmin(siteKey, scope),
    // Raffle-only logins (Target's): no profile either, on no roster, entered in raffles only.
    getRaffleLoginsForAdmin(siteKey, scope),
    skuList?.filesBySignup ? getSignups(siteKey, scope) : Promise.resolve(null),
  ]);
  // Whose sign-ups the export row is narrowed to, or null where nothing is posted to go by:
  // "any" for anything posted, one posted SKU's id, or "all" for every profile regardless.
  // Anything posted is the default, because the members' page tells them that while SKUs are
  // up, only what they switched on is run.
  const signup = !signups?.products.length
    ? null
    : params.signup === "all" || signups.products.some((p) => p.id === params.signup)
      ? params.signup!
      : "any";
  // What those files would hold, and whether that's nothing: an empty file would load cleanly
  // and run nobody, so the row says so instead of offering one.
  const inFiles = !signups
    ? null
    : signup === "any"
      ? signups.any
      : signup && signup !== "all"
        ? signups.counts[signup]
        : signups.all;
  const nobodySignedUp = Boolean(signup) && signup !== "all" && inFiles?.profiles === 0;
  const selected = member && members.some((m) => m.discordUserId === member) ? member : null;
  const profiles =
    selected && usesProfiles
      ? await getMemberVaultForAdmin(siteKey, selected, filter, scope)
      : { rows: [], total: 0, membership: { with: 0, without: 0 } };
  const logins =
    selected && !usesProfiles
      ? await getMemberLoginsForAdmin(siteKey, selected, filter, scope)
      : { rows: [], total: 0 };
  // Whichever kind of row this retailer has, for the counts the page states in prose.
  const held = usesProfiles ? profiles : logins;
  const selectedMember = members.find((m) => m.discordUserId === selected);
  // A member id that isn't on this roster -- a typo, or someone whose profiles here all sit
  // with another runner, which is what a move leaves behind. Said plainly rather than a 404,
  // and the same words either way, so it confirms nothing about whose profiles are whose.
  const memberOutOfView = Boolean(member) && !selected;

  // Everyone this page names as a runner, looked up once.
  const names = await getRunnerNames([
    ...runnerTabs.filter((id) => id !== EVERYONE),
    ...runners.map((r) => r.discordUserId),
    ...members.flatMap((m) => m.runners),
    ...held.rows.map((row) => row.assigneeId),
    ...unfinished.map((row) => row.assigneeId),
    ...raffleLogins.map((row) => row.assigneeId),
    ...changes.rows.flatMap((row) => (row.assigneeId ? [row.assigneeId] : [])),
    ...coveringWith,
    // Whoever flagged an open profile error, named under its note.
    ...profiles.rows.flatMap((row) => (row.error ? [row.error.flaggedBy] : [])),
  ]);
  // Each profile's open error as the table's editor starts from. See ProfileErrorsEditor.
  const savedErrors: Record<string, SavedError | null> = Object.fromEntries(
    profiles.rows.map((p) => [
      p.id,
      p.error
        ? {
            note: p.error.note,
            by: names[p.error.flaggedBy] ?? "a runner",
            when: relativeTime(p.error.flaggedAt),
          }
        : null,
    ]),
  );
  const runnerOptions = runners.map((r) => ({ id: r.discordUserId, name: r.name }));
  const whose =
    runner === EVERYONE || covering ? "every runner's" : ownView ? "your" : `${names[runner]}'s`;

  const exportBase =
    `/api/admin/vault/export?site=${encodeURIComponent(siteKey)}` +
    (runnerParam ? `&runner=${encodeURIComponent(runnerParam)}` : "");

  // The export row's own files, narrowed to who signed up. Only the row's: a member opened or
  // ticked below is asked for by name, and their file holds everything of theirs.
  const rowBase = exportBase + (signup && signup !== "all" ? `&signup=${signup}` : "");

  // Every control on this page carries the others: switching retailer must not silently
  // clear a search, and filtering the pending queue must not reset the table below it. The
  // search survives a switch of runner too, which is why it is kept apart from `runner`.
  const searchKept: Record<string, string> = {};
  if (search) searchKept.q = search;
  if (filter.status !== "all") searchKept.status = filter.status;
  // Not a search, but kept like one. The default needs no param.
  if (signup && signup !== "any") searchKept.signup = signup;
  const carried: Record<string, string> = runnerParam
    ? { ...searchKept, runner: runnerParam }
    : searchKept;

  const hrefFor = (over: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    const merged: Record<string, string | undefined> = {
      site: siteKey,
      member: selected ?? undefined,
      changes: changeFilter,
      ...carried,
      ...over,
    };
    for (const [key, value] of Object.entries(merged)) if (value) next.set(key, value);
    return `/admin/profiles?${next.toString()}`;
  };

  // How many of the retailer's profiles the filter kept, and across how many members.
  const matchedMembers = members.filter((m) => m.matchCount > 0);
  const matchedProfiles = matchedMembers.reduce((sum, m) => sum + m.matchCount, 0);
  const allProfiles = members.reduce((sum, m) => sum + m.profileCount, 0);

  return (
    <>
      <SiteHeader signedIn />

      <main className={`mx-auto ${PAGE_WIDTH} px-5 py-10 sm:py-14`}>
        <AdminNav
          current="profiles"
          showImap={viewer.isAdmin}
          showExport={viewer.discordUserId === operatorId()}
          pendingCharges={pending}
        />

        <h1 className="mt-5 text-2xl font-bold tracking-tight text-white">Profiles</h1>
        {/* Capped, so it doesn't run the full width of the wide page as lines too long to
            read. */}
        <p className="mt-2 max-w-4xl text-sm text-[var(--color-muted)]">
          Signed in as {viewer.displayName}.{" "}
          {/* Says whose these are, because the export buttons below hand over exactly this
              set -- and loading someone else's onto your bot runs a member twice. */}
          {runner === EVERYONE
            ? "Showing every runner's profiles, and every export here includes all of them. "
            : cover
              ? `You're covering ${style.label} through ${coverEnds(cover.until)}${
                  coveringWith.length > 0
                    ? `, with ${coveringWith.map((id) => names[id] ?? id).join(" and ")}`
                    : ""
                }: this shows every ${style.label} profile, whoever it's assigned to, and the exports include all of them. Agree who loads which members before a drop — a profile on two bots checks out twice. `
              : ownView
                ? "Showing the profiles assigned to you — the ones your bot runs. "
                : `Showing the profiles assigned to ${names[runner]}. `}
          Card numbers and security codes are never shown here — they leave only through an export.
          {usesEmailCodes &&
            " Revealing an app password is logged too, against your name and the member’s."}
        </p>

        {/* --- whose profiles --- */}
        <RunnerTabs
          tabs={runnerTabs}
          active={runner}
          viewerId={viewer.discordUserId}
          names={names}
          site={siteKey}
          extraParams={searchKept}
        />

        {/* --- changes pending confirmation --- */}
        {/* Above the export tools on purpose: the sequence is export, load, then confirm, so
            the queue should be the thing you see on the way back. */}
        <AdminPendingChanges
          rows={changes.rows}
          groups={changes.groups}
          total={changes.total}
          active={changes.active}
          shown={changes.shown}
          siteKey={siteKey}
          memberId={selected}
          extraParams={carried}
          viewerId={viewer.discordUserId}
          runnerNames={names}
          // The queue as drawn now: "Confirm all" covers nothing that arrives after this.
          seenAt={new Date().toISOString()}
          runner={runnerParam ?? null}
        />

        {/* --- site picker --- */}
        {/* The style guide's retailer filter, as on the member's Profiles page: the selected
            one in a neutral fill with a short red underline, and the count a muted tally. */}
        <div className={`${FILTER_GROUP} mt-8`}>
          {sites.map((s) => {
            const active = s.siteKey === siteKey;
            const label = siteStyle(s.siteKey).label;
            return (
              <Link
                key={s.siteKey}
                // Drops the member -- an id valid on one retailer need not hold profiles on
                // the next -- and the SKU, for the same reason. The search and the runner
                // survive.
                href={hrefFor({ site: s.siteKey, member: undefined, signup: undefined })}
                scroll={false}
                aria-current={active ? "page" : undefined}
                className={`${FILTER} ${active ? FILTER_ON : FILTER_OFF}`}
              >
                {label}{" "}
                <span className="text-xs font-normal text-[var(--color-muted)] tabular-nums">
                  {s.count}
                </span>
              </Link>
            );
          })}
        </div>

        {/* --- site-wide export --- */}
        <div className={`${PANEL} mt-4 flex flex-wrap items-center gap-2 p-4`}>
          {/* Who the files below are for, where members sign up for what's being run. Each
              count is the profiles that file would hold. */}
          {signups && skuList && (
            <div className="mb-2 flex w-full flex-wrap items-center gap-x-1 gap-y-2 border-b border-[var(--color-edge)] pb-3">
              {signups.products.length === 0 ? (
                <span className="text-sm text-[var(--color-fg)]">
                  No SKUs are posted for {style.label}, so these files hold every active profile.
                </span>
              ) : (
                <>
                  <span className="mr-2 text-sm text-[var(--color-fg)]">Signed up for:</span>
                  {[
                    { key: "any", name: "Anything posted", of: signups.any },
                    ...signups.products.map((p) => ({
                      key: p.id,
                      name: p.name,
                      of: signups.counts[p.id],
                    })),
                    { key: "all", name: "All profiles", of: signups.all },
                  ].map(({ key, name, of }) => (
                    <Link
                      key={key}
                      href={hrefFor({ signup: key === "any" ? undefined : key })}
                      scroll={false}
                      aria-current={key === signup ? "page" : undefined}
                      className={`${FILTER} ${key === signup ? FILTER_ON : FILTER_OFF}`}
                    >
                      {name}{" "}
                      <span className="text-xs font-normal text-[var(--color-muted)] tabular-nums">
                        {of.profiles}
                      </span>
                    </Link>
                  ))}
                </>
              )}
              <Link
                href={skuList.path}
                className="ml-auto text-xs text-[var(--color-muted)] underline underline-offset-2 transition-colors hover:text-[var(--color-fg)]"
              >
                {signups.products.length === 0 ? "Post a SKU" : `${style.label} SKUs`}
              </Link>
            </div>
          )}
          <span className="mr-1 text-sm text-[var(--color-fg)]">
            Export {whose} {style.label}:
          </span>
          {/* No AYCD file on a login-only retailer: there are no cards or addresses to put
              in one, and the route refuses it rather than returning an empty array.

              Mattel splits by Red Line Club instead of by bot: the two halves are loaded
              as separate sets, and between them they are the whole retailer. No retailer
              has both a soft cap and a membership. */}
          {usesProfiles &&
            !nobodySignedUp &&
            (membership ? (
              <>
                <ExportLink
                  href={`${exportBase}&bot=all&membership=with`}
                  label={`${membership.short} profiles (AYCD)`}
                />
                <ExportLink
                  href={`${exportBase}&bot=all&membership=without`}
                  label={`Non-${membership.short} profiles (AYCD)`}
                />
              </>
            ) : style.profileSoftCap !== undefined ? (
              <>
                <ExportLink
                  href={`${exportBase}&bot=main`}
                  label={`Main bot (first ${style.profileSoftCap})`}
                />
                <ExportLink href={`${exportBase}&bot=backup`} label="Backup bot" />
              </>
            ) : pickFormat ? (
              <ProfilesExport href={`${rowBase}&bot=all`} siteKey={siteKey} label="Profiles" />
            ) : (
              <ExportLink href={`${rowBase}&bot=all`} label="Profiles (AYCD)" />
            ))}
          {/* Meaningless where no password is kept: Pokémon Center has no logins to list,
              and Mattel's are emails only, so the file came out empty and the button implied
              credentials that do not exist. On a login-only retailer this is the ONLY export
              -- the file is the whole record.

              The separator is picked beside it, for whichever bot the file goes onto, and
              the member and bulk links below follow the same choice. See AccountsExport. */}
          {storesPassword && !nobodySignedUp && (
            <AccountsExport
              href={`${rowBase}&format=accounts`}
              siteKey={siteKey}
              label="Accounts"
            />
          )}
          {runnerAppPasswords &&
            !nobodySignedUp &&
            (pickMailboxFormat ? (
              <AppPasswordsExport
                href={`${rowBase}&format=imap`}
                siteKey={siteKey}
                label="App passwords"
              />
            ) : (
              <ExportLink href={`${rowBase}&format=imap`} label="App passwords (IMAP)" />
            ))}
          {/* A full admin's, in Makebot's lines: the share on screen, like the files beside it. */}
          {usesEmailCodes && pickMailboxFormat && !nobodySignedUp && (
            <ExportLink
              href={`${rowBase}&format=imap&lines=makebot`}
              label="App passwords (Makebot)"
            />
          )}
          <span className="text-xs text-[var(--color-muted)]">
            {/* A flagged profile is out of every file until its owner edits it -- said here,
                where its absence would otherwise be a surprise. See profile-errors.ts. */}
            {nobodySignedUp
              ? "Nobody in this view has signed up yet, so there's nothing to export."
              : usesProfiles
                ? "Active profiles only, none flagged with an error."
                : "Active logins only."}
            {/* Makebot's file has one address to a profile, so these go out billing to the
                wrong one. */}
            {pickMailboxFormat && inFiles && inFiles.billElsewhere > 0 && (
              <>
                {" "}
                {count(inFiles.billElsewhere)} {inFiles.billElsewhere === 1 ? "bills" : "bill"} to
                another address, which Makebot&rsquo;s file has no place for.
              </>
            )}
          </span>
          {/* The IMAP export used to sit in this row, one file per retailer. A mailbox is
              not a per-retailer thing, so it now lives on its own page and exports once. */}
          {usesEmailCodes && (
            <Link
              href="/admin/imap"
              className="ml-auto text-xs text-[var(--color-muted)] underline underline-offset-2 transition-colors hover:text-[var(--color-fg)]"
            >
              App passwords → IMAP
            </Link>
          )}
        </div>

        {/* --- logins still to be finished --- */}
        {/* Right under the export row, because that is the question it answers: who is NOT
            in those files. A login with no profile behind it has no address or card for
            the bot -- every Costco login saved before Costco took full profiles -- and
            neither the roster nor the table below lists it, both being built from profiles.
            Its owner finishes it on their own Profiles page; this says who has not yet. */}
        {unfinished.length > 0 && (
          <section className="mt-4 rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/10 p-4">
            <h2 className="text-sm text-[var(--color-fg)]">
              <strong className="font-semibold">
                {count(unfinished.length)} {style.label} {plural(unfinished.length, "login")}{" "}
                waiting on an address and card.
              </strong>{" "}
              <span className="text-[var(--color-muted)]">
                {unfinished.length === 1 ? "It isn't" : "They aren't"} in any export until{" "}
                {unfinished.length === 1 ? "its owner finishes it" : "their owners finish them"} on
                the Profiles page, where they&rsquo;re asked to.
              </span>
            </h2>
            {/* All of them at once, for a full admin: these are on no roster, so the roster's
                move can't reach them, and a login keeps its runner when it is finished. On the
                day Costco took profiles every Costco signup was one of these, still with the
                operator, while new ones went to chess. */}
            {viewer.isAdmin && unfinished.length > 1 && (
              <div className="mt-3">
                <MoveAll
                  siteKey={siteKey}
                  accountIds={unfinished.map((u) => u.id)}
                  runners={runnerOptions}
                  noun="logins"
                />
              </div>
            )}
            {/* Scrolls rather than pushing the roster off the page: on the day Costco took
                profiles, this was every Costco signup there was. */}
            <LoginTable
              siteKey={siteKey}
              rows={unfinished}
              runners={viewer.isAdmin ? runnerOptions : null}
              names={names}
            />
          </section>
        )}

        {/* --- raffle-only logins --- */}
        {/* Under the logins still to be finished, and quieter: none of these is waiting on
            anyone. A raffle-only login is an email and a password a member added just to be
            entered in raffles, which the Shikari export enters as account-only Draw tasks.
            Like the unfinished ones it is on no roster, both being built from profiles, so
            this is where to see whose they are -- and, for a full admin, to move them.
            Folded: it is reference, not a to-do. */}
        {raffleLogins.length > 0 && (
          <details className={`${PANEL} mt-4 p-4`}>
            <summary className="cursor-pointer text-sm text-[var(--color-fg)]">
              <strong className="font-semibold">
                {count(raffleLogins.length)} {style.label} raffle-only{" "}
                {plural(raffleLogins.length, "login")}.
              </strong>{" "}
              <span className="text-[var(--color-muted)]">
                Entered in the raffles their owners pick, as account-only tasks in the Shikari
                export, and never run for products. With no profile, they aren&rsquo;t on the
                roster.
              </span>
            </summary>
            {viewer.isAdmin && raffleLogins.length > 1 && (
              <div className="mt-3">
                <MoveAll
                  siteKey={siteKey}
                  accountIds={raffleLogins.map((u) => u.id)}
                  runners={runnerOptions}
                  noun="raffle-only logins"
                />
              </div>
            )}
            <LoginTable
              siteKey={siteKey}
              rows={raffleLogins}
              runners={viewer.isAdmin ? runnerOptions : null}
              names={names}
            />
          </details>
        )}

        {/* --- search and active/inactive filter --- */}
        {/* A GET form, like the charges page's: the resulting view is a URL, so a search can
            be linked, bookmarked and reloaded. The site and member ride along as hidden
            fields so searching never silently switches retailer or closes the open member. */}
        <form method="get" action="/admin/profiles" className="mt-4 flex flex-wrap items-end gap-3">
          <input type="hidden" name="site" value={siteKey} />
          {selected && <input type="hidden" name="member" value={selected} />}
          {changeFilter && <input type="hidden" name="changes" value={changeFilter} />}
          {runnerParam && <input type="hidden" name="runner" value={runnerParam} />}
          {carried.signup && <input type="hidden" name="signup" value={carried.signup} />}
          <div>
            <label htmlFor="q" className={LABEL}>
              Search {style.label} {noun}s
            </label>
            <input
              id="q"
              name="q"
              defaultValue={search ?? ""}
              // A login has an email and nothing else, so offering "city, phone" there
              // would advertise fields the matcher has no columns for.
              placeholder={usesProfiles ? "name, email, city, phone" : "email"}
              className={`${FIELD} w-64`}
            />
          </div>
          <div>
            <label htmlFor="status" className={LABEL}>
              Show
            </label>
            <select id="status" name="status" defaultValue={filter.status} className={FIELD}>
              {PROFILE_STATUSES.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          {/* The full-size outline, not _SM: it shares a bottom edge with the fields, and
              BUTTON_OUTLINE is their height. */}
          <button type="submit" className={BUTTON_OUTLINE}>
            Apply
          </button>
          {filtering && (
            <Link
              href={hrefFor({ q: undefined, status: undefined })}
              scroll={false}
              className={`${BUTTON_QUIET} inline-flex min-h-11 items-center px-1 py-2 sm:min-h-0`}
            >
              Clear
            </Link>
          )}
          {filtering && (
            <span className="text-xs text-[var(--color-muted)]">
              {matchedProfiles === 0
                ? `Nothing matches on ${style.label}.`
                : `${count(matchedProfiles)} of ${count(allProfiles)} ${plural(
                    allProfiles,
                    noun,
                  )} · ${count(matchedMembers.length)} ${plural(matchedMembers.length, "member")}`}
            </span>
          )}
        </form>

        {/* The member list gives up 4rem below 2xl, where the page is too narrow for it and
            the whole profile table side by side: with it, an admin's table keeps every column
            in view down to a 1280px-wide window. Names truncate and the counts line wraps, so
            it narrows cleanly. */}
        <div className="mt-6 grid gap-6 lg:grid-cols-[16rem_1fr] 2xl:grid-cols-[20rem_1fr]">
          {/* --- member picker --- */}
          {/* Sticky + self-scrolling: 60-odd members would otherwise set the page height,
              leaving you scrolling past the whole roster to reach the profile table.
              A client component because the bulk-export selection is local state -- see
              AdminMemberPicker for why it deliberately isn't in the URL. */}
          <AdminMemberPicker
            members={members}
            siteKey={siteKey}
            style={style}
            selected={selected}
            exportBase={exportBase}
            filtering={filtering}
            // `changes` rides along HERE but not in `carried`, which the pending queue also
            // receives: the queue builds its own bucket param, and an "All" tab that
            // inherited the current one could never clear it. Opening a member must not
            // reset the queue's filter, which is what dropping it did.
            extraParams={changeFilter ? { ...carried, changes: changeFilter } : carried}
            // Everywhere but your own view, where every name would be yours -- unless you are
            // covering this retailer, when who holds each member is how you split them.
            runnerNames={ownView && !covering ? undefined : names}
            // Full admins only. `from` narrows a member-level move to the share on screen,
            // so moving members from your own view never takes another runner's profiles.
            move={viewer.isAdmin ? { runners: runnerOptions, from: runner } : undefined}
          />

          {/* --- member detail --- */}
          {/* min-w-0: without it this column grows to the table's full width and widens the
              whole page past the screen, taking the profile-error Save button with it. With it,
              the table scrolls sideways inside its own panel, as overflow-x-auto intends. */}
          <div className="min-w-0">
            {!selectedMember ? (
              <p className={`${PANEL} px-5 py-12 text-center text-sm text-[var(--color-muted)]`}>
                {memberOutOfView
                  ? `That member has no ${style.label} ${noun}s in this view.`
                  : `Pick a member to see their ${noun}s.`}
              </p>
            ) : (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-base font-semibold text-white">
                    {selectedMember.username}
                    <span className="ml-2 text-sm font-normal text-[var(--color-muted)]">
                      {/* Says what it is showing when that is a subset. A search result
                          presented as the whole list is how you conclude a member has one
                          profile when they have thirty. */}
                      {filtering
                        ? `${held.rows.length} of ${held.total} ${plural(held.total, noun)}`
                        : `${held.total} ${plural(held.total, noun)}`}
                    </span>
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {/* Mattel's pair, like the site-wide row -- with the half this member
                        has nothing active in greyed out rather than hidden, so which side
                        they're missing reads at a glance. Counted from their active profiles
                        in this share, not the search: that's what the file would hold. */}
                    {usesProfiles &&
                      (membership ? (
                        <>
                          <ExportLink
                            href={`${exportBase}&member=${selectedMember.discordUserId}&bot=all&membership=with`}
                            label={`Export ${membership.short} profiles`}
                            disabledReason={
                              profiles.membership.with === 0
                                ? `No active ${membership.short} profiles to export.`
                                : undefined
                            }
                          />
                          <ExportLink
                            href={`${exportBase}&member=${selectedMember.discordUserId}&bot=all&membership=without`}
                            label={`Export non-${membership.short} profiles`}
                            disabledReason={
                              profiles.membership.without === 0
                                ? `No active non-${membership.short} profiles to export.`
                                : undefined
                            }
                          />
                        </>
                      ) : pickFormat ? (
                        <ProfilesExport
                          href={`${exportBase}&member=${selectedMember.discordUserId}&bot=all`}
                          siteKey={siteKey}
                          label="Export profiles"
                        />
                      ) : (
                        <ExportLink
                          href={`${exportBase}&member=${selectedMember.discordUserId}&bot=all`}
                          label="Export profiles"
                        />
                      ))}
                    {storesPassword && (
                      <AccountsExport
                        href={`${exportBase}&member=${selectedMember.discordUserId}&format=accounts`}
                        siteKey={siteKey}
                        label="Export accounts"
                      />
                    )}
                    {runnerAppPasswords &&
                      (pickMailboxFormat ? (
                        <AppPasswordsExport
                          href={`${exportBase}&member=${selectedMember.discordUserId}&format=imap`}
                          siteKey={siteKey}
                          label="Export app passwords"
                        />
                      ) : (
                        <ExportLink
                          href={`${exportBase}&member=${selectedMember.discordUserId}&format=imap`}
                          label="Export app passwords"
                        />
                      ))}
                    {usesEmailCodes && (
                      <Link
                        href={`/admin/imap?member=${selectedMember.discordUserId}`}
                        className={BUTTON_OUTLINE_SM}
                      >
                        App passwords
                      </Link>
                    )}
                  </div>
                </div>

                {held.rows.length === 0 ? (
                  <p
                    className={`${PANEL} px-5 py-12 text-center text-sm text-[var(--color-muted)]`}
                  >
                    {held.total === 0
                      ? `No ${style.label} ${noun}s for this member.`
                      : `None of their ${held.total} ${style.label} ${plural(
                          held.total,
                          noun,
                        )} match.`}
                  </p>
                ) : !usesProfiles ? (
                  /* A login has one column of substance, so it gets its own narrow table
                     rather than the profile table with four empty columns in it. */
                  <div className={`${PANEL} overflow-x-auto`}>
                    <table className="w-full min-w-[28rem] text-sm">
                      <thead>
                        <tr className={`${TABLE_HEAD} border-b border-[var(--color-edge)]`}>
                          <th className={cell}>Login</th>
                          {/* Dropped entirely rather than left empty where no code is ever
                              read -- as on Costco while it was login-only, when the operator
                              was at the login. A header over a blank column reads as data
                              that failed to load. */}
                          {usesEmailCodes && <th className={cell}>Codes land in</th>}
                          {viewer.isAdmin && <th className={cell}>Runner</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-edge)]">
                        {logins.rows.map((l) => (
                          <tr key={l.id} className={l.active ? "" : "opacity-50"}>
                            <td className={cell}>
                              <span className="font-medium break-all text-white">{l.email}</span>
                              <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                                {!l.active && <Status tone="neutral">Disabled</Status>}
                                {/* The export skips a passwordless row rather than writing
                                    "email:" with nothing after it, so this is the only
                                    place that absence is visible. */}
                                {!l.hasPassword && <Status tone="warn">No password</Status>}
                                {/* Warn, not neutral: this login signs in fine and then
                                    fails the order that asks for a code it hasn't got. */}
                                {storesCardCvv && !l.hasCvv && <Status tone="warn">No CVV</Status>}
                              </span>
                            </td>
                            {usesEmailCodes && (
                              <td className={cell}>
                                <RevealAppPassword
                                  email={l.email}
                                  mailbox={l.mailbox}
                                  usesEmailCodes={usesEmailCodes}
                                  action={revealAppPasswordForAdmin}
                                />
                              </td>
                            )}
                            {viewer.isAdmin && (
                              <td className={cell}>
                                <RunnerSelect
                                  key={l.assigneeId}
                                  siteKey={siteKey}
                                  accountId={l.id}
                                  current={l.assigneeId}
                                  runners={runnerOptions}
                                  names={names}
                                />
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  // The profile-error ticks and notes, saved together by one button under the
                  // table -- one DM per save, however many are flagged. Keyed by member, so
                  // opening someone else drops anything left unsaved rather than carrying it
                  // onto their rows. See profile-error-editor.tsx.
                  <ProfileErrorsEditor
                    key={`${siteKey}:${selectedMember.discordUserId}`}
                    siteKey={siteKey}
                    memberId={selectedMember.discordUserId}
                    memberName={selectedMember.displayName}
                    saved={savedErrors}
                    names={Object.fromEntries(profiles.rows.map((p) => [p.id, p.name]))}
                  >
                    {/* The floor below which the table scrolls rather than squeezing its
                        columns any further. An admin's is just under what the table gets
                        beside the member list in a 1280px window, so it fits there whole;
                        the Runner column is what makes it wider than a runner's. */}
                    <div className={`${PANEL} overflow-x-auto`}>
                      <table
                        className={
                          "w-full text-sm " + (viewer.isAdmin ? "min-w-[58rem]" : "min-w-[52rem]")
                        }
                      >
                        <thead>
                          <tr className={`${TABLE_HEAD} border-b border-[var(--color-edge)]`}>
                            <th className={cell}>Profile</th>
                            {/* "Account" is wrong on a guest-checkout retailer: the column holds
                              the email the order confirmation goes to, and there is no login
                              behind it. Matches the member's own form, which says the same. */}
                            <th className={cell}>{usesAccounts ? "Account" : "Checkout email"}</th>
                            <th className={cell}>Name</th>
                            <th className={cell}>Card</th>
                            <th className={cell}>Ships to</th>
                            {/* A runner's own table is all theirs, so the column would say one
                              name forty times. A full admin gets it, with the move control. */}
                            {viewer.isAdmin && <th className={cell}>Runner</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--color-edge)]">
                          {profiles.rows.map((p) => (
                            <Fragment key={p.id}>
                              <ProfileErrorRow
                                profileId={p.id}
                                className={p.active ? "" : "opacity-50"}
                              >
                                <td className={cell}>
                                  <span className="font-medium text-white">{p.name}</span>
                                  <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                                    {!p.active && <Status tone="neutral">Disabled</Status>}
                                    {p.onBackup && <Status tone="neutral">Backup bot</Status>}
                                    {/* Which of the two exports it goes out in. */}
                                    {membership && p.hasMembership && (
                                      <Status tone="neutral">{membership.short}</Status>
                                    )}
                                  </span>
                                  <ProfileErrorFlag profileId={p.id} name={p.name} />
                                </td>
                                <td className={cell}>
                                  <span className="text-[var(--color-fg)]">{p.email}</span>
                                  <span className="mt-1 block">
                                    <RevealAppPassword
                                      email={p.email}
                                      mailbox={p.mailbox}
                                      usesEmailCodes={usesEmailCodes}
                                      action={revealAppPasswordForAdmin}
                                    />
                                  </span>
                                </td>
                                <td className={cell}>
                                  <span className="text-[var(--color-fg)]">{p.fullName}</span>
                                  {p.phone && (
                                    <span className="mt-0.5 block text-xs text-[var(--color-muted)]">
                                      {p.phone}
                                    </span>
                                  )}
                                </td>
                                <td className={cell}>
                                  <span className="text-[var(--color-fg)]">{p.cardLabel}</span>
                                  {/* The date stays muted metadata; an expired card adds a status
                                  beside it -- a red dot and a word, since red text is too dark
                                  to read at this size. */}
                                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[var(--color-muted)]">
                                    Exp {p.cardExpiry}
                                    {p.cardExpired && <Status tone="brand">Expired</Status>}
                                  </span>
                                </td>
                                <td className={cell}>
                                  <span className="text-xs text-[var(--color-fg)]">
                                    {p.shipping}
                                  </span>
                                  {p.billing && (
                                    <span className="mt-0.5 block text-xs text-[var(--color-muted)]">
                                      Bills to {p.billing}
                                    </span>
                                  )}
                                </td>
                                {viewer.isAdmin && (
                                  <td className={cell}>
                                    <RunnerSelect
                                      // Reset once the move lands and the row re-renders.
                                      key={p.assigneeId}
                                      siteKey={siteKey}
                                      accountId={p.accountId}
                                      current={p.assigneeId}
                                      runners={runnerOptions}
                                      names={names}
                                    />
                                  </td>
                                )}
                              </ProfileErrorRow>
                              <ProfileErrorNote
                                profileId={p.id}
                                name={p.name}
                                colSpan={viewer.isAdmin ? 6 : 5}
                              />
                            </Fragment>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </ProfileErrorsEditor>
                )}
              </>
            )}
          </div>
        </div>
      </main>

      <SiteFooter />
    </>
  );
}

/**
 * Whose profiles the page shows -- a full admin's switch between their own, everyone's, and
 * one other runner's. See vaultScopeFor. Renders nothing for a runner, who has no choice.
 *
 * Switching keeps the retailer and the search and drops the open member: someone in one
 * runner's share need not be in the next one's.
 */
/**
 * Logins with no profile behind them -- still to be finished, or raffle-only -- a row each:
 * whose, which address, whether it's switched on, and for a full admin, which runner holds it.
 * Scrolls past a dozen or so rather than pushing the roster off the page.
 */
function LoginTable({
  siteKey,
  rows,
  runners,
  names,
}: {
  siteKey: string;
  rows: AdminUnfinishedLoginRow[];
  /** Who a full admin can move them to, or null for anyone else: no Runner column. */
  runners: RunnerOption[] | null;
  names: Record<string, string>;
}) {
  return (
    <div className={`${PANEL} mt-3 max-h-72 overflow-auto`}>
      <table className="w-full min-w-[28rem] text-sm">
        <thead>
          <tr className={`${TABLE_HEAD} border-b border-[var(--color-edge)]`}>
            <th className={cell}>Member</th>
            <th className={cell}>Login</th>
            {runners && <th className={cell}>Runner</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--color-edge)]">
          {rows.map((u) => (
            <tr key={u.id} className={u.active ? "" : "opacity-50"}>
              <td className={cell}>
                <span className="font-medium text-white">{u.member}</span>
              </td>
              <td className={cell}>
                <span className="break-all text-[var(--color-fg)]">{u.email}</span>
                {!u.active && (
                  <span className="mt-1 flex">
                    <Status tone="neutral">Disabled</Status>
                  </span>
                )}
              </td>
              {runners && (
                <td className={cell}>
                  <RunnerSelect
                    key={u.assigneeId}
                    siteKey={siteKey}
                    accountId={u.id}
                    current={u.assigneeId}
                    runners={runners}
                    names={names}
                  />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RunnerTabs({
  tabs,
  active,
  viewerId,
  names,
  site,
  extraParams,
}: {
  tabs: string[];
  active: string;
  viewerId: string;
  names: Record<string, string>;
  site?: string;
  extraParams?: Record<string, string>;
}) {
  if (tabs.length === 0) return null;

  const hrefFor = (id: string) => {
    const params = new URLSearchParams(extraParams);
    if (site) params.set("site", site);
    // Your own share is the default, so it is the one tab with no param.
    if (id !== viewerId) params.set("runner", id);
    const qs = params.toString();
    return qs ? `/admin/profiles?${qs}` : "/admin/profiles";
  };

  return (
    <div className="mt-6 flex flex-wrap items-center gap-2">
      <span className="mr-1 text-xs font-medium text-[var(--color-muted)]">Runner</span>
      <div className={FILTER_GROUP}>
        {tabs.map((id) => (
          <Link
            key={id}
            href={hrefFor(id)}
            scroll={false}
            aria-current={id === active ? "page" : undefined}
            className={`${FILTER} ${id === active ? FILTER_ON : FILTER_OFF}`}
          >
            {id === viewerId ? "Mine" : id === EVERYONE ? "Everyone" : (names[id] ?? id)}
          </Link>
        ))}
      </div>
    </div>
  );
}

/**
 * A download, or -- given a reason -- a greyed-out stand-in that says why there is nothing
 * to download. Disabled rather than dropped, so a pair of buttons keeps its shape and the
 * missing half is visible as missing. The stand-in is an anchor with no href, which HTML
 * defines as a placeholder where a link would otherwise be: nothing to follow or download.
 */
function ExportLink({
  href,
  label,
  disabledReason,
}: {
  href: string;
  label: string;
  disabledReason?: string;
}) {
  if (disabledReason) {
    return (
      <a
        aria-disabled="true"
        title={disabledReason}
        // The live button's own classes, dimmed the way a disabled button is, so the pair
        // keeps one shape. Opacity rather than a muted colour: the constant owns the colour.
        className={`${BUTTON_OUTLINE_SM} cursor-not-allowed opacity-60`}
      >
        {label}
      </a>
    );
  }
  return (
    <a
      href={href}
      // Plain anchor, not a Link: this is a file download, not a route transition.
      download
      className={BUTTON_OUTLINE_SM}
    >
      {label}
    </a>
  );
}
