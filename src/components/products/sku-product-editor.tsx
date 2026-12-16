"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { SKU_ACTIONS } from "@/components/products/sku-actions";
import {
  BUTTON_DANGER_SM,
  BUTTON_OUTLINE,
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  BUTTON_PRIMARY_SM,
  FIELD,
  LABEL,
  PANEL,
} from "@/components/ui/styles";
import type { CatalogProduct } from "@/db/queries/products";
import { PRODUCT_NAME_LIMIT, SET_NAME_LIMIT } from "@/lib/products/product-input";
import { EMPTY_SKU, type SkuFields } from "@/lib/products/sku-input";
import { SKU_LISTS, type SkuList, type SkuSite } from "@/lib/products/sku-lists";

/**
 * "Post SKU" and a SKU's "Edit" on a retailer's SKU page -- a native <dialog>, like the raffle
 * editor. The fields are the ones a SKU is posted with: what identifies it (Pokémon Center's
 * item number, a Topps product link), its name and set, the retail price, the PAS fee, and a
 * picture. The words, and the rule for what identifies one, are the retailer's own -- see
 * sku-lists.ts.
 *
 * Checked here for a fast answer and again by the action, which is the check that holds.
 */

const field = `${FIELD} w-full`;

function fieldsOf(product: CatalogProduct | null, list: SkuList): SkuFields {
  if (!product) return { ...EMPTY_SKU };
  return {
    // Where the number means nothing, what was typed is the link -- and that's what to edit.
    sku: list.showSku ? product.sku : (product.url ?? ""),
    name: product.name,
    setName: product.setName,
    price: product.priceCents === null ? "" : (product.priceCents / 100).toFixed(2),
    pasFee: product.pasFeeCents === null ? "" : (product.pasFeeCents / 100).toFixed(2),
    imageUrl: product.imageUrl ?? "",
  };
}

