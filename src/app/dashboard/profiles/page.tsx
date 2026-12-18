import Link from "next/link";
import { AddressBook } from "@/components/vault/address-book";
import { EmailCredentials } from "@/components/vault/email-credentials";
import { ImportProfiles } from "@/components/vault/import-profiles";
import { GenerationServices } from "@/components/services/generation-services";
import { SiteSwitcher } from "@/components/vault/site-switcher";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { PAGE_WIDTH, PANEL } from "@/components/ui/styles";
import { getAddressBook } from "@/db/queries/address-book";
import { getProfileActivity } from "@/db/queries/profile-activity";
import {
  getGenPricing,
  getGenSpecials,
  getMemberGenRequests,
  getMyActiveGenCount,
  getOpenGenCount,
} from "@/db/queries/services";
import {
  getEmailsNeedingAppPassword,
  getMemberEmailCredentials,
  getMemberLogins,
  getMemberProfiles,
  getProfileNaming,
} from "@/db/queries/vault";
import { requireMember } from "@/lib/auth/guard";
import { claimableKindsOf, genKindsOf } from "@/lib/auth/staff";
import { resolveSiteLogo } from "@/lib/site-logo";
import { selfServeSiteKeys, siteUsesProfiles } from "@/lib/sites";

// One member's checkout credentials. Never cached, never a build artifact.
export const dynamic = "force-dynamic";

// Retailers a member can add a profile for even when they have none yet. Declared on
// each retailer in `sites.ts` as `selfServe`, because this list living here is what let
// it fall behind: Walmart and Pokémon Center had been in use for weeks while this still
// read ["target"], so a member with no Walmart profile had no Walmart chip and therefore
// no way to create one.
const OPEN_SITES = selfServeSiteKeys();

