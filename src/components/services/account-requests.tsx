"use client";

import { useState, type ReactNode } from "react";
import { BandaiRequestForm } from "@/components/services/bandai-request-form";
import { EmailRequestForm, type RequestInbox } from "@/components/services/gen-request-form";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { SidePanel } from "@/components/ui/side-panel";
import { BUTTON_PRIMARY, LABEL } from "@/components/ui/styles";
import { TILE_OFF, TILE_ON } from "@/components/vault/retailer-picker";
import { money } from "@/lib/money";
import { BANDAI_PRICES, type GenPrices, type GenSpecialRule } from "@/lib/services/pricing";

/**
 * The Account requests tab: what the member has asked the team to make -- iCloud HMEs, Target
 * accounts, Pokémon Center sign-ups, Premium Bandai accounts -- and a panel to ask for more.
 *
 * Sending one opens its page, which says what happens next. Whoever works the queue has it in
 * the menu.
 */

type Kind = "HME" | "OWN" | "BANDAI";

export function AccountRequests({
  tabs,
  prices,
  specials,
  inboxes,
  list,
}: {
  tabs: PageTab[];
  prices: GenPrices;
  specials: GenSpecialRule[];
  /** The member's saved app passwords: a request for emails needs one of them, or a new one. */
  inboxes: RequestInbox[];
  /** Their requests, rendered on the server; null with none. */
  list: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  const [kind, setKind] = useState<Kind>("HME");
  const close = () => setAsking(false);

  const ask = (
    <button
      type="button"
      onClick={() => setAsking(true)}
      className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-10`}
    >
      Request accounts
    </button>
  );
  const picker = (
    <KindPicker
      value={kind}
      onChange={setKind}
      choices={[
        { kind: "HME", title: "iCloud HMEs", price: `${money(prices.hmeCents)} each` },
        { kind: "OWN", title: "Accounts on my own emails", price: "Priced per account" },
        {
          kind: "BANDAI",
          title: "Premium Bandai accounts",
          price: `${money(BANDAI_PRICES.unitCents)} each, ${money(BANDAI_PRICES.bulkUnitCents)} each from ${BANDAI_PRICES.bulkFrom}`,
        },
      ]}
    />
  );

  return (
    <>
      <PageTabs title="Profiles" tabs={tabs} action={list && ask} />
      {list ? (
        <>
          <div className="mt-5 sm:hidden">{ask}</div>
          <div className="mt-5">{list}</div>
        </>
      ) : (
        <div className="py-20 text-center">
          <p className="mx-auto mb-5 max-w-md text-xl font-bold tracking-tight text-balance text-white">
            We can make iCloud HMEs, Target accounts, Pokémon Center sign-ups and Premium Bandai
            accounts for you
          </p>
          {ask}
        </div>
      )}

      {asking && (
        <SidePanel title="Request accounts" onClose={close}>
          {kind === "BANDAI" ? (
            <BandaiRequestForm before={picker} onCancel={close} />
          ) : (
            <EmailRequestForm
              source={kind}
              prices={prices}
              specials={specials}
              inboxes={inboxes}
              before={picker}
              onCancel={close}
            />
          )}
        </SidePanel>
      )}
    </>
  );
}

function KindPicker({
  value,
  onChange,
  choices,
}: {
  value: Kind;
  onChange: (kind: Kind) => void;
  choices: { kind: Kind; title: string; price: string }[];
}) {
  return (
    <fieldset className="mb-7">
      <legend className={LABEL}>What do you need?</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {choices.map((choice) => (
          <label
            key={choice.kind}
            className={`relative cursor-pointer rounded-control border px-3 py-2.5 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-focus)] ${choice.kind === value ? TILE_ON : TILE_OFF}`}
          >
            <input
              type="radio"
              name="kind"
              value={choice.kind}
              checked={choice.kind === value}
              onChange={() => onChange(choice.kind)}
              className="absolute size-0 opacity-0"
            />
            <span className="block text-sm font-semibold">{choice.title}</span>
            <span className="mt-0.5 block text-xs text-[var(--color-muted)]">{choice.price}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
