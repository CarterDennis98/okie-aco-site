"use client";

import { useActionState, useState } from "react";
import { importProfileFile, type ImportResult } from "@/lib/vault/import-actions";
import {
  siteImportsValor,
  siteProfilesPerAccount,
  siteStoresPassword,
  siteStyle,
} from "@/lib/sites";
import { keepFields } from "@/components/ui/keep-fields";
import {
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  FIELD,
  LABEL,
  PANEL,
  SECTION_BAR,
  SECTION_TITLE,
} from "@/components/ui/styles";

/**
 * Bulk import from a bot's profile export: AYCD's, or -- where the retailer takes it
 * (`importsValor`, Pokémon Center) -- Valor's own.
 *
 * The counterpart to the operator's export, so a member who already keeps fifteen
 * profiles in AYCD Toolbox, or in their own Valor, doesn't retype them. Nobody is asked
 * which format a file is: the action reads that from the file, and this only says where
 * Valor's is taken.
 *
 * Two files, because one isn't enough: a profile export holds cards and addresses but no
 * retailer logins, so a profile for an account this site has never seen needs its
 * password supplied too. The copy says that up front rather than letting someone upload,
 * wait, and then be told half their profiles were skipped. Where the retailer keeps no
 * password -- guest checkout on Pokémon Center, the email-only logins on Mattel -- the
 * logins file isn't offered at all, since the action would only drop it.
 *
 * The result panel reports per-profile problems by NAME AND POSITION only -- the action
 * never sends a value back, and this never asks for one.
 */

/** The shared field at full width, with the file inputs' own button styled to match. */
const field = `${FIELD} w-full file:mr-3 file:rounded-control file:border-0 file:bg-[var(--color-elevated)] file:px-2 file:py-1 file:text-xs file:text-[var(--color-fg)]`;
/** A button's touch height: 44px on a phone, its own from `sm` up. */
const touch = "inline-flex min-h-11 items-center sm:min-h-0";

