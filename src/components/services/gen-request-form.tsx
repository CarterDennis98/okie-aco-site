"use client";

import { useRouter } from "next/navigation";
import { useId, useMemo, useState, type ReactNode } from "react";
import { RequestTotal } from "@/components/services/request-total";
import { Field, FieldGroup, SelectField } from "@/components/ui/field";
import { PanelForm } from "@/components/ui/side-panel";
import { FIELD, LABEL } from "@/components/ui/styles";
import { count as shown, listNames, plural } from "@/lib/format";
import { money } from "@/lib/money";
import { submitGenRequest, type SubmitResult } from "@/lib/services/actions";
import {
  describeSpecial,
  quote,
  type GenPrices,
  type GenSource,
  type GenSpecialRule,
} from "@/lib/services/pricing";
import { MAX_NOTE_LENGTH, parseEmailList } from "@/lib/services/request-input";
import { EMAIL_PROVIDERS } from "@/lib/vault/email-providers";

/**
 * Asking the Services team for iCloud HMEs, or for accounts on the member's own emails: how many
 * or which, what to do with them, the inbox the codes arrive in, and the running total.
 *
 * The total is worked out with the same `quote()` the action uses, from the prices and specials
 * the page was rendered with. The action works it out again from the database and refuses if the
 * two differ, so a price changed mid-visit is shown, never charged blind.
 *
 * The inbox is required: where the verification codes for the new accounts arrive -- their iCloud
 * mail, which HMEs forward to, or wherever their own list's mail lands. One of their saved app
 * passwords, or a new one, which the action saves with the rest.
 */

/** One of the member's saved app passwords, as the form offers it. */
export type RequestInbox = { email: string; failing: boolean };

/** The "Add another" choice. No saved address can be this: it has no @. */
const NEW_INBOX = "new";
const ICLOUD_SETUP = EMAIL_PROVIDERS.find((provider) => provider.key === "icloud")?.setupUrl;

