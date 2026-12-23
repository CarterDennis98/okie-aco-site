"use client";

import { useId, useState, type ReactNode } from "react";
import { CopyBox } from "@/components/services/copy-box";
import { useUnsavedWork } from "@/components/services/unsaved-work";
import { BUTTON_PRIMARY, BUTTON_QUIET, FIELD, LABEL } from "@/components/ui/styles";
import { MessageLine, OFFLINE, useRun, type RunResult } from "@/components/ui/use-run";
import { listNames, plural } from "@/lib/format";
import { revealGenResults, type ResultsReveal } from "@/lib/services/actions";
import { parseAccountLines, parseEmailList } from "@/lib/services/request-input";
import { saveBandaiWork, saveGenWork } from "@/lib/services/staff-actions";

/**
 * Where whoever claimed a paid request hands back what they made. Saved as often as needed; the
 * member sees none of it until the request is marked done.
 *
 * HMEs are plain addresses, so their box opens with what's saved. Logins are encrypted and never
 * sent to the page unasked: what's typed is ADDED to the saved ones, and "Edit saved logins"
 * decrypts them (logged) for a full edit.
 */

/** append: what's in a logins box is added to the saved ones. replace: it's all of them. */
type Mode = "append" | "replace";

/** The Services team's: HMEs, Target logins, and whether the Pokémon Center sign-ups are done. */
export function WorkForm({
  id,
  number,
  count,
  memberName,
  wantsHmes,
  wantsTarget,
  wantsPkc,
  ownEmails,
  savedHmes,
  savedTargets,
  pkcDone,
}: {
  id: string;
  number: number;
  /** How many of each were asked for. */
  count: number;
  memberName: string;
  wantsHmes: boolean;
  wantsTarget: boolean;
  wantsPkc: boolean;
  /** The member's own list, when the work is on that instead of new HMEs. */
  ownEmails: string | null;
  savedHmes: string | null;
  savedTargets: number;
  pkcDone: boolean;
}) {
  const [hmes, setHmes] = useState(savedHmes ?? "");
  const [targets, setTargets] = useState("");
  const [pkc, setPkc] = useState(pkcDone);
  const [mode, setMode] = useState<Mode>("append");
  const list = parseEmailList(hmes);

  return (
    <Work
      id={id}
      saved={savedTargets}
      mode={mode}
      setMode={setMode}
      save={() =>
        saveGenWork({
          id,
          hmeEmails: wantsHmes ? hmes : "",
          targetAccounts: wantsTarget ? targets : "",
          targetMode: mode,
          pkcDone: wantsPkc && pkc,
        })
      }
      fill={(logins) => setTargets(logins?.targetAccounts ?? "")}
    >
      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
        {ownEmails && (
          <CopyBox
            label={`${memberName}’s ${count} emails`}
            text={ownEmails}
            filename={`okie-request-${number}-emails.txt`}
          />
        )}
        {wantsHmes && (
          <Lines
            label="HMEs, one per line"
            value={hmes}
            onChange={setHmes}
            tally={`${list.emails.length} of ${count}`}
            repeated={list.duplicates}
            problem={
              list.invalid.length > 0 && `Not an email: ${listNames(list.invalid.slice(0, 3))}`
            }
          />
        )}
        {wantsTarget && (
          <Logins
            what="Target logins"
            value={targets}
            onChange={setTargets}
            saved={savedTargets}
            count={count}
            mode={mode}
          />
        )}
      </div>
      {wantsPkc && (
        <label className="mt-4 flex min-h-11 w-fit cursor-pointer items-center gap-2.5 text-sm first:mt-0 sm:min-h-8">
          <input
            type="checkbox"
            checked={pkc}
            onChange={(event) => setPkc(event.currentTarget.checked)}
            className="size-4 accent-[var(--color-brand)]"
          />
          All {count} Pokémon Center sign-ups done
        </label>
      )}
    </Work>
  );
}

/** peacemaker's: the Premium Bandai logins, and the email accounts they're on. */
export function BandaiWorkForm({
  id,
  count,
  savedLogins,
  savedEmails,
}: {
  id: string;
  count: number;
  savedLogins: number;
  savedEmails: number;
}) {
  const [logins, setLogins] = useState("");
  const [emails, setEmails] = useState("");
  const [mode, setMode] = useState<Mode>("append");
  return (
    <Work
      id={id}
      saved={savedLogins + savedEmails}
      mode={mode}
      setMode={setMode}
      save={() => saveBandaiWork({ id, emails, logins, mode })}
      fill={(saved) => {
        setLogins(saved?.bandaiLogins ?? "");
        setEmails(saved?.bandaiEmails ?? "");
      }}
    >
      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
        <Logins
          what="Premium Bandai logins"
          value={logins}
          onChange={setLogins}
          saved={savedLogins}
          count={count}
          mode={mode}
        />
        <Logins
          what="email account logins"
          value={emails}
          onChange={setEmails}
          saved={savedEmails}
          count={count}
          mode={mode}
        />
      </div>
    </Work>
  );
}

