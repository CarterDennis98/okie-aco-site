"use client";

import { useActionState, useState } from "react";
import type { EmailCredentialSummary } from "@/db/queries/vault";
import { relativeTime } from "@/lib/format";
import { EMAIL_PROVIDERS } from "@/lib/vault/email-providers";
import {
  deleteEmailAlias,
  deleteEmailCredential,
  saveEmailCredential,
  testOwnEmailCredential,
  type ActionResult,
} from "@/lib/vault/actions";
import { keepFields } from "@/components/ui/keep-fields";
import { LeadDot, Status } from "@/components/ui/status";
import {
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  FIELD,
  LABEL,
  PANEL,
  SECTION_BAR,
  SECTION_TITLE,
} from "@/components/ui/styles";
import { TestButton } from "@/components/vault/imap-test-controls";
import { PasswordInput } from "@/components/vault/password-input";
import { UncoveredAddresses } from "@/components/vault/uncovered-addresses";

/**
 * Email app passwords, for reading checkout verification codes over IMAP.
 *
 * An app password is a provider-issued, revocable credential scoped to one application
 * — not the member's real password. That distinction is the whole reason this is
 * acceptable to ask for, so the copy says it plainly rather than burying it.
 *
 * The stored password is shown only through an explicit, audited reveal; the list itself
 * carries the address and whether it last worked, never the value.
 *
 * FORWARDING is the second half of this section. Ten retailer accounts whose mail all
 * lands in one Gmail need one app password between them, so an address can either hold a
 * password of its own or point at the mailbox it forwards into. The list below shows
 * both, because "why does that address have no password" is otherwise a mystery. Addresses
 * not yet covered either way are listed under it, where they can be forwarded one at a time
 * or hundreds at once (see uncovered-addresses.tsx).
 */

const field = `${FIELD} w-full`;
/** A button's touch height: 44px on a phone, its own from `sm` up. */
const touch = "inline-flex min-h-11 items-center sm:min-h-0";

function AppPasswordGuide() {
  return (
    <details className={`${PANEL} group mt-3 p-4`}>
      <summary className="inline-flex min-h-11 list-none items-center gap-1.5 rounded-control text-sm font-medium text-[var(--color-fg)] sm:min-h-0">
        <span aria-hidden className="transition-transform group-open:rotate-90">
          ›
        </span>
        How do I get an app password?
      </summary>

      <div className="mt-3 flex flex-col gap-3 text-sm text-[var(--color-muted)]">
        <p>
          An app password is a one-off code your email provider generates for a single application.
          It is <strong className="text-[var(--color-fg)]">not</strong> your real password, it only
          works for mail access, and you can revoke it at any time without changing anything else
          about your account.
        </p>
        <ul className="flex flex-col gap-2">
          {EMAIL_PROVIDERS.map((provider) => (
            <li
              key={provider.key}
              className="rounded-panel border border-[var(--color-edge)] px-3 py-2"
            >
              {/* Underlined in the controls' grey, brightening on hover. It used to turn red,
                  and red is the primary button's colour. */}
              <a
                href={provider.setupUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--color-fg)] underline decoration-[var(--color-edge-strong)] underline-offset-2 transition-colors hover:text-white hover:decoration-[var(--color-fg)] sm:min-h-0"
              >
                {provider.label} app passwords ↗
              </a>
              <p className="mt-0.5 text-xs">
                {provider.domains.join(", ")}
                {provider.caveat && (
                  <span className="ml-1 text-[var(--color-warn)]">· {provider.caveat}</span>
                )}
              </p>
            </li>
          ))}
        </ul>

        {/* This used to say a custom domain could not be used at all, which was wrong for
            most of them: a work domain is nearly always Google Workspace or Microsoft 365,
            and we now check who actually handles its mail rather than guessing from the
            name. The forwarding route stays, for the ones that really aren't. */}
        <p className="text-xs">
          Using a work address or your own domain? Add it here anyway. Most are hosted on one of the
          providers above — we check who handles the domain&rsquo;s mail and use their app password.
          If yours isn&rsquo;t one of them, we&rsquo;ll say so; set it to forward into one of the
          inboxes above, add that inbox here, then point the address at it with &ldquo;Forwards
          to&rdquo;.
        </p>
      </div>
    </details>
  );
}

function RemoveCredential({ id }: { id: string }) {
  const [state, formAction, pending] = useActionState(
    async (_previous: ActionResult | null, formData: FormData) => deleteEmailCredential(formData),
    null,
  );

  return (
    // `contents` so the button itself is the flex child. Wrapped in a form element it
    // formed its own block box and sat on a different line from the plain button beside
    // it, which is what made "Replace" and "Remove" look misaligned.
    <form action={formAction} className="contents">
      <input type="hidden" name="credentialId" value={id} />
      <button
        type="submit"
        disabled={pending}
        title={state && !state.ok ? state.error : undefined}
        className={`${BUTTON_QUIET} ${touch}`}
      >
        Remove
      </button>
    </form>
  );
}

