import { MemberHeader } from "@/components/member-header";
import { SiteFooter } from "@/components/site-shell";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { MEMBER_PAGE } from "@/components/ui/styles";
import { SelectFilter } from "@/components/ui/url-filters";
import { ChangesView } from "@/components/vault/admin-changes";
import { DownloadButton, type DownloadSource } from "@/components/vault/admin-download";
import { MembersView } from "@/components/vault/admin-members";
import { MemberView, type AdminItem } from "@/components/vault/admin-member";
import {
  getMemberIdentity,
  getMemberLoginsForAdmin,
  getMemberVaultForAdmin,
  getMembersForSite,
  getPendingChangeCount,
  getPendingChanges,
  getRaffleLoginsForAdmin,
  getUnfinishedLoginsForAdmin,
  getVaultSites,
} from "@/db/queries/admin-vault";
import { getBillsElsewhere, getSignups } from "@/db/queries/products";
import { getAssigneesInUse, getRunnerNames, getRunnersForSite } from "@/db/queries/runners";
import { coverOf, EVERYONE, vaultScopeFor, type VaultScope } from "@/lib/auth/admin-scope";
import { requireAnyAdmin } from "@/lib/auth/guard";
import { listNames, relativeTime } from "@/lib/format";
import { skuListFor } from "@/lib/products/sku-lists";
import { resolveSiteLogo } from "@/lib/site-logo";
import { siteMembership, siteStoresCardCvv, siteStyle, siteUsesProfiles } from "@/lib/sites";
import { queueLines } from "@/lib/vault/change-text";
import { EMAIL_BUCKET } from "@/lib/vault/pending-filter";
import { siteProfileFormats } from "@/lib/vault/profile-format";
import { searchTerms } from "@/lib/vault/profile-search";
import { profileProblems, rosterOf } from "@/lib/vault/roster";

/**
 * The profiles a runner's bot runs: what members changed that it hasn't loaded, everyone on a
 * retailer, and one member's own.
 *
 * `requireAnyAdmin()` is called here, in the page, not in a layout: a layout doesn't
 * re-render on client navigation and doesn't wrap Server Actions. It 404s rather than
 * 403s, so a non-admin can't tell this route exists.
 *
 * ONE RUNNER'S PROFILES AT A TIME. Every read below takes the scope from `vaultScopeFor`:
 * a runner sees the profiles assigned to them on their own retailers and nothing else, and
 * the export route checks the same scope on its own. A full admin opens on their OWN
 * assignments -- the set their bot runs, and the set Download hands over -- and can switch to
 * everyone's, or one other runner's. Only a full admin can move profiles between runners; see
 * assign-actions.ts. App passwords are shown to full admins only -- see requireAnyAdmin --
 * except that a runner whose bot reads emailed codes can DOWNLOAD the ones behind their own
 * profiles. See mayExport.
 *
 * Card brand, last four, and expiry only -- never a card number or CVV. The one secret
 * readable here is an app password, behind an explicit reveal that writes a
 * `vault_reveals` row; everything else leaves only through an audited export.
 */
export const dynamic = "force-dynamic";

export const metadata = { robots: { index: false, follow: false } };

const PATH = "/admin/profiles";

type Asked = Record<"tab" | "site" | "runner" | "q" | "fix" | "member", string>;
type Viewer = Awaited<ReturnType<typeof requireAnyAdmin>>;

/** An address on this page: whatever is set, and nothing that isn't. */
function href(values: Partial<Record<keyof Asked, string | null | undefined>>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) query.set(key, value);
  return query.size > 0 ? `${PATH}?${query}` : PATH;
}

export default async function AdminProfilesPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Asked>>;
}) {
  const viewer = await requireAnyAdmin();
  const params = await searchParams;

  // Whose profiles, handed to every read below so nothing outside it is fetched at all. A
  // runner's is fixed; a full admin's `?runner=` picks one, and defaults to their own.
  const { scope, runner } = vaultScopeFor(viewer, params.runner);
  const whose = {
    viewer,
    scope,
    runner,
    // The viewer's own is the default everywhere, the export route included.
    param: runner === viewer.discordUserId ? null : runner,
  };

  return (
    <>
      <MemberHeader viewer={viewer} />
      <main className={MEMBER_PAGE}>
        {params.member ? (
          <OneMember {...whose} site={params.site} id={params.member} />
        ) : params.tab === "members" ? (
          <Members {...whose} asked={params} />
        ) : (
          <Changes {...whose} site={params.site} />
        )}
      </main>
      <SiteFooter />
    </>
  );
}

type Whose = { viewer: Viewer; scope: VaultScope; runner: string; param: string | null };

