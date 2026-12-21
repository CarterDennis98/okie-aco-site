"use client";

import { useActionState, useState } from "react";
import type { VaultLoginSummary } from "@/db/queries/vault";
import { siteStyle } from "@/lib/sites";
import { PASTE_LIMIT } from "@/lib/vault/account-format";
import { addRaffleLogins, type RaffleLoginPasteResult } from "@/lib/vault/actions";
import { keepFields } from "@/components/ui/keep-fields";
import { LoginForm, LoginRow } from "@/components/vault/login-manager";
import { BUTTON_OUTLINE, BUTTON_PRIMARY, FIELD, LABEL, PANEL } from "@/components/ui/styles";

/**
 * A retailer's RAFFLE-ONLY profiles, under its full ones: logins entered in its raffles and
 * nothing else (VaultAccount.raffleOnly). Target's, since Shikari learned to enter a drawing
 * with an account alone.
 *
 * "Profiles" to the member, as the operator named them, though each is only a login: an email
 * and a password, added, edited, switched off and removed exactly like a login-only retailer's
 * (LoginManager), whose form and row these share. What makes one raffle-only is said once, up
 * front: no address, no card, never run for a product -- and where it does count, which is the
 * raffle sign-up on Target Products, beside the full profiles.
 *
 * Below the full profiles rather than above: those are what most members come to this tab for,
 * and these are the extra entries some of them add.
 *
 * And only beside them: a raffle-only profile's win is checked out with the address and card
 * from one of the member's full profiles, so adding one takes a full profile on file (saveLogin
 * refuses it otherwise). Without one the add buttons are off and say why; a member who removed
 * their last full profile keeps the raffle-only ones, and is told a win on them couldn't be
 * checked out.
 *
 * Several can be added at once, too: "Bulk add" takes a pasted list, one `email:password` per
 * line, for a member whose accounts are already written down that way (RaffleLoginPaste).
 */
export function RaffleLogins({
  siteKey,
  logins,
  backupIds,
  hasFullProfile,
}: {
  siteKey: string;
  logins: VaultLoginSummary[];
  /** The ones past the main bot's share for the member, entered from the backup. */
  backupIds: Set<string>;
  /** Whether they have a full profile here, switched on or not. */
  hasFullProfile: boolean;
}) {
  // Which add form is open, if either: the one-profile form or the paste box.
  const [adding, setAdding] = useState<"one" | "several" | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  // How many the last paste added, once its box has closed: the new rows arrive in the list
  // with nothing to say so.
  const [notice, setNotice] = useState<string | null>(null);
  const style = siteStyle(siteKey);
  const activeCount = logins.filter((l) => l.active).length;
  const needsId = `raffle-only-needs-${siteKey}`;
  const addButton = `${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`;

  const toggle = (form: "one" | "several") => {
    setAdding((open) => (open === form ? null : form));
    setEditing(null);
    setNotice(null);
  };

  return (
    <section aria-labelledby={`raffle-only-${siteKey}`} className="mt-8">
      <header className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <h3 id={`raffle-only-${siteKey}`} className="text-sm font-semibold text-white">
            Raffle only
          </h3>
          {logins.length > 0 && (
            <span className="text-xs text-[var(--color-muted)]">
              {activeCount} of {logins.length} active
              {backupIds.size > 0 && ` · ${backupIds.size} on backup`}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!hasFullProfile}
            aria-describedby={hasFullProfile ? undefined : needsId}
            onClick={() => toggle("several")}
            className={addButton}
          >
            {adding === "several" ? "Cancel" : "Bulk add"}
          </button>
          <button
            type="button"
            disabled={!hasFullProfile}
            aria-describedby={hasFullProfile ? undefined : needsId}
            onClick={() => toggle("one")}
            className={addButton}
          >
            {adding === "one" ? "Cancel" : "Add raffle-only profile"}
          </button>
        </div>
      </header>

      <p className="mb-4 max-w-2xl text-sm text-[var(--color-muted)]">
        Just a {style.label} account&rsquo;s email and password: no address or card, and never run
        for products. Pick them when you enter a raffle on{" "}
        <span className="text-[var(--color-fg)]">{style.label} Products</span>, alongside your full
        profiles. If one wins, we check out on it with the address and card from one of your full
        profiles, so you need at least one.
      </p>

      {!hasFullProfile && (
        <p
          id={needsId}
          className="mb-4 max-w-2xl rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-4 py-3 text-sm text-[var(--color-fg)]"
        >
          {logins.length === 0
            ? `Add a full ${style.label} profile above before you add a raffle-only one.`
            : `You have no full ${style.label} profile, so a win on one of these couldn’t be checked out. Add a full profile above.`}
        </p>
      )}

      {notice && (
        <p role="status" className="mb-4 text-sm text-[var(--color-good)]">
          {notice}
        </p>
      )}

      {adding === "one" && (
        <div className={`${PANEL} mb-4 max-w-4xl p-5 motion-safe:animate-reveal`}>
          <LoginForm siteKey={siteKey} raffleOnly onDone={() => setAdding(null)} />
        </div>
      )}

      {adding === "several" && (
        <div className={`${PANEL} mb-4 max-w-4xl p-5 motion-safe:animate-reveal`}>
          <RaffleLoginPaste
            siteKey={siteKey}
            onAdded={(count) => {
              setAdding(null);
              setNotice(`Added ${commas(count)} raffle-only profile${count === 1 ? "" : "s"}.`);
            }}
            onCancel={() => setAdding(null)}
          />
        </div>
      )}

      {logins.length === 0 ? (
        <p className={`${PANEL} px-5 py-8 text-center text-sm text-[var(--color-muted)]`}>
          No raffle-only profiles yet.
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
                onBackup={backupIds.has(login.id)}
                onEdit={() => {
                  setEditing(login.id);
                  setAdding(null);
                  setNotice(null);
                }}
              />
            ),
          )}
        </ul>
      )}
    </section>
  );
}