function RemoveAlias({ id, alias }: { id: string; alias: string }) {
  const [state, formAction, pending] = useActionState(
    async (_previous: ActionResult | null, formData: FormData) => deleteEmailAlias(formData),
    null,
  );

  return (
    <form action={formAction} className="contents">
      <input type="hidden" name="aliasId" value={id} />
      {/* The glyph is 8px wide; the button is not. A negative margin keeps the tag its
          original size while the hit area extends past it, which is the difference
          between "tap the ×" working on a phone and not. */}
      <button
        type="submit"
        disabled={pending}
        aria-label={`Stop forwarding ${alias}`}
        title={state && !state.ok ? state.error : "No longer forwards here"}
        className="-my-2 -mr-1.5 inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-control text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)] disabled:opacity-60"
      >
        ×
      </button>
    </form>
  );
}

/**
 * The addresses forwarding into one mailbox.
 *
 * Capped at VISIBLE_ALIASES because a member who routes twenty retailer accounts through
 * one Gmail turned this row into a wall of chips taller than the rest of the section.
 * The rest are one click away rather than hidden.
 *
 * Each is a 4px tag holding its own ×, not a pill: the style guide keeps pills for switches
 * and counts.
 */
const VISIBLE_ALIASES = 5;

function AliasChips({ aliases }: { aliases: { id: string; email: string }[] }) {
  const [expanded, setExpanded] = useState(false);
  if (aliases.length === 0) return null;

  const shown = expanded ? aliases : aliases.slice(0, VISIBLE_ALIASES);
  const hidden = aliases.length - shown.length;

  return (
    <ul className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {shown.map((alias) => (
        // max-w-full and a truncating address: these are single unbreakable tokens, and a
        // long one sized this tag wider than a phone screen -- which, on a flex-item
        // <main>, took the whole page's layout with it.
        <li
          key={alias.id}
          className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-control bg-[var(--color-elevated)] py-1 pr-1.5 pl-2 text-xs leading-none text-[var(--color-muted)]"
        >
          <span aria-hidden>↳</span>
          <span className="min-w-0 truncate text-[var(--color-fg)]">{alias.email}</span>
          <RemoveAlias id={alias.id} alias={alias.email} />
        </li>
      ))}
      {(hidden > 0 || expanded) && (
        <li>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className={`${BUTTON_QUIET} ${touch} px-2 py-1 underline underline-offset-2`}
          >
            {expanded ? "Show fewer" : `Show ${hidden} more`}
          </button>
        </li>
      )}
    </ul>
  );
}