/** The retailer picked follows to the other tab, and so does whose profiles they are. */
function tabsFor(
  current: "changes" | "members",
  waiting: number,
  site?: string,
  param?: string | null,
) {
  const tabs: PageTab[] = [
    {
      href: href({ site, runner: param }),
      label: "Changes",
      current: current === "changes",
      waiting,
    },
    {
      // App passwords belong to no retailer, so they have no members to show.
      href: href({ tab: "members", site: site === EMAIL_BUCKET ? null : site, runner: param }),
      label: "Members",
      current: current === "members",
    },
  ];
  return <PageTabs title="Profiles" tabs={tabs} />;
}

/**
 * Whose profiles to show: a full admin's to choose, once somebody else holds any. A runner has no
 * choice, and nobody else's names.
 */
async function runnerFilter({ viewer, runner, param }: Whose) {
  if (!viewer.isAdmin) return null;
  const others = (await getAssigneesInUse())
    .map((held) => held.discordUserId)
    .filter((id) => id !== viewer.discordUserId);
  if (param && runner !== EVERYONE && !others.includes(runner)) others.push(runner);
  if (others.length === 0) return null;
  const names = await getRunnerNames(others);
  return (
    <SelectFilter
      name="runner"
      label="Runner"
      options={[
        { value: "", label: "My profiles" },
        { value: EVERYONE, label: "Everyone’s profiles" },
        ...others.map((id) => ({ value: id, label: `${names[id]}’s profiles` })),
      ]}
    />
  );
}

/** The retailers to pick from. A runner's own are always there, before anything is assigned. */
async function sitesFor({ viewer, scope }: Whose): Promise<string[]> {
  const held = (await getVaultSites(scope)).map((site) => site.siteKey);
  if (viewer.isAdmin) return held;
  const own = [...(scope.sites ?? [])];
  return own.sort((a, b) => (held.indexOf(a) + 1 || 99) - (held.indexOf(b) + 1 || 99));
}

async function downloadsFor(
  { viewer, scope, runner, param }: Whose,
  siteKey: string,
): Promise<DownloadSource> {
  const everyones = runner === EVERYONE || Boolean(scope.wholeSites?.includes(siteKey));
  const [names, signups, billsElsewhere] = await Promise.all([
    param && !everyones ? getRunnerNames([runner]) : null,
    skuListFor(siteKey)?.filesBySignup ? getSignups(siteKey, scope) : null,
    siteProfileFormats(siteKey).includes("makebot") ? getBillsElsewhere(siteKey, scope) : [],
  ]);
  return {
    siteKey,
    logo: resolveSiteLogo(siteKey),
    base:
      `/api/admin/vault/export?site=${encodeURIComponent(siteKey)}` +
      (param ? `&runner=${encodeURIComponent(param)}` : ""),
    // Loading someone else's onto your bot checks a member out twice, so it's said first.
    whose: everyones ? "Every runner’s profiles" : names ? `${names[runner]}’s profiles` : null,
    fullAdmin: viewer.isAdmin,
    // Anything posted comes first: while something is, members are told only that is run.
    signups: signups?.products.length
      ? [
          { value: "any", label: "Anything posted", ...signups.any },
          ...signups.products.map(({ id, name }) => ({
            value: id,
            label: name,
            ...signups.counts[id],
          })),
          { value: "all", label: "Everyone, signed up or not", ...signups.all },
        ]
      : [],
    billsElsewhere,
  };
}

async function Changes({ site, ...whose }: Whose & { site: string | undefined }) {
  const { viewer, scope, param } = whose;
  // Before the read, so "Confirm all" covers nothing that arrives after it.
  const seenAt = new Date().toISOString();
  const [changes, picker] = await Promise.all([
    getPendingChanges(site, scope),
    runnerFilter(whose),
  ]);
  const names = await getRunnerNames(
    changes.rows.flatMap((row) => (row.assigneeId ? [row.assigneeId] : [])),
  );

  const keyOf = (group: { siteKey: string | null }) => group.siteKey ?? EMAIL_BUCKET;
  // App passwords, which belong to no retailer, after the ones that do.
  const inOrder = [...changes.groups].sort((a, b) => +!a.siteKey - +!b.siteKey);
  const labelled = inOrder.map((group) => ({
    key: keyOf(group),
    href: href({ site: keyOf(group), runner: param }),
    label: group.siteKey ? group.siteLabel : "App passwords",
    logo: group.siteKey ? resolveSiteLogo(group.siteKey) : undefined,
    waiting: group.count,
  }));
  // Everything at once belongs to one retailer: the one picked, or the only one there is.
  const bucket = changes.active ?? (changes.groups.length === 1 ? keyOf(changes.groups[0]) : null);
  const group = labelled.find((tile) => tile.key === bucket);
  const mailboxes = bucket === EMAIL_BUCKET;

  return (
    <>
      {tabsFor("changes", changes.total, changes.active ?? undefined, param)}
      <ChangesView
        key={changes.active}
        tiles={
          labelled.length > 1
            ? [{ key: null, href: href({ runner: param }), label: "All" }, ...labelled]
            : []
        }
        picked={changes.active}
        lines={queueLines(changes.rows, { id: viewer.discordUserId, names })}
        total={changes.shown}
        logos={Object.fromEntries(
          changes.groups.flatMap(({ siteKey }) =>
            siteKey ? [[siteKey, resolveSiteLogo(siteKey)]] : [],
          ),
        )}
        confirmAll={
          bucket && group ? { bucket, count: group.waiting, seenAt, runner: param } : null
        }
        beside={
          <>
            {picker}
            {bucket && !mailboxes && (
              <DownloadButton key={bucket} source={await downloadsFor(whose, bucket)} />
            )}
          </>
        }
      />
    </>
  );
}

