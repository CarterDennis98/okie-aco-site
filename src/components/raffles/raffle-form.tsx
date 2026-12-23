"use client";

import { useState } from "react";
import { ImageField, priceText } from "@/components/products/product-form";
import { ProductImage } from "@/components/products/product-image";
import { Field } from "@/components/ui/field";
import { PanelForm } from "@/components/ui/side-panel";
import type { CatalogProduct } from "@/db/queries/products";
import { PRODUCT_NAME_LIMIT, nameFromTargetUrl, targetSku } from "@/lib/products/product-input";
import { matchesSearch, searchTerms } from "@/lib/products/sets";
import { createRaffle, deleteRaffle, updateRaffle } from "@/lib/raffles/admin-actions";
import type { RaffleView } from "@/lib/raffles/entries";
import { EMPTY_RAFFLE, parseRaffleInput, type RaffleFields } from "@/lib/raffles/raffle-input";

/** Products offered for a search, at most. */
const MATCHES = 6;

function fieldsOf(raffle: RaffleView): RaffleFields {
  return {
    url: raffle.url,
    sku: raffle.sku,
    name: raffle.name,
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
  const [query, setQuery] = useState("");
  const terms = searchTerms(query);
  const matches =
    terms.length === 0 ? [] : products.filter((p) => matchesSearch(p, terms)).slice(0, MATCHES);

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
      price: priceText(product.priceCents),
      imageUrl: product.imageUrl ?? "",
    }));
    setGuessed({ sku: false, name: false });
    setQuery("");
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
        {!raffle && products.length > 0 && (
          <div>
            <Field
              label="Copy a listed product (optional)"
              type="search"
              placeholder="Search"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            {terms.length > 0 && (
              <ul className="mt-1">
                {matches.map((product) => (
                  <li key={product.id}>
                    <button
                      type="button"
                      onClick={() => pick(product)}
                      className="-mx-3 flex min-h-12 w-[calc(100%+1.5rem)] items-center gap-3 rounded-control px-3 py-1 text-left text-sm transition-colors hover:bg-[var(--color-elevated)]"
                    >
                      <ProductImage src={product.imageUrl} size="size-9" />
                      <span className="min-w-0 flex-1 truncate text-white">{product.name}</span>
                    </button>
                  </li>
                ))}
                {matches.length === 0 && (
                  <li className="py-2 text-sm text-[var(--color-muted)]">No products match</li>
                )}
              </ul>
            )}
          </div>
        )}
        <Field label="Target link" inputMode="url" {...bind("url")} />
        <Field label="Name" maxLength={PRODUCT_NAME_LIMIT} {...bind("name")} />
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
