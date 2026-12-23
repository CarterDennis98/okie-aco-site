"use client";

import { useState, useTransition } from "react";
import { CopyBox } from "@/components/services/copy-box";
import { BUTTON_PRIMARY } from "@/components/ui/styles";
import { OFFLINE } from "@/components/ui/use-run";
import { count, plural } from "@/lib/format";
import { revealGenResults, type ResultsReveal } from "@/lib/services/actions";

/**
 * What was made, to take away: the HMEs and the Target logins, or a Premium Bandai request's
 * logins and the email accounts they're on. Fetched on a press rather than rendered into the
 * page, because the logins are decrypted to get here and every reveal is logged.
 */
export function GenResults({ id, number }: { id: string; number: number }) {
  const [shown, setShown] = useState<Extract<ResultsReveal, { ok: true }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, start] = useTransition();

  if (!shown) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          disabled={loading}
          onClick={() =>
            start(async () => {
              const result = await revealGenResults({ id }).catch(() => OFFLINE);
              if (result.ok) setShown(result);
              setError(result.ok ? null : result.error);
            })
          }
          className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-10`}
        >
          {loading ? "Loading…" : "Show accounts"}
        </button>
        {error && (
          <p role="alert" className="text-sm text-[var(--color-warn)]">
            {error}
          </p>
        )}
      </div>
    );
  }

  const lists = [
    { what: "HME", text: shown.hmeEmails, file: "hmes" },
    { what: "Target login", text: shown.targetAccounts, file: "target-accounts" },
    { what: "Premium Bandai login", text: shown.bandaiLogins, file: "bandai-logins" },
    { what: "email account login", text: shown.bandaiEmails, file: "email-accounts" },
  ].filter((list) => list.text);
  const labelled = (text: string, what: string) => {
    const lines = text.split("\n").filter(Boolean).length;
    return `${count(lines)} ${plural(lines, what)}`;
  };
  return (
    <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
      {lists.map(({ what, text, file }) => (
        <CopyBox
          key={file}
          label={labelled(text, what)}
          text={text}
          filename={`okie-request-${number}-${file}.txt`}
        />
      ))}
    </div>
  );
}
