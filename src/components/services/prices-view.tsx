"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Chevron } from "@/components/ui/chevron";
import { PanelFacts } from "@/components/ui/facts";
import { Field, FieldGroup, SelectField } from "@/components/ui/field";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { PanelForm, SidePanel } from "@/components/ui/side-panel";
import {
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  LIST,
  LIST_HEAD,
  LIST_ROW,
  LIST_ROW_OFF,
  LIST_ROW_ON,
  SECTION_TITLE,
} from "@/components/ui/styles";
import { OFFLINE } from "@/components/ui/use-run";
import { count } from "@/lib/format";
import { money } from "@/lib/money";
import {
  specialNeeds,
  specialRewardLabel,
  type GenPrices,
  type GenSpecialRule,
  type SpecialKind,
} from "@/lib/services/pricing";
import { deleteGenSpecial, saveGenPricing, saveGenSpecial } from "@/lib/services/staff-actions";

/**
 * The Prices tab: what members are quoted for the Services team's work, and its specials. Each
 * is edited in the side panel. A change applies to requests sent from then on: one already sent
 * keeps the total it was sent with.
 */

const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(10rem,1fr)_minmax(20rem,3fr)_minmax(8rem,1fr)_minmax(4rem,.6fr)_1rem] lg:gap-x-6";

const dollars = (cents: number) => (cents / 100).toFixed(2);

