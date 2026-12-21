"use client";

import { useState } from "react";
import type { VaultLoginSummary } from "@/db/queries/vault";
import { siteStyle } from "@/lib/sites";
import { LoginForm, LoginRow } from "@/components/vault/login-manager";
import { BUTTON_OUTLINE, PANEL } from "@/components/ui/styles";

/**
 * A retailer's RAFFLE-ONLY profiles, under its full ones: logins entered in its raffles and
 * nothing else (VaultAccount.raffleOnly). Target's, since Shikari learned to enter a drawing
 * with an account alone.
 *
 * "Profiles" to the member, as the operator named them, though each is only a login: an email
 * and a password, added, edited, switched off and removed exactly like a login-only retailer's
 * (LoginManager), whose form and row these share. What makes one raffle-only is said once, up
 * front: no address, no card, never run for a product -- and where it does count, which is the
 * raffle sign-up on Target Products, beside the full profiles.
 *
 * Below the full profiles rather than above: those are what most members come to this tab for,
 * and these are the extra entries some of them add.
 *
 * And only beside them: a raffle-only profile's win is checked out with the address and card
 * from one of the member's full profiles, so adding one takes a full profile on file (saveLogin
 * refuses it otherwise). Without one the add button is off and says why; a member who removed
 * their last full profile keeps the raffle-only ones, and is told a win on them couldn't be
 * checked out.
 */
export function RaffleLogins({
  siteKey,
  logins,
  backupIds,
  hasFullProfile,
}: {
  siteKey: string;
  logins: VaultLoginSummary[];
  /** The ones past the main bot's share for the member, entered from the backup. */
  backupIds: Set<string>;
  /** Whether they have a full profile here, switched on or not. */
  hasFullProfile: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const style = siteStyle(siteKey);
  const activeCount = logins.filter((l) => l.active).length;
  const needsId = `raffle-only-needs-${siteKey}`;

  return (
    <section aria-labelledby={`raffle-only-${siteKey}`} className="mt-8">
      <header className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <h3 id={`raffle-only-${siteKey}`} className="text-sm font-semibold text-white">
            Raffle only
          </h3>
          {logins.length > 0 && (
            <span className="text-xs text-[var(--color-muted)]">
              {activeCount} of {logins.length} active
              {backupIds.size > 0 && ` · ${backupIds.size} on backup`}
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={!hasFullProfile}
          aria-describedby={hasFullProfile ? undefined : needsId}
          onClick={() => {
            setAdding((v) => !v);
            setEditing(null);
          }}
          className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
        >
          {adding ? "Cancel" : "Add raffle-only profile"}
        </button>
      </header>

      <p className="mb-4 max-w-2xl text-sm text-[var(--color-muted)]">
        Just a {style.label} account&rsquo;s email and password: no address or card, and never run
        for products. Pick them when you enter a raffle on{" "}
        <span className="text-[var(--color-fg)]">{style.label} Products</span>, alongside your full
        profiles. If one wins, we check out on it with the address and card from one of your full
        profiles, so you need at least one.
      </p>

      {!hasFullProfile && (
        <p
          id={needsId}
          className="mb-4 max-w-2xl rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-4 py-3 text-sm text-[var(--color-fg)]"
        >
          {logins.length === 0
            ? `Add a full ${style.label} profile above before you add a raffle-only one.`
            : `You have no full ${style.label} profile, so a win on one of these couldn’t be checked out. Add a full profile above.`}
        </p>
      )}

      {adding && (
        <div className={`${PANEL} mb-4 max-w-4xl p-5 motion-safe:animate-reveal`}>
          <LoginForm siteKey={siteKey} raffleOnly onDone={() => setAdding(false)} />
        </div>
      )}

      {logins.length === 0 ? (
        <p className={`${PANEL} px-5 py-8 text-center text-sm text-[var(--color-muted)]`}>
          No raffle-only profiles yet.
        </p>
      ) : (
        <ul className={`${PANEL} divide-y divide-[var(--color-edge)] overflow-hidden`}>
          {logins.map((login) =>
            editing === login.id ? (
              <li key={login.id} className="px-4 py-4 sm:px-5">
                <p className="mb-4 text-sm font-semibold break-all text-white">
                  Editing {login.email}
                </p>
                <LoginForm siteKey={siteKey} login={login} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <LoginRow
                key={login.id}
                login={login}
                onBackup={backupIds.has(login.id)}
                onEdit={() => {
                  setEditing(login.id);
                  setAdding(false);
                }}
              />
            ),
          )}
        </ul>
      )}
    </section>
  );
}
