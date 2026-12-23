"use client";

import { useActionState, useState } from "react";
import type { EmailCredentialSummary } from "@/db/queries/vault";
import { count, plural } from "@/lib/format";
import {
  forwardEmailAddresses,
  saveEmailAlias,
  type ActionResult,
  type ForwardManyResult,
} from "@/lib/vault/actions";
import { domainOf } from "@/lib/vault/email-providers";
import type { ForwardSkip } from "@/lib/vault/forwarding";
import {
  BUTTON_OUTLINE_SM,
  FIELD,
  FIELD_SM,
  FILTER,
  FILTER_GROUP,
  FILTER_OFF,
  FILTER_ON,
  LIST,
  LIST_HEAD,
  LIST_ROW,
  SECTION_TITLE,
} from "@/components/ui/styles";

/**
 * The member's addresses with nowhere to read a code from, and the two ways to cover one: an app
 * password of its own, or an inbox it already forwards to.
 *
 * Forwarding goes one address at a time from its own picker, or for a whole selection at once
 * from the line above the list. That is for members with hundreds of profiles: their addresses
 * are mostly on a catch-all domain or two, all landing in the same Gmail. Past a handful of
 * addresses a filter appears too, with a shortcut per domain, so "everything on my domain" is a
 * press and a tick rather than a scroll.
 *
 * What gets forwarded is exactly what's ticked and in the list: narrowing the filter unticks
 * whatever it hides, and "Select all" says how many it means.
 */

/** From this many addresses several can be ticked at once. Fewer have their own pickers. */
const SELECT_FROM = 4;
/** From this many addresses the list gets a filter. */
const FILTER_FROM = 10;
/** Domain shortcuts beside the filter, biggest first. Any other is a few keystrokes away. */
const MAX_DOMAINS = 6;
/** Rows shown before the rest are asked for. */
const FIRST_ROWS = 10;
/** Skipped addresses named in the outcome line; the rest are counted. */
const SKIPS_NAMED = 3;

const matches = (email: string, filter: string) => email.includes(filter.trim().toLowerCase());

/** The inboxes an address can forward to. Never preselected: which one is the member's to say. */
function InboxOptions({ credentials }: { credentials: EmailCredentialSummary[] }) {
  return (
    <>
      <option value="" disabled>
        Forwards to
      </option>
      {credentials.map((c) => (
        <option key={c.id} value={c.id}>
          {c.email}
        </option>
      ))}
    </>
  );
}

/** One address's inbox. It saves on the choice, since there's only one thing to choose. */
function ForwardPicker({
  email,
  credentials,
}: {
  email: string;
  credentials: EmailCredentialSummary[];
}) {
  const [state, formAction] = useActionState(
    async (_previous: ActionResult | null, formData: FormData) => saveEmailAlias(formData),
    null,
  );

  return (
    <form action={formAction} className="flex min-w-0 items-center gap-2">
      <input type="hidden" name="email" value={email} />
      {state && !state.ok && (
        <span className="text-xs text-[var(--color-warn)]">{state.error}</span>
      )}
      <select
        name="credentialId"
        defaultValue=""
        aria-label={`Inbox that ${email} forwards to`}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className={`${FIELD_SM} min-h-11 w-44 sm:min-h-9`}
      >
        <InboxOptions credentials={credentials} />
      </select>
    </form>
  );
}

/** "a@x.com has its own app password; b@x.com is already claimed; and 4 more." */
function skippedSentence(skipped: ForwardSkip[]): string {
  const named = skipped.slice(0, SKIPS_NAMED).map((skip) => `${skip.email} ${skip.why}`);
  const rest = skipped.length - named.length;
  return `Skipped: ${named.join("; ")}${rest > 0 ? `; and ${rest} more` : ""}.`;
}

function Outcome({ result }: { result: ForwardManyResult }) {
  if (!result.ok) {
    return (
      <p role="alert" className="py-2 text-sm text-[var(--color-warn)]">
        {result.error}
      </p>
    );
  }
  const { forwarded, to, skipped } = result;
  return (
    <p role="status" className="py-2 text-sm break-words">
      {forwarded > 0
        ? `${count(forwarded)} ${plural(forwarded, "address", "addresses")} now ${plural(forwarded, "forwards", "forward")} to ${to}.`
        : "Nothing was forwarded."}
      {skipped.length > 0 && ` ${skippedSentence(skipped)}`}
    </p>
  );
}