export function ImportProfiles({ siteKeys }: { siteKeys: string[] }) {
  const [open, setOpen] = useState(false);
  // Decides what the form SAYS about the files, never what is accepted -- the action checks
  // the retailer against the file for itself.
  const [site, setSite] = useState("");
  // How many imports have been tried, which is the file fields' key: they start over after each,
  // because a file edited since it was picked can't be sent again. The retailer stays picked.
  const [tries, setTries] = useState(0);

  const [state, formAction, pending] = useActionState(
    async (_previous: ImportResult | null, formData: FormData) => {
      const result = await importProfileFile(formData);
      setTries((n) => n + 1);
      return result;
    },
    null,
  );

  const valorSites = siteKeys.filter((key) => siteImportsValor(key));
  const valorWhere = new Intl.ListFormat("en", { type: "conjunction" }).format(
    valorSites.map((key) => siteStyle(key).label),
  );
  // Offered until a retailer is picked, as it always was; hidden once one that keeps no
  // password is.
  const wantsLogins = !site || siteStoresPassword(site);
  const perLogin = siteProfilesPerAccount(site);

  return (
    <section className="mt-12">
      <h2 className={`${SECTION_TITLE} mb-2`}>
        <span aria-hidden className={SECTION_BAR} />
        {valorSites.length > 0 ? "Import from AYCD or Valor" : "Import from AYCD"}
      </h2>
      <p className="mb-4 max-w-2xl text-sm text-[var(--color-muted)]">
        Already have your profiles in AYCD Toolbox
        {valorSites.length > 0 && `, or in Valor for ${valorWhere}`}? Export them and upload the
        file here instead of adding each one by hand. Profiles you already have are matched by email
        and updated; anything new is added with the next name in your sequence.
      </p>

      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`${BUTTON_OUTLINE_SM} ${touch}`}
        >
          Import a file
        </button>
      ) : (
        <form
          action={formAction}
          onSubmit={keepFields(formAction)}
          className={`${PANEL} max-w-4xl p-4 motion-safe:animate-reveal`}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="siteKey" className={LABEL}>
                Retailer
              </label>
              <select
                id="siteKey"
                name="siteKey"
                value={site}
                onChange={(event) => setSite(event.target.value)}
                className={field}
                required
              >
                <option value="" disabled>
                  Pick one
                </option>
                {siteKeys.map((key) => (
                  <option key={key} value={key}>
                    {siteStyle(key).label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-[var(--color-muted)]">
                A profile export doesn&rsquo;t say which store it&rsquo;s for, so pick it here.
              </p>
            </div>

            <div className={wantsLogins ? undefined : "sm:col-span-2"}>
              <label htmlFor="profiles" className={LABEL}>
                Profiles <span className="font-normal">(.json)</span>
              </label>
              <input
                key={tries}
                id="profiles"
                name="profiles"
                type="file"
                accept=".json,application/json"
                required
                className={field}
              />
              <p className="mt-1 text-xs text-[var(--color-muted)]">
                {siteImportsValor(site)
                  ? "AYCD’s profile export, or Valor’s own — either works as it is."
                  : "The profile export from AYCD Toolbox."}
                {/* The intro's "matched by email" is the rule everywhere else. */}
                {perLogin > 1 &&
                  ` One email can be on up to ${perLogin} ${siteStyle(site).label} profiles with a different card on each, so these are matched by email and card.`}
              </p>
            </div>

            {wantsLogins && (
              <div>
                <label htmlFor="accounts" className={LABEL}>
                  Logins <span className="font-normal">(optional, .txt)</span>
                </label>
                <input
                  key={tries}
                  id="accounts"
                  name="accounts"
                  type="file"
                  accept=".txt,.csv,text/plain"
                  className={field}
                />
                <p className="mt-1 text-xs text-[var(--color-muted)]">
                  One <code>email:password</code> per line (<code>email:::password</code> and{" "}
                  <code>email;password</code> work too). Needed only for accounts we don&rsquo;t
                  already have — the profile export doesn&rsquo;t include logins.
                </p>
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="submit" disabled={pending} className={`${BUTTON_PRIMARY} ${touch}`}>
              {pending ? "Importing…" : "Import"}
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className={`${BUTTON_QUIET} ${touch}`}
            >
              Cancel
            </button>
            <span className="text-xs text-[var(--color-muted)]">
              Card numbers and security codes are encrypted on arrival and never shown again.
            </span>
          </div>
        </form>
      )}

      {state && <ImportReport result={state} />}
    </section>
  );
}

function ImportReport({ result }: { result: ImportResult }) {
  if (!result.ok) {
    return (
      <div
        role="alert"
        className="mt-4 rounded-panel border border-[var(--color-brand)]/40 bg-[var(--color-brand)]/10 px-4 py-3"
      >
        <p className="text-sm font-semibold text-white">{result.error}</p>
        {result.issues && result.issues.length > 0 && <IssueList issues={result.issues} />}
      </div>
    );
  }

  const { created, updated, skipped, needPassword, issues } = result;

  return (
    <div className={`${PANEL} mt-4 px-4 py-3`}>
      <p className="text-sm font-semibold text-white">
        {created} added · {updated} updated
        {skipped > 0 && ` · ${skipped} skipped`}
      </p>

      {needPassword.length > 0 && (
        <div className="mt-2 text-xs text-[var(--color-warn)]">
          <p>
            {needPassword.length} account{needPassword.length === 1 ? "" : "s"} had no login, so
            those profiles weren&rsquo;t created. Add them to a logins file and import again:
          </p>
          <ul className="mt-1 list-inside list-disc text-[var(--color-muted)]">
            {needPassword.slice(0, 8).map((email) => (
              <li key={email}>{email}</li>
            ))}
            {needPassword.length > 8 && <li>and {needPassword.length - 8} more</li>}
          </ul>
        </div>
      )}

      {issues.length > 0 && <IssueList issues={issues} />}

      {created + updated > 0 && (
        <p className="mt-2 text-xs text-[var(--color-muted)]">
          Reload the page to see them in the lists above.
        </p>
      )}
    </div>
  );
}

function IssueList({
  issues,
}: {
  issues: { position: number; name: string; problem: string; severity: string }[];
}) {
  return (
    <ul className="mt-2 space-y-1 text-xs">
      {issues.slice(0, 25).map((issue, i) => (
        <li
          key={`${issue.position}-${i}`}
          className={
            issue.severity === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"
          }
        >
          {issue.name && <span className="font-medium">{issue.name}</span>}
          {issue.name && " — "}
          {issue.problem}
        </li>
      ))}
      {issues.length > 25 && (
        <li className="text-[var(--color-muted)]">and {issues.length - 25} more</li>
      )}
    </ul>
  );
}
