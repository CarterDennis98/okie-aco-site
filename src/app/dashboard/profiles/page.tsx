import type { ReactNode } from "react";
import { MemberHeader } from "@/components/member-header";
import { AccountRequests } from "@/components/services/account-requests";
import { RequestTable } from "@/components/services/request-table";
import { SiteFooter } from "@/components/site-shell";
import type { PageTab } from "@/components/ui/page-tabs";
import { MEMBER_PAGE } from "@/components/ui/styles";
import { AddressBook } from "@/components/vault/address-book";
import { AppPasswords } from "@/components/vault/app-passwords";
import { ProfilesView } from "@/components/vault/profiles-view";
import { getAddressBook } from "@/db/queries/address-book";
import { getProfileActivity } from "@/db/queries/profile-activity";
import { getGenPricing, getGenSpecials, getMemberGenRequests } from "@/db/queries/services";
import {
  getEmailsNeedingAppPassword,
  getMemberEmailCredentials,
  getMemberLogins,
  getMemberProfiles,
  getProfileRenumbering,
  type EmailCredentialSummary,
} from "@/db/queries/vault";
import type { Viewer } from "@/lib/auth/guard";
import { requireMember } from "@/lib/auth/guard";
import { resolveSiteLogo } from "@/lib/site-logo";
import { selfServeSiteKeys } from "@/lib/sites";
import { profilesHref, tabFrom, type ProfileTab } from "@/lib/vault/profile-tabs";

// One member's checkout credentials. Never cached, never a build artifact.
export const dynamic = "force-dynamic";

const TAB_LABELS: Record<ProfileTab, string> = {
  profiles: "Profiles",
  "address-book": "Address book",
  "app-passwords": "App passwords",
  requests: "Account requests",
};

/**
 * What a member checks out with: their profiles, the address book that fills them, the app
 * passwords that read their sign-in codes, and the accounts they've asked the team to make. A
 * tab each, and each loads only its own.
 */
export default async function ProfilesPage({ searchParams }: PageProps<"/dashboard/profiles">) {
  const viewer = await requireMember();
  const current = tabFrom((await searchParams).tab);

  // On every tab, for the count on App passwords.
  const [credentials, needing] = await Promise.all([
    getMemberEmailCredentials(viewer.discordUserId),
    getEmailsNeedingAppPassword(viewer.discordUserId),
  ]);
  const waiting = needing.length + credentials.filter((c) => c.lastError).length;

  const tabs = Object.entries(TAB_LABELS).map(([tab, label]): PageTab => ({
    href: profilesHref({ tab: tab as ProfileTab }),
    label,
    current: tab === current,
    waiting: tab === "app-passwords" ? waiting : undefined,
  }));
  const content: Record<ProfileTab, () => ReactNode | Promise<ReactNode>> = {
    profiles: () => profilesTab(viewer, tabs),
    "address-book": () => addressBookTab(viewer, tabs),
    "app-passwords": () => <AppPasswords tabs={tabs} credentials={credentials} needing={needing} />,
    requests: () => requestsTab(viewer, tabs, credentials),
  };

  return (
    <>
      <MemberHeader viewer={viewer} />
      <main className={MEMBER_PAGE}>{await content[current]()}</main>
      <SiteFooter />
    </>
  );
}

async function profilesTab(viewer: Viewer, tabs: PageTab[]) {
  const [grouped, logins, addressBook, activity] = await Promise.all([
    getMemberProfiles(viewer.discordUserId),
    getMemberLogins(viewer.discordUserId),
    getAddressBook(viewer.discordUserId),
    // Each profile's checked-out / cancelled / failed record. Here and not in getMemberProfiles,
    // so the dashboard doesn't pay for reads it never shows.
    getProfileActivity(viewer.discordUserId),
  ]);
  for (const group of grouped) {
    for (const profile of group.profiles) profile.activity = activity[profile.id] ?? null;
  }

  // Every retailer a profile can be added on, and any they're on already.
  const siteKeys = [
    ...new Set([
      ...grouped.map((g) => g.siteKey),
      ...logins.map((g) => g.siteKey),
      ...selfServeSiteKeys(),
    ]),
  ].sort();

  // Preview only: reorderProfiles recomputes the names when it saves, so a stale preview can
  // never become a wrong name.
  const renumbered = await Promise.all(
    grouped
      .filter((group) => group.profiles.length > 1)
      .map(
        async ({ siteKey }) =>
          [
            siteKey,
            await getProfileRenumbering(viewer.discordUserId, siteKey, viewer.username),
          ] as const,
      ),
  );

  return (
    <ProfilesView
      tabs={tabs}
      siteKeys={siteKeys}
      profilesBySite={Object.fromEntries(grouped.map((g) => [g.siteKey, g.profiles]))}
      loginsBySite={Object.fromEntries(logins.map((g) => [g.siteKey, g.logins]))}
      renumbered={Object.fromEntries(renumbered)}
      logos={Object.fromEntries(siteKeys.map((key) => [key, resolveSiteLogo(key)]))}
      addressBook={addressBook}
    />
  );
}

async function addressBookTab(viewer: Viewer, tabs: PageTab[]) {
  const [book, grouped] = await Promise.all([
    getAddressBook(viewer.discordUserId),
    getMemberProfiles(viewer.discordUserId),
  ]);
  return (
    <AddressBook
      tabs={tabs}
      book={book}
      profiles={grouped.flatMap((group) =>
        group.profiles.map(({ id, name, siteKey }) => ({ id, name, siteKey })),
      )}
    />
  );
}

async function requestsTab(viewer: Viewer, tabs: PageTab[], credentials: EmailCredentialSummary[]) {
  const [prices, specials, requests] = await Promise.all([
    getGenPricing(),
    getGenSpecials(true),
    getMemberGenRequests(viewer.discordUserId),
  ]);
  return (
    <AccountRequests
      tabs={tabs}
      prices={prices}
      specials={specials}
      inboxes={credentials.map((c) => ({ email: c.email, failing: Boolean(c.lastError) }))}
      list={
        requests.length > 0 && (
          <RequestTable
            rows={requests}
            mine
            columns={["claimer", "sent"]}
            first={20}
            now={new Date()}
          />
        )
      }
    />
  );
}
