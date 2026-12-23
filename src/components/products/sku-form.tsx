"use client";

import { useState } from "react";
import { ImageField, SetField, priceText } from "@/components/products/product-form";
import { SKU_ACTIONS } from "@/components/products/sku-actions";
import { Field } from "@/components/ui/field";
import { PanelForm } from "@/components/ui/side-panel";
import type { CatalogProduct } from "@/db/queries/products";
import { PRODUCT_NAME_LIMIT } from "@/lib/products/product-input";
import { EMPTY_SKU, type SkuFields } from "@/lib/products/sku-input";
import { SKU_LISTS, type SkuSite } from "@/lib/products/sku-lists";

/**
 * A product on a retailer's own list: Pokémon Center's or Topps's. What identifies one -- an item
 * number, a product link -- and the rules for it are the retailer's (sku-lists.ts).
 *
 * Checked here for a fast answer and again by the action, which is the check that holds.
 */
export function SkuForm({
  site,
  product,
  sets,
  picks = 0,
  onDone,
}: {
  site: SkuSite;
  /** Null to add one. */
  product: CatalogProduct | null;
  sets: string[];
  /** Sign-ups on file for it, whatever their profiles: what deleting it deletes. */
  picks?: number;
  onDone: () => void;
}) {
  const list = SKU_LISTS[site];
  const actions = SKU_ACTIONS[site];
  const [fields, setFields] = useState<SkuFields>(
    product
      ? {
          // Where the number means nothing, what was typed is the link -- and that's what to edit.
          sku: list.showSku ? product.sku : (product.url ?? ""),
          name: product.name,
          setName: product.setName,
          price: priceText(product.priceCents),
          pasFee: priceText(product.pasFeeCents),
          imageUrl: product.imageUrl ?? "",
        }
      : EMPTY_SKU,
  );
  // The name a pasted link filled in, so a corrected link refills it and a typed name is left be.
  const [filledName, setFilledName] = useState("");

  const bind = (key: keyof SkuFields) => ({
    value: fields[key],
    onChange: (event: { currentTarget: { value: string } }) =>
      setFields({ ...fields, [key]: event.currentTarget.value }),
  });
  function setSku(value: string) {
    const name = list.nameFrom?.(value)?.slice(0, PRODUCT_NAME_LIMIT) ?? null;
    const fills = name !== null && (!fields.name.trim() || fields.name === filledName);
    setFields({ ...fields, sku: value, ...(fills ? { name } : {}) });
    if (fills) setFilledName(name);
  }

  async function save() {
    const checked = list.parse(fields);
    if (!checked.ok) return checked;
    return product ? actions.update({ id: product.id, fields }) : actions.create({ fields });
  }

  return (
    <PanelForm
      action={save}
      submit={product ? "Save changes" : "Add product"}
      onDone={onDone}
      onCancel={onDone}
      remove={
        product
          ? {
              label: "Delete product",
              pending: "Deleting…",
              question: `Delete ${product.name}${picks > 0 ? ` and its ${picks} sign-up${picks === 1 ? "" : "s"}` : ""}? This can’t be undone.`,
              action: () => actions.remove({ id: product.id, picks }),
              onDone,
            }
          : undefined
      }
    >
      <div className="flex flex-col gap-3">
        <Field
          label={list.skuLabel}
          value={fields.sku}
          onChange={(event) => setSku(event.currentTarget.value)}
        />
        <Field label="Name" maxLength={PRODUCT_NAME_LIMIT} {...bind("name")} />
        <SetField label={list.setLabel} sets={sets} {...bind("setName")} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Price" inputMode="decimal" {...bind("price")} />
          <Field label="PAS fee per unit" inputMode="decimal" {...bind("pasFee")} />
        </div>
        <ImageField {...bind("imageUrl")} />
      </div>
    </PanelForm>
  );
}
