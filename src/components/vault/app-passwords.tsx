"use client";

import { useState, useTransition } from "react";
import type { EmailCredentialSummary } from "@/db/queries/vault";
import { count, plural, relativeTime } from "@/lib/format";
import { EMAIL_PROVIDERS, providerForEmail } from "@/lib/vault/email-providers";
import {
  deleteEmailAlias,
  deleteEmailCredential,
  saveEmailCredential,
  testOwnEmailCredential,
} from "@/lib/vault/actions";
import { Field } from "@/components/ui/field";
import { OpenRow } from "@/components/ui/open-row";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { PanelForm, SidePanel } from "@/components/ui/side-panel";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { BUTTON_PRIMARY, BUTTON_QUIET, SECTION_TITLE } from "@/components/ui/styles";
import { TestButton } from "@/components/vault/imap-test-controls";
import { UncoveredAddresses } from "@/components/vault/uncovered-addresses";

/**
 * App passwords, which read the sign-in codes retailers email out of the member's inbox.
 *
 * An app password is one the email provider makes for a single application: it isn't the member's
 * own, and they can cancel it whenever they like. That is what makes it fair to ask for, so the
 * form says so. The list carries each inbox and whether its password last worked, never the
 * password.
 *
 * FORWARDING is the other half. Ten retailer accounts whose mail all lands in one Gmail need one
 * app password between them, so an address has either a password of its own or an inbox it
 * forwards to. The ones with neither come first: they're what the member has to do here.
 */

/** Forwarded addresses listed before "Show more". */
const FORWARDED_FIRST = 8;

