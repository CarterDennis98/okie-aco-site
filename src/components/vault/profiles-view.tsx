"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import type {
  VaultLoginSummary,
  VaultProfileDetail,
  VaultProfileSummary,
} from "@/db/queries/vault";
import {
  siteProfilesPerAccount,
  siteStyle,
  siteTakesRaffleLogins,
  siteUsesAccounts,
  siteUsesProfiles,
} from "@/lib/sites";
import {
  deleteProfiles,
  deleteRaffleLogins,
  setLoginActive,
  setProfileActive,
  setProfilesActive,
  setRaffleLoginsActive,
} from "@/lib/vault/actions";
import type { AddressBook } from "@/lib/vault/address-book";
import {
  backupFrom,
  byUrgency,
  loginStatuses,
  needsFixing,
  profileStatuses,
} from "@/lib/vault/profile-status";
import { movedSection, NEEDS_FIXING, profilesHref } from "@/lib/vault/profile-tabs";
import { SiteLogo } from "@/components/site-logo";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { SidePanel } from "@/components/ui/side-panel";
import {
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  COUNT_WARN,
  SECTION_TITLE,
  TILE,
  TILE_LOGO,
  TILE_OFF,
  TILE_ON,
} from "@/components/ui/styles";
import { ExportProfiles } from "@/components/vault/export-profiles";
import { ImportProfiles } from "@/components/vault/import-profiles";
import { LoginForm } from "@/components/vault/login-form";
import { ProfileArranger } from "@/components/vault/profile-arranger";
import {
  ListHeader,
  ProfileList,
  SelectionActions,
  type ListRow,
} from "@/components/vault/profile-list";
import {
  AddProfilePanel,
  CopyProfilePanel,
  EditProfilePanel,
  isUnfinished,
  LoginPanel,
} from "@/components/vault/profile-panels";
import { RafflePaste } from "@/components/vault/raffle-paste";

/**
 * The Profiles tab: one retailer's profiles at a time, or every profile that needs its owner,
 * whatever the retailer. A row opens its panel; everything else on the page is about the list.
 *
 * Which list is showing is in the address (`?site=`), changed without a round trip: every
 * retailer's rows are here already.
 *
 * Only retailers the member has something on get a logo here. Adding a profile offers them all.
 */

type Panel =
  | { kind: "add" | "import" }
  | { kind: "profile"; id: string }
  | { kind: "copy"; from: VaultProfileDetail }
  | { kind: "login"; id: string }
  | { kind: "raffle" | "raffles" | "reorder"; siteKey: string };