export function UncoveredAddresses({
  emails,
  credentials,
  onAdd,
}: {
  /** Lowercased, sorted, every one uncovered. */
  emails: string[];
  credentials: EmailCredentialSummary[];
  /** Add an app password for this address. */
  onAdd: (email: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // With one inbox there's nothing to choose, so it's chosen.
  const [inboxId, setInboxId] = useState(credentials.length === 1 ? credentials[0].id : "");
  const [pending, setPending] = useState(false);
  // Kept here rather than in a form's action state so it outlives the list: forward every
  // address and the list is gone, but what happened to them still needs saying.
  const [result, setResult] = useState<ForwardManyResult | null>(null);

  const bulk = credentials.length > 0 && emails.length >= SELECT_FROM;
  const shown = filter.trim() ? emails.filter((email) => matches(email, filter)) : emails;
  // From the current list, so an address forwarded since it was ticked drops out.
  const chosen = shown.filter((email) => selected.has(email));
  const allChosen = chosen.length > 0 && chosen.length === shown.length;
  // An inbox removed since it was picked: the select asks again.
  const inbox = credentials.find((c) => c.id === inboxId) ?? null;

  const counts = new Map<string, number>();
  for (const email of emails) counts.set(domainOf(email), (counts.get(domainOf(email)) ?? 0) + 1);
  const domains = [...counts]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, MAX_DOMAINS);

  if (emails.length === 0) {
    // Forwarding the last of them empties the list, and what happened still needs saying.
    return result ? (
      <div className="mt-5">
        <Outcome result={result} />
      </div>
    ) : null;
  }

  function applyFilter(next: string) {
    setFilter(next);
    setResult(null);
    // A tick the filter hides is dropped, so what's forwarded is always what's in view.
    setSelected((current) => new Set([...current].filter((email) => matches(email, next))));
  }

  function tick(email: string, on: boolean) {
    setResult(null);
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(email);
      else next.delete(email);
      return next;
    });
  }

  async function forward() {
    if (!inbox || chosen.length === 0) return;
    const form = new FormData();
    form.set("credentialId", inbox.id);
    for (const email of chosen) form.append("email", email);
    setPending(true);
    setResult(null);
    const outcome = await forwardEmailAddresses(form).catch((): ForwardManyResult => ({
      ok: false,
      error: "That didn't save. Check your connection.",
    }));
    setPending(false);
    setResult(outcome);
    if (outcome.ok) setSelected(new Set());
  }

  const capped = !all && shown.length > FIRST_ROWS + 2;

  return (
    <section className="mt-7">
      <h2 className={SECTION_TITLE}>Needs an app password</h2>

      {emails.length >= FILTER_FROM && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={filter}
            onChange={(e) => applyFilter(e.currentTarget.value)}
            placeholder="Search"
            aria-label="Search these addresses"
            autoComplete="off"
            className={`${FIELD} min-h-11 w-full sm:min-h-0 sm:w-64`}
          />
          {domains.length > 1 && (
            <div className={FILTER_GROUP}>
              {domains.map(([domain, n]) => {
                const on = filter.trim().toLowerCase() === `@${domain}`;
                return (
                  <button
                    key={domain}
                    type="button"
                    aria-pressed={on}
                    onClick={() => applyFilter(on ? "" : `@${domain}`)}
                    data-tip={`${n} ${plural(n, "address", "addresses")}`}
                    className={`${FILTER} max-w-full ${on ? FILTER_ON : FILTER_OFF}`}
                  >
                    <span className="min-w-0 truncate">@{domain}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {result && <Outcome result={result} />}

      {shown.length > 0 && (
        <div className={LIST}>
          {bulk && (
            <div className={`flex min-h-13 flex-wrap gap-x-5 gap-y-2 py-2 ${LIST_HEAD}`}>
              <label className="flex min-h-11 items-center gap-4 sm:min-h-0">
                <input
                  type="checkbox"
                  checked={allChosen}
                  ref={(el) => {
                    // Partly ticked reads as neither on nor off.
                    if (el) el.indeterminate = chosen.length > 0 && !allChosen;
                  }}
                  onChange={(e) => {
                    setResult(null);
                    setSelected(e.currentTarget.checked ? new Set(shown) : new Set());
                  }}
                  className="size-5 accent-[var(--color-brand)] sm:size-4"
                />
                {chosen.length > 0
                  ? `${count(chosen.length)} selected`
                  : `Select all ${count(shown.length)}`}
              </label>
              {chosen.length > 0 && (
                <span className="flex flex-wrap items-center gap-2">
                  <select
                    value={inbox?.id ?? ""}
                    onChange={(e) => setInboxId(e.currentTarget.value)}
                    aria-label="Inbox the selected addresses forward to"
                    className={`${FIELD_SM} min-h-11 max-w-60 sm:min-h-9`}
                  >
                    <InboxOptions credentials={credentials} />
                  </select>
                  <button
                    type="button"
                    onClick={forward}
                    disabled={pending || !inbox}
                    className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
                  >
                    {pending ? "Forwarding…" : `Forward ${count(chosen.length)}`}
                  </button>
                </span>
              )}
            </div>
          )}
          <ul>
            {(capped ? shown.slice(0, FIRST_ROWS) : shown).map((email) => (
              <li key={email} className={`${LIST_ROW} min-h-14 flex-wrap gap-y-1 py-2`}>
                {/* A real basis, not flex-1's zero: with none, the picker and button stayed on the
                address's line on a phone and squeezed the address down to nothing. */}
                {bulk ? (
                  // The address is the checkbox's label, so ticking down a list can hit either.
                  <label className="flex min-h-11 min-w-0 grow basis-56 items-center gap-4 sm:min-h-0">
                    <input
                      type="checkbox"
                      checked={selected.has(email)}
                      onChange={(e) => tick(email, e.currentTarget.checked)}
                      className="size-5 shrink-0 accent-[var(--color-brand)] sm:size-4"
                    />
                    <span className="min-w-0 truncate text-sm">{email}</span>
                  </label>
                ) : (
                  <span className="min-w-0 grow basis-56 truncate text-sm">{email}</span>
                )}
                {credentials.length > 0 && (
                  <ForwardPicker email={email} credentials={credentials} />
                )}
                <button
                  type="button"
                  onClick={() => onAdd(email)}
                  className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
                >
                  Add app password
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {shown.length === 0 && (
        <p className="py-4 text-sm text-[var(--color-muted)]">
          No address matches &ldquo;{filter.trim()}&rdquo;
        </p>
      )}
      {capped && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className={`${BUTTON_OUTLINE_SM} mt-3 min-h-11 sm:min-h-9`}
        >
          Show all {count(shown.length)}
        </button>
      )}
    </section>
  );
}