export function AppPasswords({
  tabs,
  credentials,
  needing,
}: {
  tabs: PageTab[];
  credentials: EmailCredentialSummary[];
  /** Addresses a retailer sends sign-in codes to, with nowhere to read them from. */
  needing: string[];
}) {
  // An inbox to edit, or an address to add one for: "" for one still to be typed.
  const [panel, setPanel] = useState<{ id: string } | { add: string } | null>(null);
  const close = () => setPanel(null);
  const editing = panel && "id" in panel ? credentials.find((c) => c.id === panel.id) : undefined;

  const add = (
    <button
      type="button"
      onClick={() => setPanel({ add: "" })}
      className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-10`}
    >
      Add app password
    </button>
  );
  const none = credentials.length === 0 && needing.length === 0;

  return (
    <>
      <PageTabs title="Profiles" tabs={tabs} action={!none && add} />

      {none ? (
        <div className="py-20 text-center">
          <p className="mb-5 text-xl font-bold tracking-tight text-white">No app passwords yet</p>
          {add}
        </div>
      ) : (
        <>
          <div className="mt-5 sm:hidden">{add}</div>

          <UncoveredAddresses
            emails={needing}
            credentials={credentials}
            onAdd={(email) => setPanel({ add: email })}
          />

          {credentials.length > 0 && (
            <section className={needing.length > 0 ? "mt-12" : "mt-5"}>
              <h2 className={needing.length > 0 ? `${SECTION_TITLE} mb-2` : "sr-only"}>
                Saved app passwords
              </h2>
              <ul>
                {credentials.map((credential) => (
                  <Inbox
                    key={credential.id}
                    credential={credential}
                    onOpen={() => setPanel({ id: credential.id })}
                  />
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {editing && (
        <SidePanel title={editing.email} onClose={close}>
          <InboxForm key={editing.id} email={editing.email} credential={editing} onDone={close} />
        </SidePanel>
      )}
      {panel && "add" in panel && (
        <SidePanel title="Add app password" onClose={close}>
          <InboxForm email={panel.add} onDone={close} />
        </SidePanel>
      )}
    </>
  );
}

/** "Not working" and "Change not live yet"; nothing at all when there's nothing to say. */
function Inbox({ credential, onOpen }: { credential: EmailCredentialSummary; onOpen: () => void }) {
  const { email, aliases, lastError, lastCheckedAt, pendingSince } = credential;
  return (
    <OpenRow
      title={
        <span title={lastCheckedAt ? `Checked ${relativeTime(lastCheckedAt)}` : undefined}>
          {email}
        </span>
      }
      detail={
        <>
          {lastError && <span className="text-[var(--color-warn)]">Not working</span>}
          {pendingSince && <span>Change not live yet</span>}
          {aliases.length > 0 && (
            <span>
              {count(aliases.length)}{" "}
              {plural(aliases.length, "address forwards", "addresses forward")} here
            </span>
          )}
        </>
      }
      end={
        <div className="max-sm:py-3">
          <TestButton email={email} action={testOwnEmailCredential} resultBelow />
        </div>
      }
      onOpen={onOpen}
    />
  );
}

/** A new app password: for an inbox that has one, for an address given, or for one to type. */
function InboxForm({
  email: start,
  credential,
  onDone,
}: {
  email: string;
  credential?: EmailCredentialSummary;
  onDone: () => void;
}) {
  const [email, setEmail] = useState(start);
  const provider = providerForEmail(email);
  const aliases = credential?.aliases ?? [];

  return (
    <PanelForm
      action={saveEmailCredential}
      onDone={onDone}
      submit={credential ? "Save changes" : "Add app password"}
      onCancel={onDone}
      remove={
        credential && {
          label: "Remove",
          question:
            aliases.length > 0
              ? `Remove ${email}? ${count(aliases.length)} ${plural(aliases.length, "address forwards", "addresses forward")} to it.`
              : `Remove ${email}?`,
          action: () => {
            const form = new FormData();
            form.set("credentialId", credential.id);
            return deleteEmailCredential(form);
          },
          onDone,
        }
      }
    >
      {credential?.lastError && (
        <p className="mb-7 text-sm break-words text-[var(--color-warn)]">
          This app password stopped working. Make a new one and enter it here. The mail server said:{" "}
          {credential.lastError}
        </p>
      )}
      <div className="flex flex-col gap-3">
        {credential ? (
          <input type="hidden" name="email" value={email} />
        ) : (
          <Field
            name="email"
            label="Email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.currentTarget.value)}
            readOnly={start !== ""}
            required
          />
        )}
        <Field
          name="appPassword"
          label={credential ? "New app password" : "App password"}
          type="password"
          placeholder={credential ? "•••••••• saved" : undefined}
          required
          autoFocus={start !== ""}
        />
        <p className="text-sm text-[var(--color-muted)]">
          An app password isn&rsquo;t your email password. We use it to read the sign-in codes and
          order updates retailers email you.
        </p>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {provider ? (
            <SetupLink href={provider.setupUrl}>
              How to get {/^[aeiou]/i.test(provider.label) ? "an" : "a"} {provider.label} app
              password
            </SetupLink>
          ) : (
            <>
              <span className="text-[var(--color-muted)]">How to get one from</span>
              {EMAIL_PROVIDERS.map((one) => (
                <SetupLink key={one.key} href={one.setupUrl}>
                  {one.label}
                </SetupLink>
              ))}
            </>
          )}
        </p>
        {provider?.caveat && <p className="text-sm text-[var(--color-warn)]">{provider.caveat}</p>}
      </div>

      {aliases.length > 0 && (
        <section className="mt-7">
          <h3 className="mb-1 text-base font-semibold text-white">Forwards here</h3>
          <ShowMoreList
            rows={aliases.map((alias) => (
              <Forwarded key={alias.id} alias={alias} />
            ))}
            first={FORWARDED_FIRST}
            step={aliases.length}
            label={`Show all ${count(aliases.length)}`}
          />
        </section>
      )}
    </PanelForm>
  );
}

function SetupLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      // The padding makes it a thumb's size without spreading the lines apart.
      className="-my-3 py-3 underline decoration-[var(--color-edge-strong)] underline-offset-2 transition-colors hover:text-white"
    >
      {children}
    </a>
  );
}

function Forwarded({ alias }: { alias: { id: string; email: string } }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <li className="flex min-h-11 items-center gap-4 text-sm sm:min-h-9">
      <span className="min-w-0 flex-1 truncate">{alias.email}</span>
      {error && <span className="text-xs text-[var(--color-warn)]">{error}</span>}
      <button
        type="button"
        disabled={pending}
        aria-label={`Stop forwarding ${alias.email}`}
        onClick={() =>
          start(async () => {
            const form = new FormData();
            form.set("aliasId", alias.id);
            const result = await deleteEmailAlias(form);
            setError(result.ok ? null : result.error);
          })
        }
        className={`${BUTTON_QUIET} min-h-11 sm:min-h-9`}
      >
        {pending ? "Removing…" : "Remove"}
      </button>
    </li>
  );
}
