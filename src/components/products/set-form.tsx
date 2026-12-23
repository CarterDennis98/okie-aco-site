"use client";

import { useId, useMemo, useState } from "react";
import { SetField } from "@/components/products/product-form";
import { ProductImage, SetLogo } from "@/components/products/product-image";
import { Field, SelectField } from "@/components/ui/field";
import { ReorderRow } from "@/components/ui/reorder-row";
import { PanelForm, usePanelChanged } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE_SM, FIELD, LABEL } from "@/components/ui/styles";
import { useReorder } from "@/components/ui/use-reorder";
import type { CatalogProduct, ProductLine, SetDetails } from "@/db/queries/products";
import { deleteDropSet, saveDropSet } from "@/lib/products/admin-actions";
import {
  PRODUCT_NAME_LIMIT,
  maxQtyText,
  parseLogo,
  parseMaxQty,
  parsePastedLinks,
  parseProductInput,
  parseSetName,
  targetSku,
} from "@/lib/products/product-input";
import { bySetOrder } from "@/lib/products/sets";

/**
 * A set of Target products, saved in one go or not at all: its name, product line and logo, its
 * products in order with their limits, and new ones from pasted links.
 *
 * Opened to add, the set field picks the set: an existing set's products are listed, so new ones
 * can go in among them; a new name starts a new set.
 *
 * Each row is checked here as it's typed, and again by the action, which is the check that holds.
 */

type NewFields = {
  url: string;
  sku: string;
  name: string;
  price: string;
  pasFee: string;
  imageUrl: string;
  maxQty: string;
};
type Listed = { key: string; kind: "listed"; product: CatalogProduct; maxQty: string };
type Row = Listed | { key: string; kind: "new"; fields: NewFields };

/** Rows are checked before the set has a name; the name is checked on its own, at the save. */
const ANY_SET = "set";

/** A row's SKU as the save would read it: the product's, or a new row's typed or from its link. */
const skuOf = (row: Row) =>
  row.kind === "listed"
    ? row.product.sku
    : row.fields.sku.trim() || targetSku(row.fields.url) || "";

/**
 * Whether a listed row's limit was changed. Read as the save would read it, so "02" over a limit
 * of 2 is no change -- and one that can't be read is a change, for the save to refuse.
 */
const limitChanged = (row: Row) => {
  if (row.kind === "new") return false;
  const typed = parseMaxQty(row.maxQty);
  return !typed.ok || typed.value !== row.product.maxQty;
};