async function Members({ asked, ...whose }: Whose & { asked: Partial<Asked> }) {
  const { viewer, scope, runner, param } = whose;
  const [sites, waiting, picker] = await Promise.all([
    sitesFor(whose),
    getPendingChangeCount(scope),
    runnerFilter(whose),
  ]);
  const siteKey = sites.find((key) => key === asked.site) ?? sites[0];
  if (!siteKey) {
    return (
      <>
        {tabsFor("members", waiting, undefined, param)}
        {picker && <div className="mt-5 flex sm:justify-end">{picker}</div>}
        <p role="status" className="py-20 text-center text-xl font-bold tracking-tight text-white">
          No profiles yet
        </p>
      </>
    );
  }

  const search = asked.q?.trim() || null;
  const terms = searchTerms(asked.q);
  const [members, unfinished, raffleOnly, runners, source] = await Promise.all([
    getMembersForSite(siteKey, terms, scope),
    getUnfinishedLoginsForAdmin(siteKey, scope),
    getRaffleLoginsForAdmin(siteKey, scope),
    viewer.isAdmin ? getRunnersForSite(siteKey) : null,
    downloadsFor(whose, siteKey),
  ]);
  const roster = rosterOf(members, unfinished, raffleOnly, terms);
  const toFix = roster.filter((row) => row.problems !== null);
  const fix = asked.fix === "1";
  // Every name would be the same one anywhere else.
  const mixed = runner === EVERYONE || Boolean(scope.wholeSites?.includes(siteKey));
  const here = { tab: "members", site: siteKey, runner: param };

  return (
    <>
      {tabsFor("members", waiting, siteKey, param)}
      <MembersView
        // Nothing ticked follows to another retailer, or to another runner's.
        key={`${siteKey} ${runner}`}
        siteKey={siteKey}
        tiles={sites.map((key) => ({
          key,
          href: href({ ...here, site: key, q: search, fix: fix ? "1" : null }),
          logo: resolveSiteLogo(key),
        }))}
        fixing={{
          count: toFix.length,
          on: fix,
          href: href({ ...here, q: search, fix: fix ? null : "1" }),
        }}
        rows={fix ? toFix : roster}
        searched={Boolean(search) || fix}
        memberHref={`${href({ site: siteKey, runner: param })}&member=`}
        search={search}
        source={source}
        runnerNames={
          mixed
            ? {
                ...(await getRunnerNames(roster.flatMap((row) => row.runners))),
                [viewer.discordUserId]: "You",
              }
            : null
        }
        move={
          runners && {
            runners: runnerOptions(runners, viewer.discordUserId),
            from: runner,
          }
        }
        notice={await coverNotice(viewer.discordUserId, scope, siteKey)}
        beside={picker}
      />
    </>
  );
}

/** Who profiles can move to, the viewer called "You" as in the tables. */
function runnerOptions(runners: { discordUserId: string; name: string }[], viewerId: string) {
  return runners.map(({ discordUserId, name }) => ({
    id: discordUserId,
    name: discordUserId === viewerId ? "You" : name,
  }));
}

/**
 * Said to a runner COVERING a retailer (COVERS): they see and download everyone's there, and so
 * does whoever is covering it with them.
 */
async function coverNotice(viewerId: string, scope: VaultScope, siteKey: string) {
  const cover = scope.wholeSites?.includes(siteKey) ? coverOf(siteKey) : null;
  if (!cover) return null;
  const others = cover.runners.filter((id) => id !== viewerId);
  const names = await getRunnerNames(others);
  // It ends at a midnight, so the last day is the moment before: "Sun, Dec 13", in Central.
  const last = new Date(Date.parse(cover.until) - 1).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "America/Chicago",
  });
  return (
    <p className="mt-4 text-sm">
      You’re covering {siteStyle(siteKey).label} through {last}
      {others.length > 0 && ` with ${listNames(others.map((id) => names[id]))}`}. A profile on two
      bots checks out twice, so agree who loads which members.
    </p>
  );
}

