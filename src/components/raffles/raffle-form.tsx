"use client";

import { useState } from "react";
import { ImageField, priceText, SetField } from "@/components/products/product-form";
import { ProductSearch } from "@/components/products/product-search";
import { Field } from "@/components/ui/field";
import { PanelForm } from "@/components/ui/side-panel";
import type { CatalogProduct } from "@/db/queries/products";
import { PRODUCT_NAME_LIMIT, nameFromTargetUrl, targetSku } from "@/lib/products/product-input";
import { createRaffle, deleteRaffle, updateRaffle } from "@/lib/raffles/admin-actions";
import type { RaffleView } from "@/lib/raffles/entries";
import { EMPTY_RAFFLE, parseRaffleInput, type RaffleFields } from "@/lib/raffles/raffle-input";

function fieldsOf(raffle: RaffleView): RaffleFields {
  return {
    url: raffle.url,
    sku: raffle.sku,
    name: raffle.name,
    setName: raffle.setName ?? "",
    price: priceText(raffle.priceCents),
    pasFee: priceText(raffle.pasFeeCents),
    imageUrl: raffle.imageUrl ?? "",
    startsAt: raffle.startsInput,
    dueAt: raffle.dueInput,
  };
}

/**
 * A raffle's details. Picking a listed product only fills them in, so one can be raffled under a
 * shorter name, and one that isn't listed goes in by its link, which gives its SKU and name
 * unless they were typed by hand.
 *
 * Times are Central, as Target posts them; see lib/raffles/time.ts. Checked here for a fast
 * answer and again by the action, which is the check that holds.
 */
export function RaffleForm({
  raffle,
  products,
  entries = 0,
  onDone,
}: {
  /** Null to add one. */
  raffle: RaffleView | null;
  products: CatalogProduct[];
  /** Entries on file for it: what deleting it deletes. */
  entries?: number;
  onDone: () => void;
}) {
  const [fields, setFields] = useState<RaffleFields>(() =>
    raffle ? fieldsOf(raffle) : EMPTY_RAFFLE,
  );
  // Which fields follow the link as it's typed: a saved raffle's SKU and name stay as they are,
  // and one cleared by hand is filled from the link again.
  const [guessed, setGuessed] = useState({ sku: !raffle, name: !raffle });

  const sets = [...new Set(products.map((p) => p.setName).filter(Boolean))].sort();

  const bind = (key: keyof RaffleFields) => ({
    value: fields[key],
    onChange: (event: { currentTarget: { value: string } }) => {
      const value = event.currentTarget.value;
      if (key === "sku" || key === "name") setGuessed((g) => ({ ...g, [key]: false }));
      setFields((current) => {
        const next = { ...current, [key]: value };
        if (key === "url") {
          if (guessed.sku || !current.sku) next.sku = targetSku(value) ?? "";
          if (guessed.name || !current.name) next.name = nameFromTargetUrl(value);
        }
        return next;
      });
    },
  });

  /** All but the times and the PAS fee: a win isn't charged what a checkout of the product is. */
  function pick(product: CatalogProduct) {
    setFields((current) => ({
      ...current,
      url: product.url ?? "",
      sku: product.sku,
      name: product.name,
      setName: product.setName,
      price: priceText(product.priceCents),
      imageUrl: product.imageUrl ?? "",
    }));
    setGuessed({ sku: false, name: false });
  }

  async function save() {
    const checked = parseRaffleInput(fields, { isNew: !raffle });
    if (!checked.ok) return checked;
    return raffle ? updateRaffle({ id: raffle.id, fields }) : createRaffle({ fields });
  }

  return (
    <PanelForm
      action={save}
      submit={raffle ? "Save changes" : "Add raffle"}
      onDone={onDone}
      onCancel={onDone}
      remove={
        raffle
          ? {
              label: "Delete raffle",
              pending: "Deleting…",
              question: `Delete ${raffle.name}${entries > 0 ? ` and its ${entries} entr${entries === 1 ? "y" : "ies"}` : ""}? This can’t be undone.`,
              action: () => deleteRaffle({ id: raffle.id, entries }),
              onDone,
            }
          : undefined
      }
    >
      <div className="flex flex-col gap-3">
        {!raffle && <ProductSearch products={products} onPick={pick} />}
        <Field label="Target link" inputMode="url" {...bind("url")} />
        <Field label="Name" maxLength={PRODUCT_NAME_LIMIT} {...bind("name")} />
        <SetField label="Set (optional)" sets={sets} {...bind("setName")} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="SKU" inputMode="numeric" {...bind("sku")} />
          <Field label="Price" inputMode="decimal" {...bind("price")} />
        </div>
        <Field label="PAS fee per unit if they win" inputMode="decimal" {...bind("pasFee")} />
        <ImageField {...bind("imageUrl")} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Starts (Central time)" type="datetime-local" {...bind("startsAt")} />
          <Field label="Entries due (Central time)" type="datetime-local" {...bind("dueAt")} />
        </div>
      </div>
    </PanelForm>
  );
}
