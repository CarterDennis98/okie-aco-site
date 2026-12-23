"use client";

import { useId, useState } from "react";
import { siteStyle } from "@/lib/sites";
import { count, plural } from "@/lib/format";
import { PASTE_LIMIT } from "@/lib/vault/account-format";
import { addRaffleLogins, type RaffleLoginPasteResult } from "@/lib/vault/actions";
import { PanelForm } from "@/components/ui/side-panel";
import { FIELD, LABEL } from "@/components/ui/styles";

/**
 * Several raffle-only profiles at once: a list pasted one `email:password` per line, the way a
 * member's accounts are usually written down already (addRaffleLogins).
 *
 * When some lines aren't added, those alone stay in the box, renumbered to where they now sit,
 * with why above: a partial paste is put right by fixing a line and pressing Add again, and
 * nothing already added is sent twice. The lines kept are the browser's own copy of what it sent
 * -- the server answers with line numbers and emails, never a password.
 *
 * Spellcheck is off, with the browser's other help: enhanced spellcheck sends what is typed to
 * the browser maker's servers, and half of every line here is a password.
 */

/** Skipped lines given a reason. The rest are in the box too, and the next press gives theirs. */
const REASONS_SHOWN = 50;

type Added = Extract<RaffleLoginPasteResult, { ok: true }>;

export function RafflePaste({ siteKey, onDone }: { siteKey: string; onDone: () => void }) {
  const id = useId();
  const [accounts, setAccounts] = useState("");
  const [result, setResult] = useState<Added | null>(null);

  async function add(form: FormData): Promise<RaffleLoginPasteResult> {
    const outcome = await addRaffleLogins(form);
    if (!outcome.ok || outcome.skipped.length === 0) return outcome;
    const sent = String(form.get("accounts") ?? "").split(/\r?\n/);
    setAccounts(outcome.skipped.map((skip) => sent[skip.line - 1] ?? "").join("\n"));
    return { ...outcome, skipped: outcome.skipped.map((skip, i) => ({ ...skip, line: i + 1 })) };
  }

  return (
    <PanelForm
      action={add}
      onDone={(outcome) => {
        if (outcome.skipped.length === 0) onDone();
        else setResult(outcome);
      }}
      submit="Add raffle-only profiles"
      submitting="Adding…"
      onCancel={onDone}
    >
      <input type="hidden" name="siteKey" value={siteKey} />
      {result && <Skipped result={result} />}
      <label htmlFor={id} className={LABEL}>
        {siteStyle(siteKey).label} accounts, one email:password per line, up to {count(PASTE_LIMIT)}
      </label>
      <textarea
        id={id}
        name="accounts"
        value={accounts}
        onChange={(event) => setAccounts(event.target.value)}
        required
        rows={14}
        placeholder={"first@example.com:password\nsecond@example.com:password"}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        className={`${FIELD} w-full font-mono`}
      />
    </PanelForm>
  );
}

function Skipped({ result: { added, skipped } }: { result: Added }) {
  return (
    <div role="status" className="mb-5 text-sm">
      <p className="font-semibold text-white">
        {count(added)} added. Fix {plural(skipped.length, "this line", "these lines")} and add
        again.
      </p>
      <ul className="mt-2 flex flex-col gap-1.5">
        {skipped.slice(0, REASONS_SHOWN).map((skip) => (
          <li key={skip.line} className="break-words text-[var(--color-warn)]">
            Line {skip.line}
            {skip.email && ` (${skip.email})`}: {skip.problem}
          </li>
        ))}
        {skipped.length > REASONS_SHOWN && (
          <li className="text-[var(--color-muted)]">
            And {count(skipped.length - REASONS_SHOWN)} more
          </li>
        )}
      </ul>
    </div>
  );
}