export function EmailRequestForm({
  source,
  prices,
  specials,
  inboxes,
  before,
  onCancel,
}: {
  source: GenSource;
  prices: GenPrices;
  specials: GenSpecialRule[];
  inboxes: RequestInbox[];
  before: ReactNode;
  onCancel: () => void;
}) {
  const router = useRouter();
  const listId = useId();
  const [count, setCount] = useState("");
  const [ownEmails, setOwnEmails] = useState("");
  const [target, setTarget] = useState(false);
  const [pkc, setPkc] = useState(false);
  // Nothing picked to start with, so the inbox is a choice made rather than one slipped past --
  // unless there's nothing saved to pick, when adding one is the only way.
  const [inbox, setInbox] = useState(inboxes.length ? "" : NEW_INBOX);

  // Parsing a pasted list of 750 addresses on every keystroke is cheap, but not free.
  const own = useMemo(
    () => (source === "OWN" ? parseEmailList(ownEmails) : null),
    [source, ownEmails],
  );
  const asked = own ? own.emails.length : /^\d+$/.test(count) ? Number(count) : 0;
  const overCap = asked > prices.maxEmails;
  const priced = quote({ source, emailCount: overCap ? 0 : asked, target, pkc }, prices, specials);

  async function send(form: FormData): Promise<SubmitResult> {
    if (own && !target && !pkc) {
      return { ok: false, error: "Choose Target accounts, Pokémon Center sign-ups, or both." };
    }
    const field = (name: string) => String(form.get(name) ?? "");
    const result = await submitGenRequest({
      source,
      count,
      ownEmails: own ? ownEmails : "",
      target,
      pkc,
      note: field("note"),
      expectedTotalCents: priced.totalCents,
      mailbox:
        inbox === NEW_INBOX
          ? {
              kind: "new",
              email: field("inboxEmail").trim(),
              appPassword: field("inboxPassword"),
            }
          : { kind: "saved", email: inbox },
    });
    // The price moved: re-render with the prices as they are now, so the total shown is the one
    // the next press will be charged.
    if (!result.ok && result.totalCents !== undefined) router.refresh();
    return result;
  }

  return (
    <PanelForm
      action={send}
      onDone={(sent) => router.push(`/dashboard/services/${sent.id}`)}
      submit={priced.lines.length ? `Send request for ${money(priced.totalCents)}` : "Send request"}
      submitting="Sending…"
      onCancel={onCancel}
    >
      {before}

      {own ? (
        <div>
          <label htmlFor={listId} className={LABEL}>
            Your emails, one per line, up to {shown(prices.maxEmails)}
          </label>
          <textarea
            id={listId}
            rows={6}
            value={ownEmails}
            onChange={(e) => setOwnEmails(e.currentTarget.value)}
            required
            spellCheck={false}
            autoComplete="off"
            className={`${FIELD} w-full font-mono`}
          />
          <ListProblems list={own} max={prices.maxEmails} />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Field
            label={`How many, up to ${shown(prices.maxEmails)}`}
            inputMode="numeric"
            value={count}
            onChange={(e) => setCount(e.currentTarget.value.replace(/\D/g, "").slice(0, 5))}
            required
            problem={overCap ? `Ask for at most ${shown(prices.maxEmails)} at a time.` : undefined}
          />
          <p className="text-sm text-[var(--color-muted)]">
            They&rsquo;re made on your own iCloud+ account. We&rsquo;ll DM you to set that up, so
            leave your Apple ID out of this form.
          </p>
        </div>
      )}

      <FieldGroup title={own ? "What to make" : "Also make (optional)"}>
        <Service
          checked={target}
          onChange={setTarget}
          label="Target accounts"
          cents={prices.targetCents}
        />
        <Service
          checked={pkc}
          onChange={setPkc}
          label="Pokémon Center newsletter sign-ups"
          cents={prices.pkcCents}
        />
        {specials.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm text-[var(--color-muted)]">
            {specials.map((special) => (
              <li key={special.id}>
                {special.name}: {describeSpecial(special)}
              </li>
            ))}
          </ul>
        )}
      </FieldGroup>

      <div className="mt-7 flex flex-col gap-3">
        {inboxes.length > 0 && (
          <SelectField
            label={own ? "Inbox your emails arrive in" : "Your iCloud inbox"}
            value={inbox}
            onChange={(e) => setInbox(e.currentTarget.value)}
            required
            problem={
              inboxes.some((one) => one.email === inbox && one.failing)
                ? "Its app password stopped working. Replace it under App passwords first."
                : undefined
            }
          >
            <option value="" disabled>
              Choose an inbox
            </option>
            {inboxes.map((one) => (
              <option key={one.email} value={one.email}>
                {one.email}
              </option>
            ))}
            <option value={NEW_INBOX}>Add another</option>
          </SelectField>
        )}
        {inbox === NEW_INBOX && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                name="inboxEmail"
                label={own ? "Email account yours arrive in" : "Your iCloud email"}
                type="email"
                required
              />
              <Field name="inboxPassword" label="Its app password" type="password" required />
            </div>
            {!own && ICLOUD_SETUP && (
              <a
                href={ICLOUD_SETUP}
                target="_blank"
                rel="noopener noreferrer"
                className="self-start text-sm underline decoration-[var(--color-edge-strong)] underline-offset-2 transition-colors hover:text-white"
              >
                How to get an iCloud app password
              </a>
            )}
          </>
        )}
        <p className="text-sm text-[var(--color-muted)]">
          The person who takes your request reads the sign-up codes there.
        </p>
        <Field name="note" label="Note (optional)" maxLength={MAX_NOTE_LENGTH} />
      </div>

      <RequestTotal lines={priced.lines} special={priced.special} totalCents={priced.totalCents} />
    </PanelForm>
  );
}

/** What's wrong with a pasted list, and how many it holds, since nobody counts 700 lines. */
function ListProblems({ list, max }: { list: ReturnType<typeof parseEmailList>; max: number }) {
  const { emails, invalid, duplicates } = list;
  if (emails.length === 0 && invalid.length === 0) return null;
  return (
    <p className="mt-1 flex flex-wrap gap-x-4 text-xs break-words text-[var(--color-muted)]">
      <span>
        {shown(emails.length)} {plural(emails.length, "email")}
      </span>
      {duplicates > 0 && <span>{shown(duplicates)} repeated, counted once</span>}
      {invalid.length > 0 && (
        <span className="text-[var(--color-warn)]">
          Not an email:{" "}
          {listNames([
            ...invalid.slice(0, 3),
            ...(invalid.length > 3 ? [`${shown(invalid.length - 3)} more`] : []),
          ])}
        </span>
      )}
      {emails.length > max && (
        <span className="text-[var(--color-warn)]">Send at most {shown(max)} at a time.</span>
      )}
    </p>
  );
}

function Service({
  checked,
  onChange,
  label,
  cents,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  cents: number;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2.5 text-sm sm:min-h-6">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
        className="size-4 shrink-0 accent-[var(--color-brand)]"
      />
      <span className="flex-1">{label}</span>
      <span className="text-[var(--color-muted)]">{money(cents)} each</span>
    </label>
  );
}