/** `ids` as the repeated field a bulk action reads, with whatever else it takes. */
function idForm(name: string, ids: string[], fields: Record<string, string> = {}): FormData {
  const form = new FormData();
  for (const id of ids) form.append(name, id);
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

export function ProfilesView({
  tabs,
  siteKeys,
  profilesBySite,
  loginsBySite,
  renumbered,
  logos,
  addressBook,
}: {
  tabs: PageTab[];
  /** Every retailer a profile can be added on. */
  siteKeys: string[];
  profilesBySite: Record<string, VaultProfileSummary[]>;
  loginsBySite: Record<string, VaultLoginSummary[]>;
  /** The name each position takes when the member reorders, per retailer. */
  renumbered: Record<string, string[]>;
  logos: Record<string, string | null>;
  addressBook: AddressBook;
}) {
  const asked = useSearchParams().get("site");
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);

  // A link from before the tabs, to a section that has one now.
  const router = useRouter();
  useEffect(() => {
    const moved = movedSection(window.location.hash);
    if (moved) router.replace(moved);
  }, [router]);

  const profilesOn = (key: string) => profilesBySite[key] ?? [];
  const loginsOn = (key: string) => loginsBySite[key] ?? [];
  const size = (key: string) => profilesOn(key).length + loginsOn(key).length;
  // The one they use most comes first, and is the one that opens.
  const used = Object.keys(logos)
    .filter((key) => size(key) > 0 || key === asked)
    .sort((a, b) => size(b) - size(a) || a.localeCompare(b));

  const all = Object.values(profilesBySite).flat();
  const logins = Object.values(loginsBySite).flat();
  const toFix = [
    ...all.filter(needsFixing).sort(byUrgency),
    // Raffle-only ones have nothing to fix but an app password, which has its own tab.
    ...logins.filter(isUnfinished),
  ];

  const fixing = asked === NEEDS_FIXING;
  const site = fixing ? null : (used.find((key) => key === asked) ?? used[0] ?? null);
  const show = (key: string) => window.history.replaceState(null, "", profilesHref({ site: key }));

  const add = (
    <button
      type="button"
      onClick={() => setPanel({ kind: "add" })}
      className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-10`}
    >
      Add profile
    </button>
  );
  const shared = { logos, profilesBySite, addressBook, onClose: close };
  const opened =
    panel?.kind === "profile"
      ? all.find((profile) => profile.id === panel.id)
      : panel?.kind === "login"
        ? logins.find((login) => login.id === panel.id)
        : undefined;
  const list = {
    logos,
    openId: panel && "id" in panel ? panel.id : null,
    onProfile: (id: string) => setPanel({ kind: "profile", id }),
    onLogin: (id: string) => setPanel({ kind: "login", id }),
  };

  return (
    <>
      <PageTabs title="Profiles" tabs={tabs} action={used.length > 0 && add} />

      {used.length === 0 ? (
        <div className="py-20 text-center">
          <p className="mb-5 text-xl font-bold tracking-tight text-white">No profiles yet</p>
          {add}
        </div>
      ) : (
        // From `lg` the retailers and the list's tools share the first row. Below that the tools
        // follow the list, which is where they are in the markup.
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-x-6 lg:grid-cols-[minmax(0,1fr)_auto]">
          <div
            role="group"
            aria-label="Show"
            className="-mx-5 mt-5 flex gap-2 overflow-x-auto px-5 py-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0"
          >
            {used.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={key === site}
                onClick={() => show(key)}
                className={`${TILE} ${key === site ? TILE_ON : TILE_OFF}`}
              >
                <SiteLogo site={key} logo={logos[key]} height={TILE_LOGO} />
              </button>
            ))}
            {/* Kept while it's open even once it empties, so fixing the last one doesn't move the
                member to another list. */}
            {(toFix.length > 0 || fixing) && (
              <button
                type="button"
                aria-pressed={fixing}
                onClick={() => show(NEEDS_FIXING)}
                className={`${TILE} ${fixing ? TILE_ON : TILE_OFF}`}
              >
                Needs fixing
                {toFix.length > 0 && <span className={COUNT_WARN}>{toFix.length}</span>}
              </button>
            )}
          </div>

          <div className="mt-5 flex items-center justify-between gap-4 sm:mt-0 lg:col-span-2">
            <h2 className={`${SECTION_TITLE} sm:sr-only`}>
              {site ? siteStyle(site).label : "Needs fixing"}
            </h2>
            <div className="sm:hidden">{add}</div>
          </div>

          {site ? (
            <SiteProfiles
              key={site}
              siteKey={site}
              profiles={profilesOn(site)}
              logins={loginsOn(site)}
              onReorder={() => setPanel({ kind: "reorder", siteKey: site })}
              onImport={() => setPanel({ kind: "import" })}
              onRaffle={(kind) => setPanel({ kind, siteKey: site })}
              {...list}
            />
          ) : (
            <ToFix rows={toFix} {...list} />
          )}
        </div>
      )}

      {panel?.kind === "add" && (
        <AddProfilePanel
          site={site}
          siteKeys={siteKeys}
          onAdded={(key) => {
            close();
            show(key);
          }}
          {...shared}
        />
      )}
      {panel?.kind === "import" && (
        <SidePanel title="Import profiles" onClose={close}>
          <ImportProfiles
            site={site}
            siteKeys={siteKeys.filter((key) => siteUsesProfiles(key))}
            logos={logos}
            onDone={close}
          />
        </SidePanel>
      )}
      {panel?.kind === "reorder" && (
        <SidePanel
          title="Reorder profiles"
          lead={<SiteLogo site={panel.siteKey} logo={logos[panel.siteKey]} height={24} />}
          onClose={close}
        >
          <ProfileArranger
            siteKey={panel.siteKey}
            profiles={profilesOn(panel.siteKey)}
            renumbered={renumbered[panel.siteKey] ?? []}
            onDone={close}
          />
        </SidePanel>
      )}
      {opened &&
        ("cardLabel" in opened ? (
          <EditProfilePanel
            key={opened.id}
            profile={opened}
            onCopy={(from) => setPanel({ kind: "copy", from })}
            {...shared}
          />
        ) : (
          <LoginPanel key={opened.id} login={opened} {...shared} />
        ))}
      {panel?.kind === "copy" && <CopyProfilePanel from={panel.from} {...shared} />}
      {(panel?.kind === "raffle" || panel?.kind === "raffles") && (
        <SidePanel
          title={panel.kind === "raffle" ? "Add a raffle-only profile" : "Add raffle-only profiles"}
          lead={<SiteLogo site={panel.siteKey} logo={logos[panel.siteKey]} height={24} />}
          onClose={close}
        >
          {panel.kind === "raffle" ? (
            <LoginForm siteKey={panel.siteKey} raffleOnly onDone={close} />
          ) : (
            <RafflePaste siteKey={panel.siteKey} onDone={close} />
          )}
        </SidePanel>
      )}
    </>
  );
}

function profileRow(profile: VaultProfileSummary): ListRow {
  return {
    id: profile.id,
    title: profile.name,
    active: profile.active,
    email: profile.email,
    card: profile.cardLabel,
    place: `${profile.shipCity}, ${profile.shipState}`,
    checkouts: profile.activity?.checkedOut,
    statuses: profileStatuses(profile),
    onSwitch: (active) =>
      setProfileActive(idForm("profileId", [profile.id], { active: String(active) })),
    selectable: true,
  };
}

function loginRow(login: VaultLoginSummary): ListRow {
  const unfinished = isUnfinished(login);
  return {
    id: login.id,
    title: login.email,
    active: login.active,
    statuses: loginStatuses(login, unfinished),
    // One that can't check out yet has nothing to switch.
    onSwitch: unfinished
      ? undefined
      : (active) =>
          setLoginActive(
            idForm("loginId", [login.id], {
              siteKey: login.siteKey,
              active: String(active),
              ...(login.raffleOnly ? { raffleOnly: "true" } : {}),
            }),
          ),
    selectable: login.raffleOnly,
  };
}

type ListProps = {
  logos: Record<string, string | null>;
  openId: string | null;
  onProfile: (id: string) => void;
  onLogin: (id: string) => void;
};

/** What's ticked, a refusal to show, and whether a phone is showing the checkboxes. */
function useList() {
  const [ids, set] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  return { selection: { ids, set }, error, setError, selecting, setSelecting };
}

function ErrorLine({ error }: { error: string | null }) {
  return (
    error && (
      <p role="alert" className="mt-4 text-sm text-[var(--color-warn)]">
        {error}
      </p>
    )
  );
}

/** Below `lg`, where the checkboxes are asked for. */
function SelectButton({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9 lg:hidden`}
    >
      {on ? "Done" : "Select"}
    </button>
  );
}

