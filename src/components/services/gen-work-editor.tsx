"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { BUTTON_OUTLINE_SM, BUTTON_PRIMARY, BUTTON_QUIET, FIELD, LABEL, PANEL } from "@/components/ui/styles";
import { revealGenResults } from "@/lib/services/actions";
import { saveGenWork } from "@/lib/services/staff-actions";
import { parseAccountLines, parseEmailList } from "@/lib/services/request-input";

/**
 * Where whoever claimed a paid request hands the work back: the HMEs made, the Target logins,
 * and a tick for the Pokémon Center sign-ups. Saved as often as needed; the member sees nothing
 * of it until the request is closed.
 *
 * The HMEs are plain addresses, so the box opens with what's saved. The Target logins are
 * encrypted and never sent to the page unasked: new lines are ADDED to what's saved by default,
 * and "Load saved logins" decrypts them (logged) for a full edit.
 */
export function GenWorkEditor({
  id,
  emailSource,
  emailCount,
  wantsTarget,
  wantsPkc,
  savedHmes,
  targetDelivered,
  pkcDone,
}: {
  id: string;
  emailSource: "HME" | "OWN";
  emailCount: number;
  wantsTarget: boolean;
  wantsPkc: boolean;
  savedHmes: string | null;
  targetDelivered: number;
  pkcDone: boolean;
}) {
  const router = useRouter();
  const [hmes, setHmes] = useState(savedHmes ?? "");
  const [logins, setLogins] = useState("");
  const [mode, setMode] = useState<"append" | "replace">("append");
  const [pkc, setPkc] = useState(pkcDone);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [saving, startSaving] = useTransition();
  const [loading, startLoading] = useTransition();

  const hmeList = useMemo(() => parseEmailList(hmes), [hmes]);
  const loginList = useMemo(() => parseAccountLines(logins), [logins]);

  function loadSaved() {
    setMessage(null);
    startLoading(async () => {
      const result = await revealGenResults({ id });
      if (!result.ok) {
        setMessage({ tone: "error", text: result.error });
        return;
      }
      setLogins(result.targetAccounts);
      setMode("replace");
    });
  }

  function save() {
    setMessage(null);
    startSaving(async () => {
      const result = await saveGenWork({
        id,
        hmeEmails: emailSource === "HME" ? hmes : "",
        targetAccounts: wantsTarget ? logins : "",
        targetMode: mode,
        pkcDone: wantsPkc && pkc,
      });
      if (!result.ok) {
        setMessage({ tone: "error", text: result.error });
        return;
      }
      setMessage({ tone: "ok", text: result.message ?? "Saved." });
      // Saved, so the box no longer holds anything unsaved: back to adding.
      setLogins("");
      setMode("append");
      router.refresh();
    });
  }

  return (
    <div className={`${PANEL} space-y-6 px-5 py-5`}>
      {emailSource === "HME" && (
        <div>
          <label htmlFor="work-hmes" className={LABEL}>
            HMEs made, one per line
          </label>
          <textarea
            id="work-hmes"
            rows={8}
            value={hmes}
            onChange={(e) => setHmes(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            className={`${FIELD} w-full font-mono`}
          />
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            <span className="tabular-nums text-[var(--color-fg)]">{hmeList.emails.length}</span> of{" "}
            {emailCount} asked for
            {hmeList.duplicates > 0 && ` · ${hmeList.duplicates} repeated, kept once`}
            {hmeList.invalid.length > 0 && (
              <span className="text-[var(--color-warn)]">
                {" "}
                · not an email: {hmeList.invalid.slice(0, 3).join(", ")}
              </span>
            )}
          </p>
        </div>
      )}

      {wantsTarget && (
        <div>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <label htmlFor="work-logins" className={LABEL}>
              Target logins, email:password per line
            </label>
            {targetDelivered > 0 && mode === "append" && (
              <button
                type="button"
                disabled={loading}
                onClick={loadSaved}
                className={`${BUTTON_QUIET} mb-1 min-h-11 px-1 sm:min-h-0`}
              >
                {loading ? "Loading…" : `Load the ${targetDelivered} saved to edit`}
              </button>
            )}
          </div>
          <textarea
            id="work-logins"
            rows={8}
            value={logins}
            onChange={(e) => setLogins(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            placeholder={"name1@icloud.com:Password123!\nname2@icloud.com:Password456!"}
            className={`${FIELD} w-full font-mono`}
          />
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            {mode === "append" ? (
              <>
                <span className="tabular-nums text-[var(--color-fg)]">{targetDelivered}</span> saved
                {loginList.accounts.length > 0 && (
                  <>
                    {" "}
                    · <span className="tabular-nums text-[var(--color-fg)]">{loginList.accounts.length}</span> to
                    add (a saved email pasted again is replaced)
                  </>
                )}
              </>
            ) : (
              <>
                Editing the full list:{" "}
                <span className="tabular-nums text-[var(--color-fg)]">{loginList.accounts.length}</span> will
                be saved, replacing what&rsquo;s there.{" "}
                <button
                  type="button"
                  onClick={() => {
                    setLogins("");
                    setMode("append");
                  }}
                  className="underline underline-offset-2 hover:text-[var(--color-fg)]"
                >
                  Discard
                </button>
              </>
            )}
            {loginList.invalid.length > 0 && (
              <span className="text-[var(--color-warn)]">
                {" "}
                · not email:password on line {loginList.invalid.slice(0, 3).map((bad) => bad.line).join(", ")}
              </span>
            )}
          </p>
        </div>
      )}

      {wantsPkc && (
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={pkc}
            onChange={(e) => setPkc(e.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand)]"
          />
          <span>
            <span className="block text-sm font-medium text-[var(--color-fg)]">
              Pokémon Center sign-ups done
            </span>
            <span className="block text-xs text-[var(--color-muted)]">
              All {emailCount} emails signed up to the newsletter.
            </span>
          </span>
        </label>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={saving} className={BUTTON_PRIMARY}>
          {saving ? "Saving…" : "Save progress"}
        </button>
        {mode === "replace" && (
          <button
            type="button"
            onClick={() => {
              setLogins("");
              setMode("append");
            }}
            className={BUTTON_OUTLINE_SM}
          >
            Stop editing logins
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
