"use client";

import { useState } from "react";
import { listNames } from "@/lib/format";
import { siteImportsValor, siteStoresPassword } from "@/lib/sites";
import { importProfileFile, type ImportResult } from "@/lib/vault/import-actions";
import { profileCount } from "@/lib/vault/profile-status";
import { PanelForm } from "@/components/ui/side-panel";
import { FIELD, LABEL } from "@/components/ui/styles";
import { RetailerPicker } from "@/components/vault/retailer-picker";

/**
 * Bulk import from a bot's profile export: AYCD's, or -- where the retailer takes it
 * (`importsValor`, Pokémon Center) -- Valor's own. The action tells which from the file.
 *
 * Two files, because one isn't enough: a profile export holds cards and addresses but no
 * retailer logins, so a profile for an account this site has never seen needs its password
 * supplied too. Where the retailer keeps no password the logins file isn't asked for, since the
 * action would only drop it.
 *
 * The report names profiles and positions only -- the action never sends a value back.
 */

/** Problems and emails listed before the rest are counted. */
const LISTED = 25;

const FILE = `${FIELD} w-full file:mr-3 file:rounded-control file:border-0 file:bg-[var(--color-elevated)] file:px-2 file:py-1 file:text-sm file:text-[var(--color-fg)]`;

function FileField({
  name,
  label,
  accept,
  required,
}: {
  name: string;
  label: string;
  accept: string;
  required?: boolean;
}) {
  return (
    <label className={LABEL}>
      {label}
      <input
        name={name}
        type="file"
        accept={accept}
        required={required}
        className={`${FILE} mt-1 font-normal`}
      />
    </label>
  );
}

export function ImportProfiles({
  site: startSite,
  siteKeys,
  logos,
  onDone,
}: {
  site: string | null;
  siteKeys: string[];
  logos: Record<string, string | null>;
  onDone: () => void;
}) {
  const [site, setSite] = useState(startSite);
  // How many imports have been tried, which is the file fields' key: they start over after each,
  // because a file edited since it was picked can't be sent again. The retailer stays picked.
  const [tries, setTries] = useState(0);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function send(form: FormData): Promise<ImportResult> {
    const outcome = await importProfileFile(form);
    setTries((n) => n + 1);
    setResult(outcome);
    return outcome;
  }

  return (
    <PanelForm action={send} submit="Import" submitting="Importing…" onCancel={onDone}>
      {result && <Report result={result} />}
      <RetailerPicker siteKeys={siteKeys} logos={logos} value={site} onChange={setSite} />
      {site && <input type="hidden" name="siteKey" value={site} />}
      <div key={tries} className="flex flex-col gap-4">
        <FileField
          name="profiles"
          label={`Profile export from ${site && siteImportsValor(site) ? "AYCD or Valor" : "AYCD"} (.json)`}
          accept=".json,application/json"
          required
        />
        {(!site || siteStoresPassword(site)) && (
          <FileField
            name="accounts"
            label="Logins for any new accounts, one email:password per line (.txt)"
            accept=".txt,.csv,text/plain"
          />
        )}
      </div>
    </PanelForm>
  );
}

function Report({ result }: { result: ImportResult }) {
  const issues = result.issues ?? [];
  const needPassword = result.ok ? result.needPassword : [];
  const left = needPassword.length - LISTED;

  return (
    <div role="status" className="mb-7 flex flex-col gap-2 text-sm break-words">
      {result.ok && (
        <p className="font-semibold text-white">
          {profileCount(result.created)} added, {result.updated} updated
          {result.skipped > 0 && `, ${result.skipped} skipped`}
        </p>
      )}
      {needPassword.length > 0 && (
        <p className="text-[var(--color-warn)]">
          Not added, because their logins are missing:{" "}
          {listNames([...needPassword.slice(0, LISTED), ...(left > 0 ? [`${left} more`] : [])])}.
          Add them to the logins file and import again.
        </p>
      )}
      {issues.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {issues.slice(0, LISTED).map((issue, i) => (
            <li
              key={`${issue.position}-${i}`}
              className={
                issue.severity === "error"
                  ? "text-[var(--color-warn)]"
                  : "text-[var(--color-muted)]"
              }
            >
              {issue.name && `${issue.name}: `}
              {issue.problem}
            </li>
          ))}
          {issues.length > LISTED && (
            <li className="text-[var(--color-muted)]">And {issues.length - LISTED} more</li>
          )}
        </ul>
      )}
    </div>
  );
}