export function EmailCredentials({
  credentials,
  needingPassword,
}: {
  credentials: EmailCredentialSummary[];
  needingPassword: string[];
}) {
  const [adding, setAdding] = useState<string | null>(null);
  const pendingCount = credentials.filter((c) => c.pendingSince !== null).length;

  const [state, formAction, pending] = useActionState(
    async (_previous: ActionResult | null, formData: FormData) => {
      const result = await saveEmailCredential(formData);
      if (result.ok) setAdding(null);
      return result;
    },
    null,
  );

  return (
    // The id is what the generation request form links to when it saves a new inbox here.
    <section id="email-app-passwords" className="mt-12 scroll-mt-6">
      <h2 className={`${SECTION_TITLE} mb-2`}>
        <span aria-hidden className={SECTION_BAR} />
        Email app passwords
      </h2>
      <p className="mb-4 max-w-2xl text-sm text-[var(--color-muted)]">
        Retailers send a verification code to your email during login. With an app password saved,
        we can read that code automatically instead of messaging you mid-drop.
      </p>

      {/* Said once, like the profile list's line. A new password is no use until it is on the
          bot, and that is not something a member can check for themselves. */}
      {pendingCount > 0 && (
        <p className="mb-4 text-xs text-[var(--color-muted)]">
          <span aria-hidden>⏳ </span>
          <span className="font-medium text-[var(--color-warn)]">{pendingCount}</span> of these{" "}
          {pendingCount === 1 ? "is" : "are"} pending confirmation — the tag becomes a{" "}
          <span className="font-bold text-[var(--color-good)]">✓</span> once we&rsquo;ve confirmed
          the change.
        </p>
      )}

      {state && !state.ok && (
        <p
          role="alert"
          className="mb-4 rounded-panel border border-[var(--color-brand)]/40 bg-[var(--color-brand)]/10 px-3 py-2 text-sm text-[var(--color-fg)]"
        >
          {state.error}
        </p>
      )}

      {credentials.length > 0 && (
        <ul className={`${PANEL} divide-y divide-[var(--color-edge)] overflow-hidden`}>
          {credentials.map((credential) => (
            <li key={credential.id} className="flex items-start gap-4 px-4 py-3 sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-[var(--color-fg)]">{credential.email}</p>
                {/* Three states, and "Saved" now means "nobody has pressed Test", not "a
                    check is coming" -- the Test button beside this line is the check, and
                    it writes all three. See imap-check.ts. */}
                <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-[var(--color-muted)]">
                  {/* Same rule as a profile row: pending beats the tick, and no pending
                      change means up to date rather than requiring a change record. */}
                  {credential.pendingSince ? (
                    <Status
                      tone="warn"
                      title={`Changed ${relativeTime(credential.pendingSince)}. Until it's confirmed, the bot is still using the previous password.`}
                    >
                      Pending confirmation
                    </Status>
                  ) : (
                    <span
                      title={
                        credential.confirmedAt
                          ? `Confirmed ${relativeTime(credential.confirmedAt)}`
                          : "Up to date"
                      }
                      aria-label={credential.confirmedAt ? "Confirmed" : "Up to date"}
                      className="inline-flex items-center text-xs leading-none font-bold text-[var(--color-good)]"
                    >
                      ✓
                    </span>
                  )}
                  {/* A failed check is a warning, so its amber words get the warning's dot --
                      a LeadDot inside the same flex box, held to the first line, so a narrow
                      phone column can't wrap the dot onto a line of its own. */}
                  <span
                    // The server's own refusal, on hover: "Invalid credentials" and
                    // "Application-specific password required" are different fixes, and
                    // the line is too narrow to carry either one inline.
                    title={credential.lastError ?? undefined}
                    className={
                      credential.lastError
                        ? "flex items-start gap-1.5 text-[var(--color-warn)]"
                        : undefined
                    }
                  >
                    {credential.lastError && <LeadDot tone="warn" />}
                    {credential.lastError
                      ? `Last check failed — re-enter the app password`
                      : credential.verifiedAt
                        ? "Working"
                        : "Saved"}
                    {/* Undated, "Working" could be from March. What a member wants to know
                        before a drop is whether it was true recently. */}
                    {credential.lastCheckedAt &&
                      ` · checked ${relativeTime(credential.lastCheckedAt)}`}
                    {credential.aliases.length > 0 &&
                      ` · covers ${credential.aliases.length} forwarded address${
                        credential.aliases.length === 1 ? "" : "es"
                      }`}
                  </span>
                </p>
                <AliasChips aliases={credential.aliases} />
              </div>
              {/* One row, fixed height, matching the email line above it -- so both
                  controls share a baseline no matter how many chips are below. */}
              {/* Two lines, right-aligned: the text links that change the row on top, the
                  button that goes and checks it underneath. Test earns its own line because
                  it is the only one of the three with a RESULT, and sharing a line meant its
                  answer had to squeeze in beside two controls it has nothing to do with. */}
              <span className="flex shrink-0 flex-col items-end gap-2">
                {/* Fixed height keeps Replace and Remove on one baseline, as before. */}
                <span className="flex items-center gap-4 sm:h-5">
                  <button
                    type="button"
                    onClick={() => setAdding(credential.email)}
                    className={`${BUTTON_QUIET} ${touch}`}
                  >
                    Replace
                  </button>
                  <RemoveCredential id={credential.id} />
                </span>
                <TestButton email={credential.email} action={testOwnEmailCredential} />
              </span>
            </li>
          ))}
        </ul>
      )}

      {/* Always mounted, empty list or not: forwarding the last of them empties it, and
          what happened to them still needs saying. */}
      <UncoveredAddresses
        emails={needingPassword}
        credentials={credentials}
        onAddPassword={setAdding}
      />

      {adding === null ? (
        <button
          type="button"
          onClick={() => setAdding("")}
          className={`${BUTTON_OUTLINE_SM} ${touch} mt-4`}
        >
          Add an app password
        </button>
      ) : (
        <form
          action={formAction}
          onSubmit={keepFields(formAction)}
          className={`${PANEL} mt-4 flex max-w-4xl flex-wrap items-end gap-3 p-4 motion-safe:animate-reveal`}
        >
          <div className="min-w-56 flex-1">
            <label htmlFor="credEmail" className={LABEL}>
              Email address
            </label>
            <input
              id="credEmail"
              name="email"
              type="email"
              defaultValue={adding}
              readOnly={adding !== ""}
              required
              autoComplete="off"
              className={field}
            />
          </div>
          <div className="min-w-56 flex-1">
            <label htmlFor="appPassword" className={LABEL}>
              App password
            </label>
            <PasswordInput
              id="appPassword"
              name="appPassword"
              noun="app password"
              required
              autoComplete="off"
              placeholder="xxxx xxxx xxxx xxxx"
              className={field}
            />
          </div>
          <div className="flex items-center gap-3">
            <button type="submit" disabled={pending} className={`${BUTTON_PRIMARY} ${touch}`}>
              {pending ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={() => setAdding(null)}
              className={`${BUTTON_QUIET} ${touch}`}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <AppPasswordGuide />
    </section>
  );
}