export function SetForm({
  setName,
  products,
  retired,
  sets,
  setDetails,
  lines,
  onDone,
}: {
  /** The set to edit. Absent to add products. */
  setName?: string;
  products: CatalogProduct[];
  /** SKUs a new product mustn't repeat either, and part of a set being deleted. */
  retired: CatalogProduct[];
  /** Set names in use. */
  sets: string[];
  setDetails: Record<string, SetDetails>;
  lines: ProductLine[];
  onDone: () => void;
}) {
  const editing = setName !== undefined;

  /** The live products of a set, in its order, as rows. */
  const listedIn = (set: string): Row[] => {
    const wanted = parseSetName(set);
    if (!wanted.ok) return [];
    return products
      .filter((p) => p.setName === wanted.value)
      .sort(bySetOrder)
      .map((product) => ({
        key: product.id,
        kind: "listed" as const,
        product,
        maxQty: maxQtyText(product.maxQty),
      }));
  };

  const [name, setName_] = useState(setName ?? "");
  // Null until typed in, undefined until picked: until then they're the set's own, which follow
  // the set field when adding.
  const [logoTyped, setLogoTyped] = useState<string | null>(null);
  const [linePicked, setLinePicked] = useState<string | null | undefined>(undefined);
  const [rows, setRows] = useState<Row[]>(() => (editing ? listedIn(setName) : []));
  const reorder = useReorder(
    setRows,
    rows.map((r) => r.key),
  );

  const wanted = parseSetName(editing ? setName : name);
  const own = wanted.ok ? setDetails[wanted.value] : undefined;
  const ownLogo = own?.logoUrl ?? "";
  // A line that's since been removed is no line.
  const ownLine = lines.find((l) => l.id === own?.lineId)?.id ?? null;
  const logo = logoTyped ?? ownLogo;
  const line = linePicked === undefined ? ownLine : linePicked;

  /** When adding, the set field picks the set: its products come in, new rows stay put. */
  function changeName(value: string) {
    setName_(value);
    if (!editing) {
      setRows((current) => [...listedIn(value), ...current.filter((r) => r.kind === "new")]);
    }
  }

  const edit = (key: string, patch: Partial<NewFields>) =>
    setRows((current) =>
      current.map((row) =>
        row.key === key && row.kind === "new"
          ? { ...row, fields: { ...row.fields, ...patch } }
          : row,
      ),
    );
  const editLimit = (key: string, maxQty: string) =>
    setRows((current) =>
      current.map((row) => (row.key === key && row.kind === "listed" ? { ...row, maxQty } : row)),
    );

  const problems = useMemo(
    () => problemsIn(rows, [...products, ...retired]),
    [rows, products, retired],
  );
  const fresh = rows.filter((r) => r.kind === "new").length;

  async function save() {
    const refuse = (error: string) => ({ ok: false as const, error });
    const set = parseSetName(name);
    if (!set.ok) return set;
    const checkedLogo = parseLogo(logo, "set");
    if (!checkedLogo.ok) return checkedLogo;
    if (problems.size > 0) return refuse("Fix the marked products first.");
    const limits = rows.some(limitChanged);
    if (!editing && fresh === 0 && !limits) return refuse("Add at least one product link.");
    const changed =
      fresh > 0 ||
      limits ||
      (editing && set.value !== setName) ||
      logo.trim() !== ownLogo ||
      line !== ownLine ||
      (editing &&
        rows.map((r) => r.key).join() !==
          listedIn(setName)
            .map((r) => r.key)
            .join());
    if (!changed) return { ok: true as const };

    return saveDropSet({
      setName: name,
      previousName: setName ?? null,
      logoUrl: logo,
      lineId: line,
      items: rows.map((row) =>
        row.kind === "new"
          ? { add: row.fields }
          : // Its limit only when changed here, so one changed elsewhere since isn't undone.
            { id: row.product.id, ...(limitChanged(row) ? { maxQty: row.maxQty } : {}) },
      ),
    });
  }

  // Everything in the set, retired too: what deleting it deletes.
  const everything = [...products, ...retired].filter((p) => p.setName === setName).length;

  return (
    <PanelForm
      action={save}
      submit={editing ? "Save changes" : fresh > 1 ? `Add ${fresh} products` : "Add product"}
      onDone={onDone}
      onCancel={onDone}
      remove={
        editing
          ? {
              label: "Delete set",
              pending: "Deleting…",
              question: `Delete ${setName}, its ${everything} product${everything === 1 ? "" : "s"} and every member’s sign-ups for them? This can’t be undone.`,
              action: () => deleteDropSet({ setName, expected: everything }),
              onDone,
            }
          : undefined
      }
    >
      <div className="flex flex-col gap-3">
        <SetField
          label={editing ? "Name" : "Set"}
          sets={editing ? [] : sets}
          value={name}
          onChange={(event) => changeName(event.currentTarget.value)}
        />
        {lines.length > 0 && (
          <SelectField
            label="Product line"
            value={line ?? ""}
            onChange={(event) => setLinePicked(event.currentTarget.value || null)}
          >
            <option value="">None</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </SelectField>
        )}
        <div className="flex items-end gap-3">
          <Field
            label="Logo link (optional)"
            inputMode="url"
            className="min-w-0 flex-1"
            value={logo}
            onChange={(event) => setLogoTyped(event.currentTarget.value)}
          />
          {logo.trim().startsWith("https://") && (
            <span className="flex h-10 items-center">
              <SetLogo src={logo.trim()} />
            </span>
          )}
        </div>
      </div>

      <h3 className="mt-7 mb-3 text-base font-semibold text-white">Products</h3>
      <PasteLinks
        taken={rows.map(skuOf)}
        onAdd={(found) => setRows((current) => [...current, ...found])}
      />
      <ol className="mt-3">
        {rows.map((row, index) => {
          const title =
            row.kind === "listed" ? row.product.name : row.fields.name.trim() || "New product";
          const problem = problems.get(row.key);
          return (
            <ReorderRow
              key={row.key}
              reorder={reorder}
              id={row.key}
              index={index}
              last={index === rows.length - 1}
              name={title}
              onRemove={
                row.kind === "new"
                  ? () => setRows((current) => current.filter((r) => r.key !== row.key))
                  : undefined
              }
              under={
                <>
                  {row.kind === "new" && (
                    <NewProduct fields={row.fields} onChange={(patch) => edit(row.key, patch)} />
                  )}
                  {problem && (
                    <p role="alert" className="pb-3 text-sm text-[var(--color-warn)]">
                      {problem}
                    </p>
                  )}
                </>
              }
            >
              <ProductImage
                src={row.kind === "listed" ? row.product.imageUrl : row.fields.imageUrl.trim()}
                size="size-10"
              />
              {row.kind === "listed" ? (
                <span className="flex min-w-0 flex-1 flex-col gap-x-3 gap-y-2 py-2 sm:flex-row sm:items-center">
                  <span className="min-w-0 flex-1 text-sm font-semibold [overflow-wrap:anywhere] text-white">
                    {title}
                  </span>
                  <label className="flex shrink-0 items-center gap-2 text-xs text-[var(--color-muted)]">
                    Limit
                    <input
                      value={row.maxQty}
                      onChange={(event) => editLimit(row.key, event.currentTarget.value)}
                      inputMode="numeric"
                      aria-label={`Limit per checkout of ${title}`}
                      className={`${FIELD} w-14 text-center`}
                    />
                  </label>
                </span>
              ) : (
                <Field
                  label="Name"
                  maxLength={PRODUCT_NAME_LIMIT}
                  className="min-w-0 flex-1 py-3"
                  value={row.fields.name}
                  onChange={(event) => edit(row.key, { name: event.currentTarget.value })}
                />
              )}
            </ReorderRow>
          );
        })}
      </ol>
    </PanelForm>
  );
}