const profileActions = {
  onSwitch: (ids: string[], active: boolean) =>
    setProfilesActive(idForm("profileId", ids, { active: String(active) })),
  onRemove: (ids: string[]) => deleteProfiles(idForm("profileId", ids)),
};

function SiteProfiles({
  siteKey,
  profiles,
  logins,
  onReorder,
  onImport,
  onRaffle,
  openId,
  onProfile,
  onLogin,
}: ListProps & {
  siteKey: string;
  profiles: VaultProfileSummary[];
  logins: VaultLoginSummary[];
  onReorder: () => void;
  onImport: () => void;
  onRaffle: (kind: "raffle" | "raffles") => void;
}) {
  const { selection, error, setError, selecting, setSelecting } = useList();
  const style = siteStyle(siteKey);
  // Logins still to be finished come first: the member believes they're signed up, and they
  // aren't. On a login-only retailer the logins are the whole list.
  const first = logins.filter((login) => !login.raffleOnly);
  const raffleOnly = logins.filter((login) => login.raffleOnly);
  const rows = [...first.map(loginRow), ...profiles.map(profileRow)];
  const backup = backupFrom(profiles, style.profileSoftCap);
  const isLogin = new Set(first.map((login) => login.id));

  return (
    <>
      <div className="min-w-0 lg:col-span-2">
        <ErrorLine error={error} />
        {rows.length === 0 ? (
          <p className="py-14 text-center text-sm text-[var(--color-muted)]">
            No {style.label} profiles yet
          </p>
        ) : (
          <ProfileList
            head={
              <ListHeader
                rows={rows}
                emailLabel={siteUsesAccounts(siteKey) ? "Account email" : "Email"}
                selection={selection}
                selecting={selecting}
                actions={
                  <SelectionActions
                    rows={rows}
                    selection={selection}
                    noun="profile"
                    alongWith={
                      siteUsesAccounts(siteKey) && siteProfilesPerAccount(siteKey) === 1
                        ? " and their logins"
                        : ""
                    }
                    onError={setError}
                    {...profileActions}
                  />
                }
              />
            }
            rows={rows}
            noun="profiles"
            breakAt={backup === null ? null : backup + first.length}
            breakTitle="On the backup bot"
            openId={openId}
            onOpen={(id) => (isLogin.has(id) ? onLogin(id) : onProfile(id))}
            onError={setError}
            selection={selection}
            selecting={selecting}
          />
        )}
      </div>

      <div className="mt-5 flex flex-wrap gap-2 lg:col-start-2 lg:row-start-1">
        {profiles.length > 0 && <SelectButton on={selecting} onChange={setSelecting} />}
        {/* Nothing to arrange with one. */}
        {profiles.length > 1 && (
          <button
            type="button"
            onClick={onReorder}
            className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
          >
            Reorder
          </button>
        )}
        {siteUsesProfiles(siteKey) && (
          <button
            type="button"
            onClick={onImport}
            className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
          >
            Import
          </button>
        )}
        {profiles.length > 0 && <ExportProfiles siteKey={siteKey} count={profiles.length} />}
      </div>

      {siteTakesRaffleLogins(siteKey) && (profiles.length > 0 || raffleOnly.length > 0) && (
        <RaffleOnly
          siteKey={siteKey}
          logins={raffleOnly}
          canAdd={profiles.length > 0}
          onAdd={onRaffle}
          openId={openId}
          onOpen={onLogin}
        />
      )}
    </>
  );
}

