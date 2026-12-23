"use client";

import { useId, useState } from "react";
import { ProductImage } from "@/components/products/product-image";
import { Field } from "@/components/ui/field";
import { PanelForm } from "@/components/ui/side-panel";
import type { CatalogProduct } from "@/db/queries/products";
import { updateDropProduct } from "@/lib/products/admin-actions";
import {
  PRODUCT_NAME_LIMIT,
  SET_NAME_LIMIT,
  maxQtyText,
  nameFromTargetUrl,
  parseProductInput,
  targetSku,
  type ProductFields,
} from "@/lib/products/product-input";

/** Cents as they're typed into a price field: "49.99", or nothing. */
export const priceText = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));

/**
 * A Target product's details. Adding one is the set form's.
 *
 * Correcting the link re-reads the SKU and name from it where they've been cleared. The set
 * field offers the sets there are, because two spellings of one would split it in two; a product
 * moved to another set goes to its end.
 *
 * Checked here for a fast answer and again by the action, which is the check that holds.
 */
export function ProductForm({
  product,
  sets,
  onDone,
}: {
  product: CatalogProduct;
  sets: string[];
  onDone: () => void;
}) {
  const [fields, setFields] = useState<ProductFields>({
    setName: product.setName,
    name: product.name,
    url: product.url ?? "",
    sku: product.sku,
    price: priceText(product.priceCents),
    pasFee: priceText(product.pasFeeCents),
    imageUrl: product.imageUrl ?? "",
    maxQty: maxQtyText(product.maxQty),
  });
  const bind = (key: keyof ProductFields) => ({
    value: fields[key],
    onChange: (event: { currentTarget: { value: string } }) => {
      const value = event.currentTarget.value;
      setFields((current) => {
        const next = { ...current, [key]: value };
        if (key === "url") {
          next.sku ||= targetSku(value) ?? "";
          next.name ||= nameFromTargetUrl(value);
        }
        return next;
      });
    },
  });

  async function save() {
    const checked = parseProductInput(fields);
    if (!checked.ok) return checked;
    const form = new FormData();
    form.set("id", product.id);
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return updateDropProduct(form);
  }

  return (
    <PanelForm action={save} submit="Save changes" onDone={onDone} onCancel={onDone}>
      <div className="flex flex-col gap-3">
        <Field label="Target link" inputMode="url" {...bind("url")} />
        <Field label="Name" maxLength={PRODUCT_NAME_LIMIT} {...bind("name")} />
        <SetField sets={sets} {...bind("setName")} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="SKU" inputMode="numeric" {...bind("sku")} />
          <Field label="Price" inputMode="decimal" {...bind("price")} />
          <Field label="PAS fee per unit" inputMode="decimal" {...bind("pasFee")} />
          <Field label="Limit per checkout" inputMode="numeric" {...bind("maxQty")} />
        </div>
        <ImageField {...bind("imageUrl")} />
      </div>
    </PanelForm>
  );
}

type Bound = { value: string; onChange: (event: { currentTarget: { value: string } }) => void };

/** A set's name, offering the ones in use. */
export function SetField({
  label = "Set",
  sets,
  ...bound
}: Bound & { label?: string; sets: string[] }) {
  const id = useId();
  return (
    <>
      <Field label={label} list={id} maxLength={SET_NAME_LIMIT} {...bound} />
      <datalist id={id}>
        {sets.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </>
  );
}

/** An image link, beside the image it finds. */
export function ImageField(bound: Bound) {
  return (
    <div className="flex items-end gap-3">
      <Field label="Image link (optional)" inputMode="url" className="min-w-0 flex-1" {...bound} />
      {bound.value.trim().startsWith("https://") && (
        <ProductImage src={bound.value.trim()} size="size-10" />
      )}
    </div>
  );
}
