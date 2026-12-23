"use client";

import type { ReactNode } from "react";
import type { VaultLoginSummary } from "@/db/queries/vault";
import { siteStoresCardCvv, siteStyle } from "@/lib/sites";
import { saveLogin } from "@/lib/vault/actions";
import { Field } from "@/components/ui/field";
import { PanelForm } from "@/components/ui/side-panel";

/**
 * Add / edit one login that has no profile behind it: a raffle-only profile (an account entered
 * in the retailer's raffles and nothing else), or any login on a retailer where a login is all we
 * hold (`usesProfiles` in sites.ts; none today).
 *
 * The password is write-only, and blank on an edit keeps it. The security code is asked for only
 * where the retailer wants one at checkout on a card saved to the account.
 */
export function LoginForm({
  siteKey,
  login,
  raffleOnly = login?.raffleOnly ?? false,
  before,
  after,
  remove,
  onDone,
  onCancel = onDone,
}: {
  siteKey: string;
  login?: VaultLoginSummary;
  raffleOnly?: boolean;
  before?: ReactNode;
  after?: ReactNode;
  remove?: Parameters<typeof PanelForm>[0]["remove"];
  onDone: () => void;
  onCancel?: () => void;
}) {
  const retailer = siteStyle(siteKey).label;

  return (
    <PanelForm
      action={saveLogin}
      onDone={onDone}
      submit={login ? "Save changes" : raffleOnly ? "Add raffle-only profile" : "Add login"}
      onCancel={onCancel}
      remove={remove}
    >
      <input type="hidden" name="siteKey" value={siteKey} />
      {login && <input type="hidden" name="loginId" value={login.id} />}
      {raffleOnly && <input type="hidden" name="raffleOnly" value="true" />}

      {before}
      <div className="flex flex-col gap-3">
        <Field
          name="email"
          label={`${retailer} email`}
          type="email"
          defaultValue={login?.email}
          required
        />
        <Field
          name="accountPassword"
          label={`${retailer} password`}
          type="password"
          placeholder={login ? "•••••••• saved" : undefined}
          required={!login}
        />
        {siteStoresCardCvv(siteKey) && (
          <Field
            name="cardCvv"
            label={`Security code of the card saved to your ${retailer} account`}
            type="password"
            inputMode="numeric"
            maxLength={4}
            pattern="\d{3,4}"
            title="Three digits, or four on American Express."
            placeholder={login?.hasCvv ? "••• saved" : undefined}
            required={!login}
          />
        )}
        {after}
      </div>
    </PanelForm>
  );
}