/**
 * Accounts entered in the retailer's raffles and nothing else (VaultAccount.raffleOnly).
 *
 * A win on one is checked out with the address and card from one of the member's full profiles,
 * so adding one takes a full profile, and a member who removed their last is told.
 */
function RaffleOnly({
  siteKey,
  logins,
  canAdd,
  onAdd,
  openId,
  onOpen,
}: {
  siteKey: string;
  logins: VaultLoginSummary[];
  canAdd: boolean;
  onAdd: (kind: "raffle" | "raffles") => void;
  openId: string | null;
  onOpen: (id: string) => void;
}) {
  const { selection, error, setError, selecting, setSelecting } = useList();
  const rows = logins.map(loginRow);
  const button = `${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`;
  const ticked = selection.ids.size;

  return (
    <section className="mt-12 min-w-0 lg:col-span-2">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h2
          data-tip="Entered in raffles, never run for products. A win is checked out with one of your full profiles."
          className={SECTION_TITLE}
        >
          Raffle only
        </h2>
        {ticked > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            {ticked < rows.length && (
              <button
                type="button"
                onClick={() => selection.set(new Set(rows.map((row) => row.id)))}
                className={button}
              >
                Select all {rows.length.toLocaleString("en-US")}
              </button>
            )}
            <SelectionActions
              rows={rows}
              selection={selection}
              noun="raffle-only profile"
              onError={setError}
              onSwitch={(ids, active) =>
                setRaffleLoginsActive(idForm("loginId", ids, { active: String(active) }))
              }
              onRemove={(ids) => deleteRaffleLogins(idForm("loginId", ids))}
            />
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {rows.length > 0 && <SelectButton on={selecting} onChange={setSelecting} />}
            {canAdd && (
              <>
                <button type="button" onClick={() => onAdd("raffles")} className={button}>
                  Add several
                </button>
                <button type="button" onClick={() => onAdd("raffle")} className={button}>
                  Add one
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {!canAdd && (
        <p className="mt-1 text-sm text-[var(--color-warn)]">
          If one of these wins, we can&rsquo;t check it out until you add a full{" "}
          {siteStyle(siteKey).label} profile.
        </p>
      )}
      <ErrorLine error={error} />
      <ProfileList
        rows={rows}
        noun="raffle-only profiles"
        openId={openId}
        onOpen={onOpen}
        onError={setError}
        selection={selection}
        selecting={selecting}
      />
    </section>
  );
}

/** 18px tall, or as tall as a wide logo can be inside its 32px. */
function rowLogoHeight(site: string): number {
  const { width, height } = siteStyle(site);
  return Math.min(18, Math.floor((32 * height) / width));
}

function ToFix({
  rows: list,
  logos,
  openId,
  onProfile,
  onLogin,
}: ListProps & { rows: (VaultProfileSummary | VaultLoginSummary)[] }) {
  const { selection, error, setError, selecting, setSelecting } = useList();
  if (list.length === 0) {
    return (
      <p className="py-14 text-center text-sm text-[var(--color-muted)] lg:col-span-2">
        Nothing needs fixing
      </p>
    );
  }

  const rows = list.map((item) => ({
    ...("cardLabel" in item ? profileRow(item) : loginRow(item)),
    logo: (
      <span className="flex w-8 shrink-0 justify-center">
        <SiteLogo
          site={item.siteKey}
          logo={logos[item.siteKey] ?? null}
          height={rowLogoHeight(item.siteKey)}
        />
      </span>
    ),
  }));

  return (
    <div className="min-w-0 lg:col-span-2">
      <ErrorLine error={error} />
      <ProfileList
        head={
          <ListHeader
            rows={rows}
            emailLabel="Email"
            selection={selection}
            selecting={selecting}
            actions={
              <SelectionActions
                rows={rows}
                selection={selection}
                noun="profile"
                onError={setError}
                {...profileActions}
              />
            }
          />
        }
        rows={rows}
        noun="profiles"
        openId={openId}
        onOpen={(id) => {
          const item = list.find((one) => one.id === id);
          if (item) ("cardLabel" in item ? onProfile : onLogin)(id);
        }}
        onError={setError}
        selection={selection}
        selecting={selecting}
      />
      {rows.some((row) => row.selectable) && (
        <div className="mt-5">
          <SelectButton on={selecting} onChange={setSelecting} />
        </div>
      )}
    </div>
  );
}
