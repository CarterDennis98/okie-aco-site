"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import {
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  FIELD,
  LABEL,
  PANEL,
} from "@/components/ui/styles";
import { revealGenResults } from "@/lib/services/actions";
import { saveBandaiWork } from "@/lib/services/staff-actions";
import { parseAccountLines, type AccountList } from "@/lib/services/request-input";

/**
 * Where peacemaker hands back a paid Premium Bandai request: the email accounts the accounts are
 * on, and the Premium Bandai logins, `email:password` per line each. The member sees neither
 * until the request is closed.
 *
 * Both lists are encrypted and never sent to the page unasked, as the Target logins aren't: new
 * lines are ADDED to what's saved by default, and loading the saved lists (logged) opens them
 * for a full edit.
 */
export function BandaiWorkEditor({
  id,
  count,
  emailsDelivered,
  loginsDelivered,
}: {
  id: string;
  /** How many accounts were asked for. */
  count: number;
  emailsDelivered: number;
  loginsDelivered: number;
}) {
  const router = useRouter();
  const [emails, setEmails] = useState("");
  const [logins, setLogins] = useState("");
  const [mode, setMode] = useState<"append" | "replace">("append");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [saving, startSaving] = useTransition();
  const [loading, startLoading] = useTransition();

  const emailList = useMemo(() => parseAccountLines(emails), [emails]);
  const loginList = useMemo(() => parseAccountLines(logins), [logins]);

  function stopEditing() {
    setEmails("");
    setLogins("");
    setMode("append");
  }

  function loadSaved() {
    setMessage(null);
    startLoading(async () => {
      const result = await revealGenResults({ id });
      if (!result.ok) {
        setMessage({ tone: "error", text: result.error });
        return;
      }
      setEmails(result.bandaiEmails);
      setLogins(result.bandaiLogins);
      setMode("replace");
    });
  }

  function save() {
    setMessage(null);
    startSaving(async () => {
      const result = await saveBandaiWork({ id, emails, logins, mode });
      if (!result.ok) {
        setMessage({ tone: "error", text: result.error });
        return;
      }
      setMessage({ tone: "ok", text: result.message ?? "Saved." });
      // Saved, so the boxes no longer hold anything unsaved: back to adding.
      stopEditing();
      router.refresh();
    });
  }

  return (
    <div className={`${PANEL} space-y-6 px-5 py-5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[var(--color-muted)]">
          {count} account{count === 1 ? "" : "s"} asked for. Each list is one{" "}
          <span className="font-mono text-[var(--color-fg)]">email:password</span> per line.
        </p>
        {emailsDelivered + loginsDelivered > 0 && mode === "append" && (
          <button
            type="button"
            disabled={loading}
            onClick={loadSaved}
            className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}
          >
            {loading ? "Loading…" : "Load what's saved to edit"}
          </button>
        )}
      </div>

      <AccountBox
        id="work-bandai-logins"
        label="Premium Bandai logins"
        value={logins}
        onChange={setLogins}
        list={loginList}
        saved={loginsDelivered}
        mode={mode}
        placeholder={"gundam.fan01@example.com:BandaiPass1!\ngundam.fan02@example.com:BandaiPass2!"}
      />
      <AccountBox
        id="work-bandai-emails"
        label="Email accounts they're on"
        hint="So the member can read Premium Bandai's mail: order confirmations, codes, shipping."
        value={emails}
        onChange={setEmails}
        list={emailList}
        saved={emailsDelivered}
        mode={mode}
        placeholder={"gundam.fan01@example.com:MailPass1!\ngundam.fan02@example.com:MailPass2!"}
      />

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={saving} className={BUTTON_PRIMARY}>
          {saving ? "Saving…" : "Save progress"}
        </button>
        {mode === "replace" && (
          <button type="button" onClick={stopEditing} className={BUTTON_OUTLINE_SM}>
            Stop editing
          </button>
        )}
        {message && (
          <p
            role={message.tone === "error" ? "alert" : "status"}
            className={`text-sm ${message.tone === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
          >
            {message.text}
          </p>
        )}
      </div>
    </div>
  );
}

function AccountBox({
  id,
  label,
  hint,
  value,
  onChange,
  list,
  saved,
  mode,
  placeholder,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  list: AccountList;
  saved: number;
  mode: "append" | "replace";
  placeholder: string;
}) {
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {hint && <p className="-mt-0.5 mb-1.5 text-xs text-[var(--color-muted)]">{hint}</p>}
      <textarea
        id={id}
        rows={7}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
        autoComplete="off"
        placeholder={placeholder}
        className={`${FIELD} w-full font-mono`}
      />
      <p className="mt-1 text-xs text-[var(--color-muted)]">
        {mode === "append" ? (
          <>
            <span className="tabular-nums text-[var(--color-fg)]">{saved}</span> saved
            {list.accounts.length > 0 && (
              <>
                {" "}
                ·{" "}
                <span className="tabular-nums text-[var(--color-fg)]">
                  {list.accounts.length}
                </span>{" "}
                to add (an email already saved is replaced)
              </>
            )}
          </>
        ) : (
          <>
            Editing the full list:{" "}
            <span className="tabular-nums text-[var(--color-fg)]">{list.accounts.length}</span> will
            be saved, replacing what&rsquo;s there.
          </>
        )}
        {list.duplicates > 0 && ` · ${list.duplicates} repeated, kept once`}
        {list.invalid.length > 0 && (
          <span className="text-[var(--color-warn)]">
            {" "}
            · not email:password on line{" "}
            {list.invalid
              .slice(0, 3)
              .map((bad) => bad.line)
              .join(", ")}
          </span>
        )}
      </p>
    </div>
  );
}
