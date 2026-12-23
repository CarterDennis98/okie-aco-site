"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import type {
  VaultLoginSummary,
  VaultProfileDetail,
  VaultProfileSummary,
} from "@/db/queries/vault";
import { siteProfilesPerAccount, siteStyle, siteUsesAccounts, siteUsesProfiles } from "@/lib/sites";
import {
  deleteLogin,
  deleteProfiles,
  loadProfileForEdit,
  revealOwnAppPassword,
} from "@/lib/vault/actions";
import type { AddressBook } from "@/lib/vault/address-book";
import { loginStatuses, profileStatuses, type RowStatus } from "@/lib/vault/profile-status";
import { SiteLogo } from "@/components/site-logo";
import { Chevron } from "@/components/ui/chevron";
import { PanelBody, SidePanel, useLeavePanel } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE_SM } from "@/components/ui/styles";
import { LoginForm } from "@/components/vault/login-form";
import { ProfileHistory } from "@/components/vault/profile-activity";
import { ProfileForm } from "@/components/vault/profile-form";
import { RevealAppPassword } from "@/components/vault/reveal-app-password";
import { RetailerPicker } from "@/components/vault/retailer-picker";

/** What opens beside the profile list: one profile, one login, or a new one. */

type Shared = {
  logos: Record<string, string | null>;
  /** Their profiles on each retailer, for a form's siblings. */
  profilesBySite: Record<string, VaultProfileSummary[]>;
  addressBook: AddressBook;
  onClose: () => void;
};