/**
 * Several raffle-only profiles at once: a list pasted one `email:password` per line, the way a
 * member's accounts are usually written down already (addRaffleLogins).
 *
 * When some lines aren't added, those alone stay in the box, renumbered to where they now sit,
 * with why beside each: a partial paste is put right by fixing a line and pressing Add again, and
 * nothing already added is sent twice. The lines kept are the browser's own copy of what it sent
 * -- the server answers with line numbers and emails, never a password. With every line added,
 * the box closes and the section says how many.
 *
 * Spellcheck is off, with the browser's other help: enhanced spellcheck sends what is typed to
 * the browser maker's servers, and half of every line here is a password.
 */
function RaffleLoginPaste({
  siteKey,
  onAdded,
  onCancel,
}: {
  siteKey: string;
  /** Every line was added: how many there were. */
  onAdded: (count: number) => void;
  onCancel: () => void;
}) {
  const style = siteStyle(siteKey);
  const [accounts, setAccounts] = useState("");
  const [state, formAction, pending] = useActionState(
    async (_previous: RaffleLoginPasteResult | null, formData: FormData) => {
      const result = await addRaffleLogins(formData);
      if (!result.ok) return result;
      if (result.skipped.length === 0) {
        onAdded(result.added);
        return result;
      }
      const sent = String(formData.get("accounts") ?? "").split(/\r?\n/);
      setAccounts(result.skipped.map((skip) => sent[skip.line - 1] ?? "").join("\n"));
      return { ...result, skipped: result.skipped.map((skip, i) => ({ ...skip, line: i + 1 })) };
    },
    null,
  );
  const boxId = `raffle-paste-${siteKey}`;

  return (
    <form
      action={formAction}
      onSubmit={keepFields(formAction)}
      className="flex max-w-4xl flex-col gap-4"
    >
      <input type="hidden" name="siteKey" value={siteKey} />

      {state && <RaffleLoginPasteReport result={state} />}

      <div>
        <label htmlFor={boxId} className={LABEL}>
          {style.label} accounts<span className="ml-0.5 text-[var(--color-brand)]">*</span>
        </label>
        <textarea
          id={boxId}
          name="accounts"
          value={accounts}
          onChange={(event) => setAccounts(event.target.value)}
          required
          rows={8}
          placeholder={"first@example.com:password\nsecond@example.com:password"}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={`${boxId}-hint`}
          className={`${FIELD} w-full font-mono`}
        />
        <p id={`${boxId}-hint`} className="mt-1 text-xs text-[var(--color-muted)]">
          One <code>email:password</code> per line (<code>email:::password</code> and{" "}
          <code>email;password</code> work too), up to {commas(PASTE_LIMIT)} at a time. Each account
          is one entry. Passwords are encrypted on save and never shown back to you.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className={`${BUTTON_PRIMARY} inline-flex min-h-11 items-center sm:min-h-0`}
        >
          {pending ? "Adding…" : "Add raffle-only profiles"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/** A count as members read it: 1,000, not 1000. */
const commas = (n: number) => n.toLocaleString("en-US");

/**
 * How many of a paste's skipped lines the report gives a reason for. A thousand-line paste in the
 * wrong shape would otherwise list a thousand; the rest are in the box all the same, and pressing
 * Add again gives theirs.
 */
const REASONS_SHOWN = 50;

/**
 * What a paste did: refused whole, or how many it added and, line by line, which it didn't and
 * why -- numbered as the box now holds them, up to REASONS_SHOWN of them. Nothing once every line
 * went in: the box has closed by then, and the section says how many.
 */
export function RaffleLoginPasteReport({ result }: { result: RaffleLoginPasteResult }) {
  if (!result.ok) {
    return (
      <p
        role="alert"
        className="rounded-panel border border-[var(--color-brand)]/40 bg-[var(--color-brand)]/10 px-3 py-2 text-sm text-[var(--color-fg)]"
      >
        {result.error}
      </p>
    );
  }

  const { added, skipped } = result;
  if (skipped.length === 0) return null;
  const one = skipped.length === 1;

  return (
    <div
      role="status"
      className="rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-3 py-2 text-sm text-[var(--color-fg)]"
    >
      <p className="font-semibold text-white">
        {commas(added)} added · {commas(skipped.length)} not added
      </p>
      <p className="mt-1 text-xs text-[var(--color-muted)]">
        {one ? "That line is" : "Those lines are"} left in the box below: fix {one ? "it" : "them"}{" "}
        and add again, or remove {one ? "it" : "them"}.
      </p>
      <ul className="mt-2 space-y-1 text-xs">
        {skipped.slice(0, REASONS_SHOWN).map((skip) => (
          <li key={skip.line}>
            <span className="font-medium text-[var(--color-warn)]">Line {skip.line}</span>
            {skip.email && <span className="break-all text-white"> · {skip.email}</span>}
            <span className="text-[var(--color-muted)]"> — {skip.problem}</span>
          </li>
        ))}
        {skipped.length > REASONS_SHOWN && (
          <li className="text-[var(--color-muted)]">
            and {commas(skipped.length - REASONS_SHOWN)} more, also left in the box
          </li>
        )}
      </ul>
    </div>
  );
}
