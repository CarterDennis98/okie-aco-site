"use client";

import { useId, useState } from "react";
import { ImageField, priceText } from "@/components/products/product-form";
import { ProductSearch } from "@/components/products/product-search";
import { Field } from "@/components/ui/field";
import { PanelForm } from "@/components/ui/side-panel";
import { FIELD, LABEL } from "@/components/ui/styles";
import { RetailerPicker } from "@/components/vault/retailer-picker";
import type { ProductChoice, SellerBatch } from "@/db/queries/marketplace";
import { plural } from "@/lib/format";
import {
  MARKET_SITES,
  MAX_NOTE_LENGTH,
  marketSiteLabel,
  parseListingInput,
  parseListingTerms,
  productTitle,
  type ListingFields,
  type ListingTermsFields,
} from "@/lib/marketplace/listing-input";
import { createListings, updateListings } from "@/lib/marketplace/seller-actions";
import {
  PRODUCT_NAME_LIMIT,
  SET_NAME_LIMIT,
  nameFromTargetUrl,
  targetSku,
} from "@/lib/products/product-input";
import { toZonedInput } from "@/lib/raffles/time";
import { parseEmailList } from "@/lib/services/request-input";

/**
 * Listing wins, or changing a listing's terms, in a side panel.
 *
 * The product is copied from the listed ones and raffles, or typed in. One listing can be many
 * identical wins: the winning accounts' emails, one to a line, make a win each -- which is how
 * order emails find the right claim later -- or else just how many. An edit changes every
 * unclaimed win; claimed ones keep the terms they were claimed at.
 *
 * Times are Central, like raffles.
 */

const OFFLINE = { ok: false as const, error: "That didn't save. Check your connection." };

/** What picking a listed product fills in. Its price stays as typed when the product has none. */
export function fieldsFromProduct(
  product: ProductChoice,
  price: string,
): Partial<ListingTermsFields> {
  return {
    name: product.name,
    // A raffle off the product list has none: clear one typed for whatever was there before.
    setName: product.setName ?? "",
    sku: product.sku,
    url: product.url,
    imageUrl: product.imageUrl ?? "",
    price: product.priceCents === null ? price : priceText(product.priceCents),
  };
}

function blank(): ListingTermsFields {
  return {
    site: "target",
    name: "",
    setName: "",
    sku: "",
    url: "",
    imageUrl: "",
    qty: "1",
    price: "",
    fee: "",
    deadline: toZonedInput(new Date(Date.now() + 24 * 3_600_000)),
    note: "",
  };
}

function fieldsOf(batch: SellerBatch): ListingTermsFields {
  return {
    site: batch.siteKey,
    name: batch.name,
    setName: batch.setName ?? "",
    sku: batch.sku ?? "",
    url: batch.url ?? "",
    imageUrl: batch.imageUrl ?? "",
    qty: String(batch.qty),
    price: priceText(batch.priceCents),
    fee: priceText(batch.feeCents),
    deadline: toZonedInput(batch.deadline),
    note: batch.note ?? "",
  };
}

export function ListingForm({
  batch = null,
  products,
  logos,
  onDone,
  onCancel,
}: {
  /** Null to list new wins. */
  batch?: SellerBatch | null;
  products: ProductChoice[];
  logos: Record<string, string | null>;
  /** Told what happened. */
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [terms, setTerms] = useState(() => (batch ? fieldsOf(batch) : blank()));
  const [accounts, setAccounts] = useState("");
  const [count, setCount] = useState("");
  const change = (patch: Partial<ListingTermsFields>) =>
    setTerms((current) => ({ ...current, ...patch }));

  const emails = parseEmailList(accounts).emails.length;
  const wins = accounts.trim() ? emails : Number(count);
  const claimed = batch?.listings.filter((listing) => listing.claim).length ?? 0;

  async function save(): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
    if (batch) {
      const checked = parseListingTerms(terms);
      if (!checked.ok) return checked;
      const result = await updateListings({ batchId: batch.batchId, fields: terms }).catch(
        () => OFFLINE,
      );
      return result.ok ? { ok: true, message: "" } : result;
    }
    const product = parseListingTerms(terms);
    if (!product.ok) return product;
    // With neither, the server would list one win: the seller meant to say.
    if (!accounts.trim() && !count.trim()) {
      return { ok: false, error: "Enter the winning accounts, or how many wins." };
    }
    const fields: ListingFields = { ...terms, accounts, count: accounts.trim() ? "" : count };
    const checked = parseListingInput(fields);
    if (!checked.ok) return checked;
    const result = await createListings({ fields }).catch(() => OFFLINE);
    if (!result.ok) return result;
    return {
      ok: true,
      message: `Listed ${result.count} ${plural(result.count, "win")} and posted in #marketplace.`,
    };
  }

  return (
    <PanelForm
      action={save}
      submit={
        batch
          ? "Save changes"
          : wins > 1
            ? `List ${wins} wins`
            : wins === 1
              ? "List win"
              : "List wins"
      }
      submitting={batch ? "Saving…" : "Listing…"}
      onDone={(result) => onDone(result.message)}
      onCancel={onCancel}
    >
      <RetailerPicker
        siteKeys={MARKET_SITES.map((site) => site.key)}
        logos={logos}
        value={terms.site}
        onChange={(site) => change({ site })}
      />
      <TermsFields key={terms.site} fields={terms} onChange={change} products={products} />
      {batch ? (
        claimed > 0 && (
          <p className="mt-5 text-sm">
            The {claimed === 1 ? "win" : `${claimed} wins`} already claimed won’t change.
          </p>
        )
      ) : (
        <Accounts
          accounts={accounts}
          onAccounts={setAccounts}
          count={accounts.trim() ? String(emails) : count}
          onCount={setCount}
        />
      )}
    </PanelForm>
  );
}