export default async function ProfilesPage() {
  const viewer = await requireMember();

  const [grouped, logins, credentials, needingPassword, addressBook, activity] = await Promise.all([
    getMemberProfiles(viewer.discordUserId),
    getMemberLogins(viewer.discordUserId),
    getMemberEmailCredentials(viewer.discordUserId),
    getEmailsNeedingAppPassword(viewer.discordUserId),
    getAddressBook(viewer.discordUserId),
    // Each profile's checked-out / cancelled / failed record. Here and not in
    // getMemberProfiles, so the dashboard doesn't pay for reads it never shows.
    getProfileActivity(viewer.discordUserId),
  ]);
  for (const group of grouped) {
    for (const profile of group.profiles) profile.activity = activity[profile.id] ?? null;
  }

  // Generation services, at the foot of the page: the forms, their requests, and for whoever
  // works the queue -- the Services team, or peacemaker -- a count of what is waiting in it.
  const genWorker = genKindsOf(viewer).length > 0;
  const [genPrices, genSpecials, genRequests, genOpen, genMine] = await Promise.all([
    getGenPricing(),
    getGenSpecials(true),
    getMemberGenRequests(viewer.discordUserId),
    getOpenGenCount(claimableKindsOf(viewer)),
    genWorker ? getMyActiveGenCount(viewer.discordUserId) : Promise.resolve(0),
  ]);

  // Show a section for every retailer they have profiles on, plus any open site they
  // don't yet -- otherwise a member with nothing has no way to add their first profile.
  // A login with no profile behind it counts the same way -- a login-only retailer's, or
  // one waiting to be finished, like every Costco login from before Costco took full
  // profiles. Those rows are accounts rather than profiles, so they arrive from their own
  // query and are grouped separately.
  const siteKeys = [
    ...new Set([...grouped.map((g) => g.siteKey), ...logins.map((g) => g.siteKey), ...OPEN_SITES]),
  ].sort();
  const bySite = new Map(grouped.map((g) => [g.siteKey, g.profiles]));
  const loginsBySite = new Map(logins.map((g) => [g.siteKey, g.logins]));

  // Preview only -- saveProfile and reorderProfiles recompute names at write time, so a
  // stale preview can never become a wrong name. Login-only retailers are skipped: their
  // rows have no profile name, and computing one would scan every profile on a site that
  // has none.
  const profileSites = siteKeys.filter((key) => siteUsesProfiles(key));
  const naming = new Map(
    await Promise.all(
      profileSites.map(
        async (siteKey) =>
          [
            siteKey,
            await getProfileNaming(viewer.discordUserId, siteKey, viewer.username),
          ] as const,
      ),
    ),
  );

  return (
    <>
      <SiteHeader signedIn />

      <main className={`mx-auto ${PAGE_WIDTH} px-5 py-10 sm:py-14`}>
        <Link
          href="/dashboard"
          className="text-sm text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)]"
        >
          ← Dashboard
        </Link>

        <h1 className="mt-5 text-2xl font-bold tracking-tight text-white">Profiles</h1>
        <p className="mt-3 max-w-2xl text-[var(--color-muted)]">
          The accounts and checkout details we use on your behalf. Keep these current and you never
          have to send updated card or address details again.
        </p>

        {/* Said once, prominently. A member who doesn't understand this will assume the
            site lost their card the first time they open the edit form.

            "On screen", not "ever": a member's own AYCD export does hand their cards back, in
            a file, so the sentence that used to say "here or anywhere else" stopped being
            true when that shipped. */}
        <p className={`${PANEL} mt-4 max-w-2xl px-4 py-3 text-sm text-[var(--color-muted)]`}>
          Card numbers, security codes, and passwords are encrypted the moment you save them and{" "}
          <strong className="text-[var(--color-fg)]">never shown back to you on screen</strong>.
          You&rsquo;ll see the card brand and last four digits; to change a card, just enter the new
          one. Your cards only come back out in a file you download yourself with{" "}
          <span className="text-[var(--color-fg)]">Export to AYCD</span>, and every export is
          logged.{" "}
          <Link
            href="/privacy"
            className="underline underline-offset-2 hover:text-[var(--color-fg)]"
          >
            How this is stored
          </Link>
          .
        </p>

        <p className="mt-3 max-w-2xl text-sm text-[var(--color-muted)]">
          Need emails or accounts made? The team can make iCloud HMEs, Target accounts and Pokémon
          Center sign-ups for you —{" "}
          <a
            href="#generation-services"
            className="text-[var(--color-fg)] underline underline-offset-2 hover:text-white"
          >
            Generation services
          </a>
          .
        </p>

        <SiteSwitcher
          siteKeys={siteKeys}
          profilesBySite={Object.fromEntries(siteKeys.map((k) => [k, bySite.get(k) ?? []]))}
          loginsBySite={Object.fromEntries(siteKeys.map((k) => [k, loginsBySite.get(k) ?? []]))}
          nextNames={Object.fromEntries(siteKeys.map((k) => [k, naming.get(k)?.next ?? ""]))}
          renumbered={Object.fromEntries(siteKeys.map((k) => [k, naming.get(k)?.renumbered ?? []]))}
          logos={Object.fromEntries(siteKeys.map((k) => [k, resolveSiteLogo(k)]))}
          addressBook={addressBook}
        />

        <AddressBook
          book={addressBook}
          profiles={grouped.flatMap((g) =>
            g.profiles.map((p) => ({ id: p.id, name: p.name, siteKey: p.siteKey })),
          )}
        />

        <EmailCredentials credentials={credentials} needingPassword={needingPassword} />

        {/* Profile sites only. A profile export -- AYCD's, or Valor's -- is a file of cards
            and addresses, so a login-only retailer has nothing to import from one -- and
            offering it in the picker would take an upload and then reject it. */}
        <ImportProfiles siteKeys={profileSites} />

        <GenerationServices
          prices={genPrices}
          specials={genSpecials}
          requests={genRequests}
          mailboxes={credentials.map((c) => ({
            email: c.email,
            state: c.lastError ? "failing" : c.verifiedAt ? "working" : "unchecked",
          }))}
          staff={
            genWorker
              ? {
                  open: genOpen,
                  mine: genMine,
                  who: viewer.isServices
                    ? "You’re on the Services team"
                    : "You make the Premium Bandai accounts",
                }
              : null
          }
        />
      </main>

      <SiteFooter />
    </>
  );
}