async function OneMember({ site, id, ...whose }: Whose & { site: string | undefined; id: string }) {
  const { viewer, scope, runner, param } = whose;
  const sites = await sitesFor(whose);
  const siteKey = sites.find((key) => key === site) ?? sites[0];
  if (!siteKey) return <Members {...whose} asked={{}} />;

  const usesProfiles = siteUsesProfiles(siteKey);
  const [vault, logins, unfinished, raffleOnly, runners, source] = await Promise.all([
    usesProfiles ? getMemberVaultForAdmin(siteKey, id, scope) : null,
    usesProfiles ? [] : getMemberLoginsForAdmin(siteKey, id, scope),
    getUnfinishedLoginsForAdmin(siteKey, scope),
    getRaffleLoginsForAdmin(siteKey, scope),
    viewer.isAdmin ? getRunnersForSite(siteKey) : null,
    downloadsFor(whose, siteKey),
  ]);
  const profiles = vault?.rows ?? [];
  const mine = <T extends { discordUserId: string }>(rows: T[]) =>
    rows.filter((row) => row.discordUserId === id);
  const bare = [
    ...logins.map((login) => ({
      login,
      problems: [
        // The export leaves out a login with none, and says nothing.
        !login.hasPassword && "No password",
        login.active &&
          !login.mailbox &&
          siteStyle(siteKey).usesEmailCodes !== false &&
          "No app password",
        login.active && siteStoresCardCvv(siteKey) && !login.hasCvv && "No CVV",
      ].filter((problem) => problem !== false),
      note: null,
      mailbox: login.mailbox,
    })),
    ...mine(unfinished).map((login) => ({
      login,
      problems: ["Needs address and card"],
      note: null,
      mailbox: null,
    })),
    ...mine(raffleOnly).map((login) => ({
      login,
      problems: [],
      note: "Raffle-only",
      mailbox: null,
    })),
  ];

  const names = {
    ...(await getRunnerNames([
      ...profiles.flatMap((p) => [p.assigneeId, ...(p.error ? [p.error.flaggedBy] : [])]),
      ...bare.map(({ login }) => login.assigneeId),
    ])),
    [viewer.discordUserId]: "You",
  };
  const membership = siteMembership(siteKey);
  const split = (p: (typeof profiles)[number]): [string, string] | null => {
    if (membership) return [membership.name, p.hasMembership ? "Yes" : "No"];
    return p.onBackup ? ["Bot", "Backup"] : null;
  };
  const items: AdminItem[] = [
    ...profiles.map((p) => ({
      id: p.id,
      kind: "profile" as const,
      accountId: p.accountId,
      title: p.name,
      active: p.active,
      problems: profileProblems(siteKey, p),
      note: null,
      runner: names[p.assigneeId],
      email: p.email,
      mailbox: p.mailbox,
      card: p.cardLabel,
      expires: p.cardExpiry,
      shipping: p.shipping,
      billing: p.billing,
      fullName: p.fullName,
      phone: p.phone,
      split: split(p),
      error: p.error && {
        note: p.error.note,
        by: names[p.error.flaggedBy] === "You" ? "you" : names[p.error.flaggedBy],
        when: relativeTime(p.error.flaggedAt),
      },
    })),
    ...bare.map(({ login, problems, note, mailbox }) => ({
      id: login.id,
      kind: "login" as const,
      accountId: login.id,
      title: login.email,
      active: login.active,
      problems,
      note,
      runner: names[login.assigneeId],
      email: null,
      mailbox,
      card: null,
      expires: null,
      shipping: null,
      billing: null,
      fullName: null,
      phone: null,
      split: null,
      error: null,
    })),
  ];
  // Someone with nothing in view isn't named: a mistyped id, or profiles that are another
  // runner's, which is all this may say.
  const person = items.length > 0 ? await getMemberIdentity(id) : null;
  const name = person?.displayName ?? (items.length > 0 ? id : "Profiles");
  const username = person?.username ?? null;

  return (
    <MemberView
      key={`${siteKey} ${id}`}
      siteKey={siteKey}
      member={{
        id,
        name,
        username: username?.toLowerCase() === name.toLowerCase() ? null : username,
      }}
      items={items}
      back={href({ tab: "members", site: siteKey, runner: param })}
      source={source}
      one={vault?.membership ?? { with: 0, without: 0 }}
      showsRunner={runner === EVERYONE || Boolean(scope.wholeSites?.includes(siteKey))}
      runners={runners && runnerOptions(runners, viewer.discordUserId)}
      appPasswords={
        viewer.isAdmin && items.length > 0 && siteStyle(siteKey).usesEmailCodes !== false
          ? `/admin/imap?member=${encodeURIComponent(id)}`
          : null
      }
    />
  );
}