/** A new product's details but its name, which is in the row itself. */
function NewProduct({
  fields,
  onChange,
}: {
  fields: NewFields;
  onChange: (patch: Partial<NewFields>) => void;
}) {
  const bind = (key: keyof NewFields) => ({
    value: fields[key],
    onChange: (event: { currentTarget: { value: string } }) =>
      onChange({ [key]: event.currentTarget.value }),
  });
  return (
    <div className="grid grid-cols-2 gap-3 pb-4 sm:pl-6">
      <Field label="SKU" inputMode="numeric" {...bind("sku")} />
      <Field label="Price" inputMode="decimal" {...bind("price")} />
      <Field label="PAS fee per unit" inputMode="decimal" {...bind("pasFee")} />
      <Field label="Limit per checkout" inputMode="numeric" {...bind("maxQty")} />
      <Field
        label="Image link (optional)"
        inputMode="url"
        className="col-span-2"
        {...bind("imageUrl")}
      />
    </div>
  );
}

/**
 * Any number of Target links -- a list, a drop announcement -- each made a row, with the SKU and
 * name read from it and a price if one was beside it.
 */
function PasteLinks({ taken, onAdd }: { taken: string[]; onAdd: (rows: Row[]) => void }) {
  const id = useId();
  const changed = usePanelChanged();
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);

  function add() {
    const { products, skipped } = parsePastedLinks(text);
    const inList = new Set(taken.filter(Boolean));
    const fresh = products.filter(({ sku }) => {
      if (!sku) return true;
      if (inList.has(sku)) return false;
      inList.add(sku);
      return true;
    });
    const repeats = products.length - fresh.length;
    changed();
    onAdd(
      fresh.map((product) => ({
        key: crypto.randomUUID(),
        kind: "new" as const,
        fields: { ...product, pasFee: "", imageUrl: "", maxQty: "" },
      })),
    );
    setText("");
    // Only what didn't come in: what did is right there below.
    const left = [
      repeats > 0 && `${repeats} already on the list.`,
      skipped.length > 0 &&
        `${skipped.length} line${skipped.length === 1 ? " has" : "s have"} no Target link, starting with “${skipped[0].slice(0, 40)}”.`,
    ].filter(Boolean);
    setNote(left.join(" ") || (fresh.length === 0 ? "No Target links in that." : null));
  }

  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        Target links, one per line
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            add();
          }
        }}
        rows={3}
        data-tip="A price beside a link is read too"
        className={`${FIELD} block w-full`}
      />
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <button
          type="button"
          onClick={add}
          disabled={!text.trim()}
          className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
        >
          Add links
        </button>
        <span role="status" className="text-sm text-[var(--color-warn)]">
          {note}
        </span>
      </div>
    </div>
  );
}

/** What's wrong with each row, by key, as the action would say it. */
function problemsIn(rows: Row[], catalog: CatalogProduct[]): Map<string, string> {
  const known = new Map(catalog.map((product) => [product.sku, product]));
  const here = new Set(rows.flatMap((r) => (r.kind === "listed" ? [r.product.id] : [])));
  const count = new Map<string, number>();
  for (const row of rows) count.set(skuOf(row), (count.get(skuOf(row)) ?? 0) + 1);

  const found = new Map<string, string>();
  for (const row of rows) {
    const checked =
      row.kind === "listed"
        ? parseMaxQty(row.maxQty)
        : parseProductInput({ ...row.fields, setName: ANY_SET });
    if (!checked.ok) {
      found.set(row.key, checked.error);
      continue;
    }
    if (row.kind === "listed") continue;
    const sku = skuOf(row);
    const elsewhere = known.get(sku);
    if (elsewhere && !here.has(elsewhere.id)) {
      found.set(
        row.key,
        elsewhere.active
          ? `Already listed as “${elsewhere.name}” in “${elsewhere.setName}”.`
          : `“${elsewhere.name}” has this SKU and is retired. Restore it instead.`,
      );
    } else if ((count.get(sku) ?? 0) > 1) {
      found.set(row.key, "This SKU is on the list twice.");
    }
  }
  return found;
}