function Accounts({
  accounts,
  onAccounts,
  count,
  onCount,
}: {
  accounts: string;
  onAccounts: (value: string) => void;
  count: string;
  onCount: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="mt-3 flex flex-col gap-3">
      <div>
        <label htmlFor={id} className={LABEL}>
          Winning account emails, one per line (optional)
        </label>
        <textarea
          id={id}
          rows={4}
          value={accounts}
          onChange={(event) => onAccounts(event.currentTarget.value)}
          spellCheck={false}
          autoComplete="off"
          className={`${FIELD} block w-full`}
        />
      </div>
      {/* The emails say how many when there are any. */}
      <Field
        label="Number of wins"
        inputMode="numeric"
        value={count}
        disabled={accounts.trim() !== ""}
        onChange={(event) => onCount(digits(event.currentTarget.value))}
      />
    </div>
  );
}

const digits = (value: string) => value.replace(/[^\d]/g, "").slice(0, 2);

/** The product and terms: what List wins, an edit and Fetch orders all ask. */
export function TermsFields({
  fields,
  onChange,
  products,
}: {
  fields: ListingTermsFields;
  onChange: (patch: Partial<ListingTermsFields>) => void;
  products: ProductChoice[];
}) {
  const bind = (key: keyof ListingTermsFields) => ({
    value: fields[key],
    onChange: (event: { currentTarget: { value: string } }) =>
      onChange({ [key]: event.currentTarget.value }),
  });
  return (
    <div className="flex flex-col gap-3">
      <ProductSearch
        products={products.filter((product) => product.siteKey === fields.site)}
        titleOf={productTitle}
        onPick={(product) => onChange(fieldsFromProduct(product, fields.price))}
      />
      <Field
        label={`${marketSiteLabel(fields.site)} link (optional)`}
        inputMode="url"
        value={fields.url}
        onChange={(event) => {
          const url = event.currentTarget.value;
          const guess = fields.site === "target" && {
            ...(!fields.sku && { sku: targetSku(url) ?? "" }),
            ...(!fields.name && { name: nameFromTargetUrl(url) }),
          };
          onChange({ url, ...guess });
        }}
      />
      <Field label="Product" maxLength={PRODUCT_NAME_LIMIT} {...bind("name")} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Set (optional)" maxLength={SET_NAME_LIMIT} {...bind("setName")} />
        <Field label="SKU (optional)" maxLength={40} {...bind("sku")} />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field
          label="Units per win"
          inputMode="numeric"
          value={fields.qty}
          onChange={(event) => onChange({ qty: digits(event.currentTarget.value) })}
        />
        <Field label="Price per unit" inputMode="decimal" {...bind("price")} />
        <Field label="Fee per win" inputMode="decimal" {...bind("fee")} />
      </div>
      <Field label="Claim and pay by (Central time)" type="datetime-local" {...bind("deadline")} />
      <Field label="Note for buyers (optional)" maxLength={MAX_NOTE_LENGTH} {...bind("note")} />
      <ImageField {...bind("imageUrl")} />
    </div>
  );
}
