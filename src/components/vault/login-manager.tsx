"use client";

import { useActionState, useState } from "react";
import type { VaultLoginSummary } from "@/db/queries/vault";
import { relativeTime } from "@/lib/format";
import { siteChangesApplyImmediately, siteStoresCardCvv, siteStyle } from "@/lib/sites";
import {
  deleteLogin,
  revealOwnAppPassword,
  saveLogin,
  setLoginActive,
  type ActionResult,
} from "@/lib/vault/actions";
import { SiteChip } from "@/components/site-chip";
import { keepFields } from "@/components/ui/keep-fields";
import { Status } from "@/components/ui/status";
import {
  BUTTON_DANGER_SM,
  BUTTON_OUTLINE,
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  BUTTON_PRIMARY_SM,
  FIELD,
  LABEL,
  PANEL,
} from "@/components/ui/styles";
import { PasswordInput } from "@/components/vault/password-input";
import { RevealAppPassword } from "@/components/vault/reveal-app-password";

/**
 * One retailer's logins, on a site where a login is all we hold.
 *
 * The counterpart to ProfileManager for a login-only retailer -- see `usesProfiles` in
 * sites.ts. Costco was the first, until it took full profiles on 2026-11-09: the bot took
 * queue spots without signing in, and the order was placed by hand from the member's own
 * account once a pass landed, so there was no card and no address for this site to
 * collect. No retailer is login-only today, and nothing renders this until one is again --
 * the copy below is written for a retailer that works the way Costco did.
 *
 * That makes the copy load-bearing rather than decorative. A member whose account there
 * has no card or address saved WILL fail at the one moment nobody can fix it, and this
 * page is the only place they are told so. It is said up front, before the form, not in a
 * hint under a field they may never focus.
 *
 * Deliberately simpler than the profile list: no bulk selection, no soft cap, no
 * shared-card warning. A member has a handful of logins here, and a checkbox column for
 * three rows is furniture rather than a feature.
 */

const field = `${FIELD} w-full`;

/** Same wording as the profile list's tick: an imported row has nothing confirmed yet. */
function confirmedLabel(confirmedAt: Date | null): string {
  return confirmedAt ? `Confirmed ${relativeTime(confirmedAt)}` : "Up to date";
}

/**
 * Add / edit one login.
 *
 * The password is write-only: on an existing login it renders empty with a "leave blank
 * to keep" hint, because nothing can read the stored value back to prefill it.
 *
 * Also a raffle-only profile's form (RaffleLogins): the same two fields, for a login entered in
 * raffles and nothing else. It says so to the save action (`raffleOnly`), which is what lets a
 * login be saved on a retailer that otherwise takes only full profiles.
 */