/** The form around the boxes: Save, and the switch to editing the logins already saved. */
function Work({
  id,
  saved,
  mode,
  setMode,
  save,
  fill,
  children,
}: {
  id: string;
  /** How many logins are saved. */
  saved: number;
  mode: Mode;
  setMode: (mode: Mode) => void;
  save: () => Promise<RunResult>;
  /** Puts the saved logins in their boxes, or empties them. */
  fill: (logins: Extract<ResultsReveal, { ok: true }> | null) => void;
  children: ReactNode;
}) {
  const { pending, message, setMessage, run } = useRun();
  const [, setUnsaved] = useUnsavedWork();
  const [loading, setLoading] = useState(false);

  function add() {
    fill(null);
    setMode("append");
  }

  async function edit() {
    setMessage(null);
    setLoading(true);
    const result = await revealGenResults({ id }).catch(() => OFFLINE);
    setLoading(false);
    if (!result.ok) {
      setMessage({ ok: false, text: result.error });
      return;
    }
    fill(result);
    setMode("replace");
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        // Saved, so the logins boxes hold nothing unsaved: back to adding.
        run(save, () => {
          add();
          setUnsaved(false);
          setMessage({ ok: true, text: "Saved" });
        });
      }}
      onChange={() => {
        setUnsaved(true);
        setMessage(null);
      }}
    >
      {children}
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
        <button
          type="submit"
          disabled={pending || loading}
          className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-10`}
        >
          {pending ? "Saving…" : "Save"}
        </button>
        {(mode === "replace" || saved > 0) && (
          <button
            type="button"
            disabled={pending || loading}
            onClick={mode === "replace" ? add : edit}
            className={`${BUTTON_QUIET} min-h-11 sm:min-h-10`}
          >
            {loading ? "Loading…" : mode === "replace" ? "Stop editing" : "Edit saved logins"}
          </button>
        )}
        <MessageLine message={message} />
      </div>
    </form>
  );
}

/** A box of `email:password` lines. */
function Logins({
  what,
  value,
  onChange,
  saved,
  count,
  mode,
}: {
  what: string;
  value: string;
  onChange: (value: string) => void;
  saved: number;
  count: number;
  mode: Mode;
}) {
  const { accounts, duplicates, invalid } = parseAccountLines(value);
  const adding = mode === "append";
  const name = adding && saved > 0 ? `More ${what}` : `${what[0].toUpperCase()}${what.slice(1)}`;
  return (
    <Lines
      label={`${name}, email:password per line`}
      value={value}
      onChange={onChange}
      tally={
        adding
          ? `${saved} of ${count} saved${accounts.length > 0 ? `, ${accounts.length} to add` : ""}`
          : `${accounts.length} of ${count}`
      }
      hint={adding && saved > 0 ? "A saved email added again gets the new password" : undefined}
      repeated={duplicates}
      problem={
        invalid.length > 0 &&
        `Not email:password: ${plural(invalid.length, "line")} ${listNames(
          invalid.slice(0, 3).map((bad) => String(bad.line)),
        )}`
      }
    />
  );
}

function Lines({
  label,
  value,
  onChange,
  tally,
  hint,
  repeated,
  problem,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** "120 of 200" */
  tally: string;
  hint?: string;
  repeated: number;
  problem: string | false;
}) {
  const id = useId();
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <label htmlFor={id} className={LABEL}>
          {label}
        </label>
        <span data-tip={hint} className="mb-1 text-xs text-[var(--color-muted)] tabular-nums">
          {tally}
        </span>
      </div>
      <textarea
        id={id}
        rows={10}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        spellCheck={false}
        autoComplete="off"
        className={`${FIELD} w-full font-mono`}
      />
      {(problem || repeated > 0) && (
        <p className="mt-1 flex flex-wrap gap-x-4 text-xs break-words text-[var(--color-warn)]">
          {problem && <span>{problem}</span>}
          {repeated > 0 && <span>{repeated} repeated, kept once</span>}
        </p>
      )}
    </div>
  );
}