/** Everything a row's status says, in full, with the way to fix what isn't fixed here. */
function StatusLines({ statuses }: { statuses: RowStatus[] }) {
  if (statuses.length === 0) return null;
  return (
    <ul className="mb-7 flex flex-col gap-2 text-sm break-words">
      {statuses.map((status) => (
        <li
          key={status.text}
          className={status.problem ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}
        >
          {status.detail}{" "}
          {status.fix && (
            <Link href={status.fix.href} className="font-semibold underline underline-offset-2">
              {status.fix.text}
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}

function AppPassword({
  siteKey,
  email,
  mailbox,
}: Pick<VaultLoginSummary, "siteKey" | "email" | "mailbox">) {
  // With none on file the panel says so at the top, with where to add one.
  if (mailbox === null || siteStyle(siteKey).usesEmailCodes === false) return null;
  return <RevealAppPassword email={email} mailbox={mailbox} action={revealOwnAppPassword} />;
}

export function EditProfilePanel({
  profile,
  onCopy,
  logos,
  profilesBySite,
  addressBook,
  onClose,
}: Shared & {
  profile: VaultProfileSummary;
  /** Put another card on this profile's account. */
  onCopy: (from: VaultProfileDetail) => void;
}) {
  const { id, siteKey, name } = profile;
  // Fetched when it's opened: the list holds only what it shows. Null once it's gone.
  const [detail, setDetail] = useState<VaultProfileDetail | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    loadProfileForEdit(id).then(
      (result) => current && setDetail(result),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [id]);

  const others = (profilesBySite[siteKey] ?? []).filter((p) => p.id !== id);
  const onAccount = others.filter((p) => p.email === profile.email).length + 1;
  const statuses = <StatusLines statuses={profileStatuses(profile)} />;

  return (
    <SidePanel
      title={name}
      lead={<SiteLogo site={siteKey} logo={logos[siteKey] ?? null} height={24} />}
      onClose={onClose}
    >
      {!detail ? (
        <PanelBody>
          {statuses}
          {failed ? (
            <p role="alert" className="text-sm">
              Couldn&rsquo;t load this profile. Close it and try again.
            </p>
          ) : detail === null ? (
            <p role="alert" className="text-sm">
              This profile has been removed. Reload the page.
            </p>
          ) : (
            <FormSkeleton />
          )}
        </PanelBody>
      ) : (
        <ProfileForm
          key={detail.id}
          siteKey={siteKey}
          profile={detail}
          siblings={others}
          addressBook={addressBook}
          before={statuses}
          account={
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <AppPassword siteKey={siteKey} email={profile.email} mailbox={profile.mailbox} />
              {onAccount < siteProfilesPerAccount(siteKey) && (
                <AddAnotherCard onClick={() => onCopy(detail)} />
              )}
            </div>
          }
          after={profile.activity && <CheckoutHistory profile={profile} />}
          remove={{
            label: "Remove profile",
            question:
              onAccount > 1 || !siteUsesAccounts(siteKey)
                ? `Remove ${name}?`
                : `Remove ${name} and its ${siteStyle(siteKey).label} login?`,
            action: () => {
              const form = new FormData();
              form.set("profileId", id);
              return deleteProfiles(form);
            },
            onDone: onClose,
          }}
          onDone={onClose}
        />
      )}
    </SidePanel>
  );
}

function AddAnotherCard({ onClick }: { onClick: () => void }) {
  const leave = useLeavePanel();
  return (
    <button
      type="button"
      onClick={() => leave(onClick)}
      className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-0`}
    >
      Add another card to this account
    </button>
  );
}

function CheckoutHistory({ profile }: { profile: VaultProfileSummary }) {
  // Loaded when it's first opened.
  const [opened, setOpened] = useState(false);
  return (
    <details className="group mt-7" onToggle={() => setOpened(true)}>
      <summary className="flex min-h-11 list-none items-center justify-between rounded-control text-base font-semibold text-white">
        Checkout history
        <Chevron className="text-[var(--color-muted)] transition-transform group-open:rotate-90" />
      </summary>
      {opened && <ProfileHistory profileId={profile.id} activity={profile.activity!} />}
    </details>
  );
}

/** The form's shape while its profile loads. */
function FormSkeleton() {
  const field = "h-10 rounded-control bg-[var(--color-elevated)]";
  const group = (rows: number, wide = false) => (
    <div className="mt-7 flex flex-col gap-3 first:mt-0">
      <div className="h-5 w-32 rounded-control bg-[var(--color-elevated)]" />
      {Array.from({ length: rows }, (_, i) =>
        wide ? (
          <div key={i} className={`${field} mt-5`} />
        ) : (
          <div key={i} className="mt-5 grid grid-cols-2 gap-3">
            <div className={field} />
            <div className={field} />
          </div>
        ),
      )}
    </div>
  );
  return (
    <div role="status" aria-label="Loading">
      {group(2, true)}
      {group(1)}
      {group(3)}
    </div>
  );
}

/** A second card on an account that can take several: everything copied but the card. */
export function CopyProfilePanel({
  from,
  logos,
  profilesBySite,
  addressBook,
  onClose,
}: Shared & { from: VaultProfileDetail }) {
  return (
    <SidePanel
      title={`Add a card to ${from.email}`}
      lead={<SiteLogo site={from.siteKey} logo={logos[from.siteKey] ?? null} height={24} />}
      onClose={onClose}
    >
      <ProfileForm
        key={from.id}
        siteKey={from.siteKey}
        template={from}
        siblings={profilesBySite[from.siteKey] ?? []}
        addressBook={addressBook}
        onDone={onClose}
      />
    </SidePanel>
  );
}

export function AddProfilePanel({
  site: startSite,
  siteKeys,
  onAdded,
  logos,
  profilesBySite,
  addressBook,
  onClose,
}: Shared & {
  /** The retailer they were looking at, if one. */
  site: string | null;
  siteKeys: string[];
  onAdded: (siteKey: string) => void;
}) {
  const [site, setSite] = useState(startSite);
  const picker = (
    <RetailerPicker siteKeys={siteKeys} logos={logos} value={site} onChange={setSite} />
  );
  // The whole form belongs to its retailer: another one starts it over.
  const form = (siteKey: string): ReactNode => {
    const done = () => onAdded(siteKey);
    if (!siteUsesProfiles(siteKey)) {
      return (
        <LoginForm
          key={siteKey}
          siteKey={siteKey}
          before={picker}
          onDone={done}
          onCancel={onClose}
        />
      );
    }
    const advice = siteStyle(siteKey).accountAdvice;
    return (
      <ProfileForm
        key={siteKey}
        siteKey={siteKey}
        siblings={profilesBySite[siteKey] ?? []}
        addressBook={addressBook}
        before={
          <>
            {picker}
            {advice && <p className="mb-7 text-sm text-[var(--color-muted)]">{advice}</p>}
          </>
        }
        onDone={done}
        onCancel={onClose}
      />
    );
  };

  return (
    <SidePanel title="Add profile" onClose={onClose}>
      {site ? form(site) : <PanelBody>{picker}</PanelBody>}
    </SidePanel>
  );
}

/** A login with no profile: a raffle-only one to edit, or one to finish with an address and card. */
export function LoginPanel({
  login,
  logos,
  profilesBySite,
  addressBook,
  onClose,
}: Shared & { login: VaultLoginSummary }) {
  const { siteKey, email } = login;
  const unfinished = isUnfinished(login);
  const remove = {
    label: login.raffleOnly ? "Remove profile" : "Remove login",
    question: `Remove ${email}?`,
    action: () => {
      const form = new FormData();
      form.set("siteKey", siteKey);
      form.set("loginId", login.id);
      if (login.raffleOnly) form.set("raffleOnly", "true");
      return deleteLogin(form);
    },
    onDone: onClose,
  };
  const before = <StatusLines statuses={loginStatuses(login, unfinished)} />;

  return (
    <SidePanel
      title={email}
      lead={<SiteLogo site={siteKey} logo={logos[siteKey] ?? null} height={24} />}
      onClose={onClose}
    >
      {unfinished ? (
        <ProfileForm
          key={login.id}
          siteKey={siteKey}
          login={login}
          siblings={profilesBySite[siteKey] ?? []}
          addressBook={addressBook}
          before={before}
          remove={remove}
          onDone={onClose}
        />
      ) : (
        <LoginForm
          key={login.id}
          siteKey={siteKey}
          login={login}
          before={before}
          after={<AppPassword siteKey={siteKey} email={email} mailbox={login.mailbox} />}
          remove={remove}
          onDone={onClose}
        />
      )}
    </SidePanel>
  );
}

/** A login that has to have an address and a card before it can check out. */
export const isUnfinished = (login: VaultLoginSummary) =>
  siteUsesProfiles(login.siteKey) && !login.raffleOnly;
