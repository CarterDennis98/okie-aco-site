"use client";

import { useState, useTransition } from "react";
import { BUTTON_OUTLINE, BUTTON_QUIET, FIELD, LABEL, PANEL } from "@/components/ui/styles";
import { revealGenResults } from "@/lib/services/actions";

/**
 * What was made, for the member to take away: the HMEs and the Target logins, or a Premium
 * Bandai request's logins and the email accounts they're on, each with Copy and a .txt download.
 * Fetched on a press rather than rendered into the page, because the logins are decrypted to
 * get here and every reveal is logged.
 */
export function GenResults({
  id,
  number,
  hmeCount,
  targetCount,
  bandaiLoginCount = 0,
  bandaiEmailCount = 0,
}: {
  id: string;
  number: number;
  hmeCount: number;
  targetCount: number;
  bandaiLoginCount?: number;
  bandaiEmailCount?: number;
}) {
  const [shown, setShown] = useState<{
    hmes: string;
    logins: string;
    bandaiLogins: string;
    bandaiEmails: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, start] = useTransition();

  function show() {
    setError(null);
    start(async () => {
      const result = await revealGenResults({ id });
      if (result.ok) {
        setShown({
          hmes: result.hmeEmails,
          logins: result.targetAccounts,
          bandaiLogins: result.bandaiLogins,
          bandaiEmails: result.bandaiEmails,
        });
      } else setError(result.error);
    });
  }

  if (!shown) {
    const ready = [
      hmeCount > 0 ? `${hmeCount} HMEs` : null,
      targetCount > 0 ? `${targetCount} Target logins` : null,
      bandaiLoginCount > 0 ? `${bandaiLoginCount} Premium Bandai login${bandaiLoginCount === 1 ? "" : "s"}` : null,
      bandaiEmailCount > 0 ? `${bandaiEmailCount} email account${bandaiEmailCount === 1 ? "" : "s"}` : null,
    ].filter(Boolean);
    return (
      <div className={`${PANEL} px-5 py-4`}>
        <p className="text-sm text-[var(--color-fg)]">
          {ready.length > 1 ? `${ready.slice(0, -1).join(", ")} and ${ready[ready.length - 1]}` : ready[0]} ready.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" onClick={show} disabled={loading} className={BUTTON_OUTLINE}>
            {loading ? "Loading…" : "Show results"}
          </button>
          <p className="text-xs text-[var(--color-muted)]">Opening these is logged, like an app password.</p>
        </div>
        {error && (
          <p role="alert" className="mt-2 text-sm text-[var(--color-warn)]">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className={`${PANEL} space-y-5 px-5 py-5`}>
      {shown.hmes && (
        <CopyBox
          id={`hmes-${id}`}
          label={`HMEs (${shown.hmes.split("\n").filter(Boolean).length})`}
          text={shown.hmes}
          filename={`okie-request-${number}-hmes.txt`}
        />
      )}
      {shown.logins && (
        <CopyBox
          id={`logins-${id}`}
          label={`Target logins (${shown.logins.split("\n").filter(Boolean).length}) · email:password`}
          text={shown.logins}
          filename={`okie-request-${number}-target-accounts.txt`}
        />
      )}
      {shown.bandaiLogins && (
        <CopyBox
          id={`bandai-logins-${id}`}
          label={`Premium Bandai logins (${shown.bandaiLogins.split("\n").filter(Boolean).length}) · email:password`}
          text={shown.bandaiLogins}
          filename={`okie-request-${number}-bandai-logins.txt`}
        />
      )}
      {shown.bandaiEmails && (
        <CopyBox
          id={`bandai-emails-${id}`}
          label={`Email accounts (${shown.bandaiEmails.split("\n").filter(Boolean).length}) · email:password`}
          text={shown.bandaiEmails}
          filename={`okie-request-${number}-email-accounts.txt`}
        />
      )}
      {!shown.hmes && !shown.logins && !shown.bandaiLogins && !shown.bandaiEmails && (
        <p className="text-sm text-[var(--color-muted)]">No credentials on this request.</p>
      )}
      {shown.logins && (
        <p className="text-xs text-[var(--color-muted)]">
          Generated Target accounts aren&rsquo;t added to your profiles — add the ones you want under
          Target on the Profiles page.
        </p>
      )}
      {shown.bandaiLogins && (
        <p className="text-xs text-[var(--color-muted)]">
          These Premium Bandai accounts aren&rsquo;t added to your profiles — add the ones you want
          under Premium Bandai on the Profiles page.
        </p>
      )}
    </div>
  );
}

export function CopyBox({ id, label, text, filename }: { id: string; label: string; text: string; filename: string }) {
  const [copied, setCopied] = useState(false);

  function copy() {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  function download() {
    const url = URL.createObjectURL(new Blob([`${text}\n`], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label htmlFor={id} className={LABEL}>
          {label}
        </label>
        <div className="mb-1 flex items-center gap-3">
          <button type="button" onClick={copy} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
            {copied ? "Copied" : "Copy"}
          </button>
          <button type="button" onClick={download} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
            Download .txt
          </button>
        </div>
      </div>
      <textarea id={id} readOnly rows={8} value={text} spellCheck={false} className={`${FIELD} w-full font-mono`} />
    </div>
  );
}