export function SkuProductEditor({
  site,
  product,
  sets,
}: {
  site: SkuSite;
  /** The SKU being edited; null for "Post SKU". */
  product: CatalogProduct | null;
  /** Set names already in use, offered as the set is typed. */
  sets: string[];
}) {
  const list = SKU_LISTS[site];
  const { copy } = list;
  const actions = SKU_ACTIONS[site];
  const dialog = useRef<HTMLDialogElement>(null);
  const [fields, setFields] = useState<SkuFields>(() => fieldsOf(product, list));
  // The name a pasted link filled in, so a corrected link refills it and a typed name is left be.
  const [filledName, setFilledName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const id = product?.id ?? "new";

  function open() {
    setFields(fieldsOf(product, list));
    setFilledName("");
    setError(null);
    dialog.current?.showModal();
  }

  function set<K extends keyof SkuFields>(key: K, value: string) {
    setFields((current) => ({ ...current, [key]: value }));
  }

  function setSku(value: string) {
    const name = list.nameFrom?.(value)?.slice(0, PRODUCT_NAME_LIMIT) ?? null;
    const fills = name !== null && (!fields.name.trim() || fields.name === filledName);
    setFields({ ...fields, sku: value, ...(fills ? { name } : {}) });
    if (fills) setFilledName(name);
  }

  function save() {
    const checked = list.parse(fields);
    if (!checked.ok) return setError(checked.error);
    startSaving(async () => {
      const result = await (
        product ? actions.update({ id: product.id, fields }) : actions.create({ fields })
      ).catch(() => ({ ok: false as const, error: "That didn't save. Check your connection." }));
      if (!result.ok) return setError(result.error);
      dialog.current?.close();
    });
  }

  const preview = fields.imageUrl.trim().startsWith("https://") ? fields.imageUrl.trim() : null;

  return (
    <>
      {product ? (
        <button
          type="button"
          onClick={open}
          className={`${BUTTON_OUTLINE_SM} inline-flex min-h-11 items-center sm:min-h-0`}
        >
          Edit
        </button>
      ) : (
        <button
          type="button"
          onClick={open}
          className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
        >
          Post SKU
        </button>
      )}

      {/* The form scrolls and the dialog never does: two scroll containers nested is two
          scrollbars. See SetEditor. */}
      <dialog
        ref={dialog}
        aria-labelledby={`sku-${id}-title`}
        className={`${PANEL} m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] overflow-hidden p-0 text-[var(--color-fg)] backdrop:bg-black/60 open:flex open:flex-col`}
      >
        <form
          method="dialog"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
          className="relative min-h-0 flex-1 space-y-4 overflow-y-auto p-5 sm:p-6"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id={`sku-${id}-title`} className="text-base font-semibold text-white">
                {product ? "Edit SKU" : "Post SKU"}
              </h2>
              <p className="mt-1 text-xs text-[var(--color-muted)]">
                {product ? copy.editing : copy.posting}
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="-mt-1 -mr-1 inline-flex size-11 shrink-0 items-center justify-center rounded-control text-[var(--color-muted)] hover:text-[var(--color-fg)] sm:size-8"
            >
              ✕
            </button>
          </div>

          <div>
            <label htmlFor={`sku-${id}-sku`} className={LABEL}>
              {copy.skuLabel}
            </label>
            <input
              id={`sku-${id}-sku`}
              value={fields.sku}
              onChange={(event) => setSku(event.currentTarget.value)}
              placeholder={copy.skuPlaceholder}
              autoComplete="off"
              aria-describedby={`sku-${id}-sku-hint`}
              className={field}
            />
            <p id={`sku-${id}-sku-hint`} className="mt-1 text-xs text-[var(--color-muted)]">
              {copy.skuHint}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`sku-${id}-name`} className={LABEL}>
                Product name
              </label>
              <input
                id={`sku-${id}-name`}
                value={fields.name}
                onChange={(event) => set("name", event.currentTarget.value)}
                maxLength={PRODUCT_NAME_LIMIT}
                placeholder={copy.namePlaceholder}
                className={field}
              />
            </div>
            <div>
              <label htmlFor={`sku-${id}-set`} className={LABEL}>
                {copy.setLabel}
              </label>
              <input
                id={`sku-${id}-set`}
                value={fields.setName}
                onChange={(event) => set("setName", event.currentTarget.value)}
                maxLength={SET_NAME_LIMIT}
                list={`sku-${id}-sets`}
                placeholder={copy.setPlaceholder}
                autoComplete="off"
                className={field}
              />
              <datalist id={`sku-${id}-sets`}>
                {sets.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
          </div>

          <div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[9rem_9rem]">
              <div>
                <label htmlFor={`sku-${id}-price`} className={LABEL}>
                  Price <span className="font-normal">(retail)</span>
                </label>
                <input
                  id={`sku-${id}-price`}
                  value={fields.price}
                  onChange={(event) => set("price", event.currentTarget.value)}
                  inputMode="decimal"
                  placeholder="$49.99"
                  className={field}
                />
              </div>
              <div>
                <label htmlFor={`sku-${id}-pas`} className={LABEL}>
                  PAS fee <span className="font-normal">(per unit)</span>
                </label>
                <input
                  id={`sku-${id}-pas`}
                  value={fields.pasFee}
                  onChange={(event) => set("pasFee", event.currentTarget.value)}
                  inputMode="decimal"
                  placeholder="$5"
                  aria-describedby={`sku-${id}-pas-hint`}
                  className={field}
                />
              </div>
            </div>
            <p id={`sku-${id}-pas-hint`} className="mt-1 text-xs text-[var(--color-muted)]">
              Shown to members beside the price. Display only: bills take their fee from the PAS
              run.
            </p>
          </div>

          <div>
            <label htmlFor={`sku-${id}-image`} className={LABEL}>
              Image link
            </label>
            <input
              id={`sku-${id}-image`}
              value={fields.imageUrl}
              onChange={(event) => set("imageUrl", event.currentTarget.value)}
              inputMode="url"
              placeholder={copy.imagePlaceholder}
              className={field}
            />
          </div>

          {preview && (
            <div className="flex items-center gap-3">
              {/* A plain <img>, as in the product editor: the host is whatever is pasted. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={preview}
                alt=""
                referrerPolicy="no-referrer"
                className="size-16 rounded-panel bg-white object-contain p-1"
              />
              <span className="text-xs text-[var(--color-muted)]">
                How it will look on the page.
              </span>
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm text-[var(--color-warn)]">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className={BUTTON_OUTLINE}
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className={BUTTON_PRIMARY}>
              {saving ? "Saving…" : product ? "Save" : "Post SKU"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/** How long "Click again" stays armed, and how soon a second click counts as one. */
const ARMED_MS = 6000;
const DOUBLE_CLICK_MS = 400;

/**
 * "Delete", then "Click again to delete": the SKU and every member's sign-up for it, as a
 * raffle's Delete does. The count it shows is the count the action checks, so nobody's
 * sign-up made since is deleted unseen.
 */
export function DeleteSkuButton({
  site,
  productId,
  picks,
}: {
  site: SkuSite;
  productId: string;
  picks: number;
}) {
  const [armedAt, setArmedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (armedAt === null) return;
    const timer = setTimeout(() => setArmedAt(null), ARMED_MS);
    return () => clearTimeout(timer);
  }, [armedAt]);

  function click() {
    const now = Date.now();
    if (armedAt === null) {
      setError(null);
      setArmedAt(now);
      return;
    }
    if (now - armedAt < DOUBLE_CLICK_MS) return;
    setArmedAt(null);
    startTransition(async () => {
      const result = await SKU_ACTIONS[site].remove({ id: productId, picks }).catch(() => ({
        ok: false as const,
        error: "That didn't go through. Check your connection.",
      }));
      if (!result.ok) setError(result.error);
    });
  }

  const armed = armedAt !== null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={click}
        // Leaving the button disarms it: an armed button left behind is a trap for later.
        onBlur={() => setArmedAt(null)}
        disabled={pending}
        className={`${armed ? BUTTON_PRIMARY_SM : BUTTON_DANGER_SM} inline-flex min-h-11 items-center sm:min-h-0`}
      >
        {pending
          ? "Deleting…"
          : armed
            ? picks > 0
              ? `Click again to delete it and ${picks} sign-up${picks === 1 ? "" : "s"}`
              : "Click again to delete"
            : "Delete"}
      </button>
      <span role="status" className={armed ? "text-xs text-[var(--color-muted)]" : "sr-only"}>
        {armed ? "Retire keeps the sign-ups; this doesn't. There's no undo." : ""}
      </span>
      {error && (
        <span role="alert" className="text-xs text-[var(--color-warn)]">
          {error}
        </span>
      )}
    </span>
  );
}