export function PricesView({
  tabs,
  prices,
  specials,
}: {
  tabs: PageTab[];
  prices: GenPrices;
  specials: GenSpecialRule[];
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<"prices" | "new" | GenSpecialRule | null>(null);
  const close = () => setPanel(null);
  const saved = () => {
    close();
    router.refresh();
  };
  const add = (
    <button
      type="button"
      onClick={() => setPanel("new")}
      className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-10`}
    >
      Add special
    </button>
  );

  return (
    <>
      <PageTabs title="Services" tabs={tabs} action={add} />
      <div className="mt-5 sm:hidden">{add}</div>

      <div className="mt-7 flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
        <PanelFacts
          facts={{
            "iCloud HME": money(prices.hmeCents),
            "Target account": money(prices.targetCents),
            "Pokémon Center sign-up": money(prices.pkcCents),
            "Most emails per request": count(prices.maxEmails),
          }}
        />
        <button
          type="button"
          onClick={() => setPanel("prices")}
          className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
        >
          Edit prices
        </button>
      </div>

      {specials.length > 0 && (
        <section className="mt-10">
          <h2 className={`${SECTION_TITLE} min-h-11`}>Specials</h2>
          <div className={LIST}>
            <div aria-hidden className={`hidden h-11 ${LIST_HEAD} ${COLUMNS}`}>
              <span>Name</span>
              <span>Needs</span>
              <span data-tip="A request that fits more than one gets the cheapest">Price</span>
              <span>Status</span>
            </div>
            <ul>
              {specials.map((special) => (
                <li
                  key={special.id}
                  className={`${LIST_ROW} ${panel === special ? LIST_ROW_ON : LIST_ROW_OFF} min-h-[4.5rem] py-2 lg:min-h-13 lg:py-1 ${COLUMNS}`}
                >
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setPanel(special)}
                      className="text-left font-semibold break-words text-white after:absolute after:inset-0"
                    >
                      {special.name}
                    </button>
                    <p className="text-xs text-[var(--color-muted)] lg:hidden">
                      {specialNeeds(special)}, {specialRewardLabel(special)}
                    </p>
                  </div>
                  <span className="hidden min-w-0 lg:block">{specialNeeds(special)}</span>
                  <span className="hidden lg:block">{specialRewardLabel(special)}</span>
                  <span className={special.active ? "" : "text-[var(--color-muted)]"}>
                    {special.active ? "On" : "Off"}
                  </span>
                  <Chevron className="text-[var(--color-muted)]" />
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {panel === "prices" && (
        <SidePanel title="Edit prices" onClose={close}>
          <PricesForm prices={prices} onDone={saved} onCancel={close} />
        </SidePanel>
      )}
      {panel !== null && panel !== "prices" && (
        <SidePanel title={panel === "new" ? "Add special" : panel.name} onClose={close}>
          <SpecialForm special={panel === "new" ? null : panel} onDone={saved} onCancel={close} />
        </SidePanel>
      )}
    </>
  );
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

type FormProps = { onDone: () => void; onCancel: () => void };

function PricesForm({ prices, onDone, onCancel }: FormProps & { prices: GenPrices }) {
  return (
    <PanelForm
      action={(form) =>
        saveGenPricing({
          hme: text(form, "hme"),
          target: text(form, "target"),
          pkc: text(form, "pkc"),
          maxEmails: text(form, "maxEmails"),
        }).catch(() => OFFLINE)
      }
      onDone={onDone}
      submit="Save prices"
      onCancel={onCancel}
    >
      <div className="flex flex-col gap-3">
        <Field
          name="hme"
          label="iCloud HME"
          inputMode="decimal"
          defaultValue={dollars(prices.hmeCents)}
          maxLength={12}
          required
        />
        <Field
          name="target"
          label="Target account"
          inputMode="decimal"
          defaultValue={dollars(prices.targetCents)}
          maxLength={12}
          required
        />
        <Field
          name="pkc"
          label="Pokémon Center sign-up"
          inputMode="decimal"
          defaultValue={dollars(prices.pkcCents)}
          maxLength={12}
          required
        />
        <Field
          name="maxEmails"
          label="Most emails per request"
          inputMode="numeric"
          defaultValue={prices.maxEmails}
          maxLength={4}
          required
        />
      </div>
    </PanelForm>
  );
}

const DEALS: Record<SpecialKind, string> = {
  BUNDLE_PRICE: "Total price",
  PERCENT_OFF: "Percent off",
  AMOUNT_OFF: "Amount off",
};

function SpecialForm({
  special,
  onDone,
  onCancel,
}: FormProps & { special: GenSpecialRule | null }) {
  const [kind, setKind] = useState<SpecialKind>(special?.kind ?? "BUNDLE_PRICE");
  return (
    <PanelForm
      action={(form) =>
        saveGenSpecial({
          id: special?.id ?? null,
          name: text(form, "name"),
          requiresHme: form.has("requiresHme"),
          requiresTarget: form.has("requiresTarget"),
          requiresPkc: form.has("requiresPkc"),
          minEmails: text(form, "minEmails"),
          kind,
          value: text(form, "value"),
          active: form.has("active"),
        }).catch(() => OFFLINE)
      }
      onDone={onDone}
      submit={special ? "Save changes" : "Add special"}
      submitting={special ? "Saving…" : "Adding…"}
      onCancel={onCancel}
      remove={
        special
          ? {
              label: "Delete special",
              pending: "Deleting…",
              question: `Delete ${special.name}?`,
              action: () => deleteGenSpecial({ id: special.id }),
              onDone,
            }
          : undefined
      }
    >
      <Field name="name" label="Name" defaultValue={special?.name} maxLength={60} required />
      <FieldGroup title="For requests with">
        <div>
          <Box name="requiresHme" label="iCloud HMEs" on={special?.requiresHme} />
          <Box name="requiresTarget" label="Target accounts" on={special?.requiresTarget} />
          <Box name="requiresPkc" label="Pokémon Center sign-ups" on={special?.requiresPkc} />
        </div>
        <Field
          name="minEmails"
          label="At least this many emails"
          inputMode="numeric"
          defaultValue={special?.minEmails}
          maxLength={4}
          required
        />
      </FieldGroup>
      <FieldGroup title="Price">
        <div className="grid grid-cols-2 gap-3">
          <SelectField
            label="Type"
            value={kind}
            onChange={(event) => setKind(event.currentTarget.value as SpecialKind)}
          >
            {(Object.keys(DEALS) as SpecialKind[]).map((deal) => (
              <option key={deal} value={deal}>
                {DEALS[deal]}
              </option>
            ))}
          </SelectField>
          <Field
            name="value"
            label={kind === "PERCENT_OFF" ? "Percent" : "Dollars"}
            inputMode="decimal"
            defaultValue={
              special
                ? special.kind === "PERCENT_OFF"
                  ? special.value
                  : dollars(special.value)
                : undefined
            }
            maxLength={12}
            required
          />
        </div>
        <Box name="active" label="On for members" on={special?.active ?? true} />
      </FieldGroup>
    </PanelForm>
  );
}

function Box({ name, label, on = false }: { name: string; label: string; on?: boolean }) {
  return (
    <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2.5 text-sm sm:min-h-8">
      <input
        type="checkbox"
        name={name}
        defaultChecked={on}
        className="size-4 shrink-0 accent-[var(--color-brand)]"
      />
      {label}
    </label>
  );
}