export function LoginForm({
  siteKey,
  login,
  raffleOnly = login?.raffleOnly ?? false,
  onDone,
}: {
  siteKey: string;
  login?: VaultLoginSummary;
  /** A raffle-only login: a new one when there is no `login`. */
  raffleOnly?: boolean;
  onDone: () => void;
}) {
  const isEdit = Boolean(login);
  const style = siteStyle(siteKey);
  const wantsCvv = siteStoresCardCvv(siteKey);
  // Whether one is already stored, so the placeholder can tell "blank keeps the existing
  // code" apart from "there is no code yet". Never the value -- see VaultLoginSummary.
  const hasCvv = login?.hasCvv ?? false;

  const [state, formAction, pending] = useActionState(
    async (_previous: ActionResult | null, formData: FormData) => {
      const result = await saveLogin(formData);
      if (result.ok) onDone();
      return result;
    },
    null,
  );

  return (
    <form
      action={formAction}
      onSubmit={keepFields(formAction)}
      className="flex max-w-4xl flex-col gap-4"
    >
      <input type="hidden" name="siteKey" value={siteKey} />
      {login && <input type="hidden" name="loginId" value={login.id} />}
      {raffleOnly && <input type="hidden" name="raffleOnly" value="true" />}

      {state && !state.ok && (
        <p
          role="alert"
          className="rounded-panel border border-[var(--color-brand)]/40 bg-[var(--color-brand)]/10 px-3 py-2 text-sm text-[var(--color-fg)]"
        >
          {state.error}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="email" className={LABEL}>
            {style.label} email<span className="ml-0.5 text-[var(--color-brand)]">*</span>
          </label>
          <input
            id="email"
            name="email"
            type="email"
            defaultValue={login?.email ?? ""}
            required
            autoComplete="off"
            className={field}
          />
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            {raffleOnly
              ? `The address you sign in to ${style.label} with. Each account is one entry.`
              : `The address you sign in to ${style.label} with.`}
          </p>
        </div>
        <div>
          <label htmlFor="accountPassword" className={LABEL}>
            Password
            {!isEdit && <span className="ml-0.5 text-[var(--color-brand)]">*</span>}
          </label>
          <PasswordInput
            id="accountPassword"
            name="accountPassword"
            placeholder={isEdit ? "•••••••• (unchanged)" : ""}
            required={!isEdit}
            // Browsers and password managers should not be storing these for us.
            autoComplete="off"
            className={field}
          />
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            {isEdit
              ? "Leave blank to keep the current password."
              : "Encrypted on save and never shown back to you."}
          </p>
        </div>

        {/* Only where the retailer asks for one at checkout. The save action checks the
            same flag, because a field the form omits is still a field a POST can carry. */}
        {wantsCvv && (
          <div>
            <label htmlFor="cardCvv" className={LABEL}>
              Card security code
              {/* Required to create, optional to edit -- exactly like the password above,
                  and for the same reason: a blank field on an edit means "keep it". */}
              {!isEdit && <span className="ml-0.5 text-[var(--color-brand)]">*</span>}
            </label>
            <PasswordInput
              id="cardCvv"
              name="cardCvv"
              noun="security code"
              inputMode="numeric"
              // 4 rather than 3: Amex codes are four digits, and there is no card number
              // here to tell us which kind this is. See isPlausibleCvv.
              maxLength={4}
              pattern="\d{3,4}"
              title="Three digits, or four on American Express."
              placeholder={isEdit && hasCvv ? "••• (unchanged)" : ""}
              required={!isEdit}
              autoComplete="off"
              className={field}
            />
            <p className="mt-1 text-xs text-[var(--color-muted)]">
              {isEdit
                ? hasCvv
                  ? "Leave blank to keep the current code."
                  : "No code on file yet — add it so an order never stalls."
                : "3 digits on the back of the card — 4 on the front for Amex."}
            </p>
          </div>
        )}
      </div>

      {wantsCvv && !isEdit && (
        /* WHY a checkout site is asking for a CVV and nothing else about the card. Without
           this the field reads as an oversight or worse -- it is the one part of the card
           the member's own saved payment method cannot hand over at the prompt. */
        <p className={`${PANEL} px-3 py-2 text-xs text-[var(--color-muted)]`}>
          {style.label} asks for the security code at checkout even when the card is already saved
          to your account. It&rsquo;s the only card detail we keep for {style.label} — no number, no
          expiry — and like your password it&rsquo;s encrypted on save and can never be shown back
          to you.
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className={`${BUTTON_PRIMARY} inline-flex min-h-11 items-center sm:min-h-0`}
        >
          {pending
            ? "Saving…"
            : isEdit
              ? "Save changes"
              : raffleOnly
                ? "Add raffle-only profile"
                : "Add login"}
        </button>
        <button
          type="button"
          onClick={onDone}
          className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Enable / disable, same pill and same 44px touch target as the profile list's toggle. */
function Toggle({ login }: { login: VaultLoginSummary }) {
  const [state, formAction, pending] = useActionState(
    async (_previous: ActionResult | null, formData: FormData) => setLoginActive(formData),
    null,
  );

  return (
    <form action={formAction} title={state && !state.ok ? state.error : undefined}>
      <input type="hidden" name="siteKey" value={login.siteKey} />
      <input type="hidden" name="loginId" value={login.id} />
      {login.raffleOnly && <input type="hidden" name="raffleOnly" value="true" />}
      <input type="hidden" name="active" value={login.active ? "false" : "true"} />
      <button
        type="submit"
        disabled={pending}
        aria-label={login.active ? `Disable ${login.email}` : `Enable ${login.email}`}
        title={login.active ? "Disable for this site" : "Enable for this site"}
        className="-my-3 flex min-h-11 shrink-0 items-center disabled:opacity-50 sm:my-0 sm:min-h-0"
      >
        <span
          className={
            "relative block h-5 w-9 rounded-full transition-colors " +
            (login.active ? "bg-[var(--color-brand)]" : "bg-[var(--color-elevated)]")
          }
        >
          <span
            className={
              "absolute top-0.5 size-4 rounded-full bg-white transition-[left] " +
              (login.active ? "left-[1.125rem]" : "left-0.5")
            }
          />
        </span>
      </button>
    </form>
  );
}

/**
 * Remove, in two steps.
 *
 * Inline rather than behind a selection: with no bulk bar there is nowhere else to put it,
 * and a login is one row a member can retype -- unlike a profile, which takes a card and
 * an address with it.
 *
 * Exported for ProfileManager, whose list of logins waiting to be finished offers the same
 * way out for one a member would rather drop than finish.
 *
 * Shaped like the profile list's bulk remove: Remove has the red edge because it leads
 * somewhere destructive, and the one filled red button is "Yes", the confirmation itself.
 */
export function RemoveLogin({ login }: { login: VaultLoginSummary }) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useActionState(
    async (_previous: ActionResult | null, formData: FormData) => deleteLogin(formData),
    null,
  );

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className={`${BUTTON_DANGER_SM} -my-2 flex min-h-11 shrink-0 items-center self-center sm:my-0 sm:min-h-0`}
      >
        Remove
      </button>
    );
  }

  return (
    <form action={formAction} className="flex shrink-0 items-center gap-2 self-center">
      <input type="hidden" name="siteKey" value={login.siteKey} />
      <input type="hidden" name="loginId" value={login.id} />
      {login.raffleOnly && <input type="hidden" name="raffleOnly" value="true" />}
      <span className="text-xs text-[var(--color-muted)]">
        {state && !state.ok ? state.error : "Remove it?"}
      </span>
      <button
        type="submit"
        disabled={pending}
        className={`${BUTTON_PRIMARY_SM} inline-flex min-h-11 items-center sm:min-h-0`}
      >
        {pending ? "Removing…" : "Yes"}
      </button>
      <button
        type="button"
        onClick={() => setConfirming(false)}
        className={`${BUTTON_OUTLINE_SM} inline-flex min-h-11 items-center sm:min-h-0`}
      >
        Cancel
      </button>
    </form>
  );
}

/**
 * One login's row. Also a raffle-only profile's (RaffleLogins), which may run on the backup bot
 * -- see raffleLoginsForBot -- and says so as a profile does.
 */
export function LoginRow({
  login,
  onEdit,
  onBackup = false,
}: {
  login: VaultLoginSummary;
  onEdit: () => void;
  /** Past the main bot's share for its member: a raffle-only login entered from the backup. */
  onBackup?: boolean;
}) {
  const style = siteStyle(login.siteKey);
  // Where nothing loads these anywhere -- Costco's logins, before it took profiles -- a saved
  // login is in use and there is no confirmation step to wait on. See
  // changesApplyImmediately in sites.ts.
  const immediate = siteChangesApplyImmediately(login.siteKey);
  const status = immediate
    ? "In use — nothing to confirm here."
    : login.pendingSince
      ? null
      : confirmedLabel(login.confirmedAt);
  // A gap only where the retailer asks for a code. A login on a site that never prompts
  // is not "missing" one, and flagging it would send the member to fix nothing.
  const needsCvv = siteStoresCardCvv(login.siteKey) && !login.hasCvv;

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5">
      <span className="flex shrink-0 items-center sm:h-5">
        <Toggle login={login} />
      </span>

      <div className="min-w-0 flex-1">
        {/* 12px between items, as on the profile list, so each status dot reads with its
            own word. */}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm font-semibold break-all text-white">
          <span className={login.active ? "" : "text-[var(--color-muted)] line-through"}>
            {login.email}
          </span>
          {/* A tick, with what it means in the tooltip. On a retailer we load onto a bot
              this is the profile list's pair -- amber while an edit is waiting, green once
              it's confirmed. Where changes apply immediately there is no waiting state to
              show, and an amber "pending confirmation" status would promise a review step
              that does not exist. */}
          {status === null ? (
            <Status
              tone="warn"
              title={
                login.raffleOnly
                  ? `Changed ${relativeTime(login.pendingSince!)}. Until it's confirmed, our raffle tasks may not have it yet.`
                  : `Edited ${relativeTime(login.pendingSince!)}. Until it's confirmed, we still hold the previous password.`
              }
            >
              Pending confirmation
            </Status>
          ) : (
            <span
              title={status}
              aria-label={status}
              className="inline-flex items-center text-xs leading-none font-bold text-[var(--color-good)]"
            >
              ✓
            </span>
          )}
          {/* Brand red rather than amber, matching a profile's expired card: this login
              works right up until the checkout that asks for a code it hasn't got, and
              that checkout is placed by hand while a queue pass runs down. Only shown on
              a retailer that asks -- elsewhere there is nothing missing. */}
          {needsCvv && (
            <Status
              tone="brand"
              title={`${style.label} asks for the card's security code at checkout. Add yours with Edit so an order never stalls.`}
            >
              No security code
            </Status>
          )}
          {onBackup && (
            <Status
              tone="neutral"
              title="Past the main bot's share of your profiles for this retailer — still entered, just from the backup."
            >
              Backup bot
            </Status>
          )}
        </p>
        {/* Renders nothing at all on a retailer we never read a code for, which Costco was
            while it was login-only -- the operator was at the login and could read a code
            with the member if Costco asked for one. See usesEmailCodes. */}
        <RevealAppPassword
          email={login.email}
          mailbox={login.mailbox}
          usesEmailCodes={style.usesEmailCodes !== false}
          action={revealOwnAppPassword}
          compact
        />
      </div>

      {/* The profile list's Edit: outlined with a 4px corner at every size, 44px tall on
          touch with the row height held by the negative margin. */}
      <button
        type="button"
        onClick={onEdit}
        className={`${BUTTON_OUTLINE_SM} -my-2 flex min-h-11 shrink-0 items-center self-center sm:my-0 sm:min-h-0`}
      >
        Edit
      </button>
      <RemoveLogin login={login} />
    </li>
  );
}

export function LoginManager({
  siteKey,
  siteLogo,
  logins,
}: {
  siteKey: string;
  siteLogo: string | null;
  logins: VaultLoginSummary[];
}) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const style = siteStyle(siteKey);
  const activeCount = logins.filter((l) => l.active).length;
  // Counted over ACTIVE logins: a disabled one isn't being used, so it isn't a gap to
  // chase. Said once for the retailer, like the profile list's shared-card line -- the
  // per-row status marks WHICH, this says why it matters.
  const missingCvv = siteStoresCardCvv(siteKey)
    ? logins.filter((l) => l.active && !l.hasCvv).length
    : 0;

  return (
    <section className="mt-10">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {/* The retailer label as the profile list shows it: the quiet SiteChip, logo and
            name, no tinted pill. */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <SiteChip site={siteKey} logo={siteLogo} />
          <span className="text-xs text-[var(--color-muted)]">
            {activeCount} of {logins.length} active
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            setAdding((v) => !v);
            setEditing(null);
          }}
          className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
        >
          {adding ? "Cancel" : "Add login"}
        </button>
      </header>

      {/* THE REQUIREMENT, said before the form rather than after a failed drop. We only
          hold the login here; the card and the address come from the account itself, so an
          account without them saved cannot be checked out with no matter what we do. */}
      <p className="mb-4 rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/10 px-4 py-3 text-sm text-[var(--color-fg)]">
        <strong className="font-semibold">
          Save your card and shipping address in your {style.label} account.
        </strong>{" "}
        We take spots in the queue without signing in, then place the order from your account once a
        pass comes through — so whatever {style.label} has saved is what gets used. A login with no
        payment method or address on file can&rsquo;t be checked out with.
      </p>

      {/* The count in plain text rather than red: red text is too dark to read at 12px
          (globals.css), the reason the row's "No security code" is a red dot beside a
          plain word. */}
      {missingCvv > 0 && (
        <p className="mb-4 px-1 text-xs text-[var(--color-muted)]">
          <span aria-hidden>⚠ </span>
          <span className="font-medium text-[var(--color-fg)]">{missingCvv}</span> of these logins{" "}
          {missingCvv === 1 ? "has" : "have"} no card security code saved. {style.label} asks for it
          at checkout even on a saved card, so {missingCvv === 1 ? "that order" : "those orders"}{" "}
          can stall — add it with <span className="font-medium text-[var(--color-fg)]">Edit</span>.
        </p>
      )}

      {adding && (
        <div className={`${PANEL} mb-4 max-w-4xl p-5 motion-safe:animate-reveal`}>
          <LoginForm siteKey={siteKey} onDone={() => setAdding(false)} />
        </div>
      )}

      {logins.length === 0 ? (
        <p className={`${PANEL} px-5 py-10 text-center text-sm text-[var(--color-muted)]`}>
          No {style.label} logins yet.
        </p>
      ) : (
        <ul className={`${PANEL} divide-y divide-[var(--color-edge)] overflow-hidden`}>
          {logins.map((login) =>
            editing === login.id ? (
              <li key={login.id} className="px-4 py-4 sm:px-5">
                <p className="mb-4 text-sm font-semibold break-all text-white">
                  Editing {login.email}
                </p>
                <LoginForm siteKey={siteKey} login={login} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <LoginRow
                key={login.id}
                login={login}
                onEdit={() => {
                  setEditing(login.id);
                  setAdding(false);
                }}
              />
            ),
          )}
        </ul>
      )}
    </section>
  );
}
