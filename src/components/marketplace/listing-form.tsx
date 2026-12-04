"use client";

import Image from "next/image";
import { useMemo, useRef, useState, useTransition } from "react";
import {
  BUTTON_OUTLINE,
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  FIELD,
  FILTER,
  FILTER_GROUP,
  FILTER_OFF,
  FILTER_ON,
  LABEL,
  PANEL,
} from "@/components/ui/styles";
import type { ProductChoice } from "@/db/queries/marketplace";
import {
  MARKET_SITES,
  MAX_LISTINGS_PER_POST,
  MAX_NOTE_LENGTH,
  MAX_QTY_PER_WIN,
  marketSiteLabel,
  parseListingInput,
  parseListingTerms,
  productTitle,
  type ListingFields,
  type ListingTermsFields,
} from "@/lib/marketplace/listing-input";
import { createListings, updateListings } from "@/lib/marketplace/seller-actions";
import { money } from "@/lib/money";
import { PRODUCT_NAME_LIMIT, SET_NAME_LIMIT, nameFromTargetUrl, targetSku } from "@/lib/products/product-input";
import { matchesSearch, searchTerms } from "@/lib/products/sets";
import { toZonedInput } from "@/lib/raffles/time";
import { siteStyle } from "@/lib/sites";

/**
 * "List wins" and a batch's "Edit" -- a native <dialog>, like the raffle editor.
 *
 * The product is picked from Target Products and Live Raffles, or typed in: picking only fills
 * the fields, its set included ("ETB" alone says little). A new listing can be many identical
 * wins at once -- paste the winning accounts' emails, one per line, and each becomes its own win
 * (that's how order emails find the right claim later, so it comes first), or just say how
 * many. Editing changes the terms of every unclaimed win in the batch; claimed ones keep the
 * fee they were claimed at.
 *
 * Times are Central, like raffles.
 */

const NEED_ACCOUNTS = "Paste the winning accounts' emails, one per line — or choose Just a number.";

const field = `${FIELD} w-full`;
const MATCHES = 6;

export type ListingInitial = {
  batchId: string;
  siteKey: string;
  name: string;
  setName: string | null;
  sku: string | null;
  url: string | null;
  imageUrl: string | null;
  qty: number;
  priceCents: number;
  feeCents: number;
  /** As a Central datetime-local value. */
  deadlineInput: string;
  note: string | null;
};

function blank(): ListingFields {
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
    count: "1",
    accounts: "",
  };
}

function fromInitial(initial: ListingInitial): ListingFields {
  return {
    site: initial.siteKey,
    name: initial.name,
    setName: initial.setName ?? "",
    sku: initial.sku ?? "",
    url: initial.url ?? "",
    imageUrl: initial.imageUrl ?? "",
    qty: String(initial.qty),
    price: (initial.priceCents / 100).toFixed(2),
    fee: (initial.feeCents / 100).toFixed(2),
    deadline: initial.deadlineInput,
    note: initial.note ?? "",
    count: "1",
    accounts: "",
  };
}

export function ListingForm({
  products,
  initial,
  disabledReason,
}: {
  products: ProductChoice[];
  /** The batch being edited; absent for "List wins". */
  initial?: ListingInitial;
  /** Why this person can't list yet (no payment info). Shown instead of the form. */
  disabledReason?: string | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const editing = Boolean(initial);
  const [fields, setFields] = useState<ListingFields>(() =>
    // No deadline until it opens: "a day from now" read on the server and again in the browser
    // would differ, and the form is filled afresh on every open anyway.
    initial ? fromInitial(initial) : { ...blank(), deadline: "" },
  );
  const [query, setQuery] = useState("");
  // The emails first: each win then carries its account, which is how its order emails find it.
  const [mode, setMode] = useState<"count" | "accounts">("accounts");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const id = initial?.batchId ?? "new";

  const terms = useMemo(() => searchTerms(query), [query]);
  const matches = useMemo(
    () =>
      terms.length === 0
        ? []
        : products
            .filter((p) => p.siteKey === fields.site)
            .filter((p) => matchesSearch({ name: p.name, sku: p.sku, setName: p.setName ?? "" }, terms))
            .slice(0, MATCHES),
    [products, terms, fields.site],
  );

  function open() {
    setFields(initial ? fromInitial(initial) : blank());
    setQuery("");
    setMode("accounts");
    setError(null);
    setDone(null);
    dialog.current?.showModal();
  }

  function set<K extends keyof ListingFields>(key: K, value: string) {
    setFields((current) => {
      const next = { ...current, [key]: value };
      if (key === "url" && current.site === "target") {
        if (!current.sku) next.sku = targetSku(value) ?? "";
        if (!current.name) next.name = nameFromTargetUrl(value);
      }
      return next;
    });
  }

  function pick(product: ProductChoice) {
    setFields((current) => ({
      ...current,
      name: product.name,
      // A raffle off the SKU list has none: clear one typed for whatever was there before.
      setName: product.setName ?? "",
      sku: product.sku,
      url: product.url,
      imageUrl: product.imageUrl ?? "",
      price: product.priceCents === null ? current.price : (product.priceCents / 100).toFixed(2),
    }));
    setQuery("");
    setError(null);
  }

  const submitted: ListingFields = mode === "count" ? { ...fields, accounts: "" } : { ...fields, count: "" };
  const created = editing ? null : parseListingInput(submitted);
  const checked = created ?? parseListingTerms(submitted);
  const winCount = created?.ok ? created.value.accounts.length : 1;
  // With no emails, parseListingInput falls back to one win with no account: right for "Just a
  // number", but here it would quietly list one win the seller meant to name.
  const needsAccounts = !editing && mode === "accounts" && !fields.accounts.trim();

  function save() {
    if (!checked.ok) return setError(checked.error);
    if (needsAccounts) return setError(NEED_ACCOUNTS);
    setError(null);
    start(async () => {
      const termFields: ListingTermsFields = {
        site: submitted.site,
        name: submitted.name,
        setName: submitted.setName,
        sku: submitted.sku,
        url: submitted.url,
        imageUrl: submitted.imageUrl,
        qty: submitted.qty,
        price: submitted.price,
        fee: submitted.fee,
        deadline: submitted.deadline,
        note: submitted.note,
      };
      const result = await (initial
        ? updateListings({ batchId: initial.batchId, fields: termFields })
        : createListings({ fields: submitted })
      ).catch(() => ({ ok: false as const, error: "That didn't save. Check your connection." }));
      if (!result.ok) return setError(result.error);
      if ("count" in result) {
        setDone(`Listed ${result.count} win${result.count === 1 ? "" : "s"}. It's posted in #marketplace.`);
      } else {
        dialog.current?.close();
      }
    });
  }

  if (disabledReason && !editing) {
    return <p className="text-sm text-[var(--color-warn)]">{disabledReason}</p>;
  }

  return (
    <>
      {editing ? (
        <button type="button" onClick={open} className={BUTTON_OUTLINE_SM}>
          Edit
        </button>
      ) : (
        <button type="button" onClick={open} className={BUTTON_OUTLINE}>
          List wins
        </button>
      )}

      <dialog
        ref={dialog}
        aria-labelledby={`listing-${id}-title`}
        className={`${PANEL} m-auto max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] overflow-hidden p-0 text-left text-[var(--color-fg)] backdrop:bg-black/60 open:flex open:flex-col`}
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
              <h2 id={`listing-${id}-title`} className="text-base font-semibold text-white">
                {editing ? "Edit listing" : "List wins"}
              </h2>
              <p className="mt-1 text-xs text-[var(--color-muted)]">
                {editing
                  ? "Changes every unclaimed win in this listing. Claimed ones keep the fee they were claimed at."
                  : "Every member sees it on the Marketplace, and it's posted in #marketplace. Unclaimed by the deadline, it goes to the archive."}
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

          {done ? (
            <div className="space-y-4">
              <p role="status" className="text-sm text-[var(--color-fg)]">
                {done}
              </p>
              <div className="flex gap-3">
                <button type="button" onClick={() => dialog.current?.close()} className={BUTTON_PRIMARY}>
                  Done
                </button>
                <button type="button" onClick={open} className={BUTTON_OUTLINE}>
                  List more
                </button>
              </div>
            </div>
          ) : (
            <>
              <div>
                <p id={`listing-${id}-site`} className={LABEL}>
                  Retailer
                </p>
                {/* The style guide's filters, logo first, like the Profiles page's retailer row. */}
                <div role="radiogroup" aria-labelledby={`listing-${id}-site`} className={FILTER_GROUP}>
                  {MARKET_SITES.map((site) => {
                    const style = siteStyle(site.key);
                    const on = fields.site === site.key;
                    return (
                      <button
                        key={site.key}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => set("site", site.key)}
                        className={`${FILTER} ${on ? FILTER_ON : FILTER_OFF}`}
                      >
                        {style.logo ? (
                          <Image
                            src={style.logo}
                            alt=""
                            width={20}
                            height={20}
                            className="size-5 rounded-full object-contain"
                            style={style.needsLightBacking ? { backgroundColor: "#fff", padding: 1 } : undefined}
                          />
                        ) : (
                          <span aria-hidden className="size-5 rounded-full" style={{ backgroundColor: style.tint }} />
                        )}
                        {site.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {products.some((p) => p.siteKey === fields.site) && (
                <div>
                  <label htmlFor={`listing-${id}-find`} className={LABEL}>
                    Pick the product from the SKU list or raffles
                  </label>
                  <input
                    id={`listing-${id}-find`}
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.currentTarget.value)}
                    placeholder="Search names or SKUs"
                    autoComplete="off"
                    className={field}
                  />
                  {terms.length > 0 && (
                    <ul className="mt-1.5 divide-y divide-[var(--color-edge)] overflow-hidden rounded-panel border border-[var(--color-edge)]">
                      {matches.length === 0 ? (
                        <li className="px-3 py-2 text-xs text-[var(--color-muted)]">
                          Nothing matches. Type the product in below instead.
                        </li>
                      ) : (
                        matches.map((product) => (
                          <li key={`${product.siteKey}:${product.sku}`}>
                            <button
                              type="button"
                              onClick={() => pick(product)}
                              className="flex min-h-11 w-full items-center gap-3 px-3 py-1.5 text-left text-sm transition-colors hover:bg-[var(--color-elevated)]"
                            >
                              {product.imageUrl ? (
                                // A plain <img>, as for products: see ProductImage. Its name is
                                // beside it, so it says nothing itself.
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={product.imageUrl}
                                  alt=""
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  className="size-10 shrink-0 rounded-control bg-white object-contain p-0.5"
                                />
                              ) : (
                                <span
                                  aria-hidden
                                  className="size-10 shrink-0 rounded-control border border-[var(--color-edge)]"
                                />
                              )}
                              <span className="flex min-w-0 flex-col">
                                <span className="text-white">{productTitle(product)}</span>
                                <span className="text-xs text-[var(--color-muted)]">
                                  {product.from === "raffle" ? "Raffle" : "SKU list"} · SKU {product.sku}
                                  {product.priceCents !== null ? ` · ${money(product.priceCents)}` : ""}
                                </span>
                              </span>
                            </button>
                          </li>
                        ))
                      )}
                    </ul>
                  )}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
                <div>
                  <label htmlFor={`listing-${id}-name`} className={LABEL}>
                    Product
                  </label>
                  <input
                    id={`listing-${id}-name`}
                    value={fields.name}
                    onChange={(e) => set("name", e.currentTarget.value)}
                    maxLength={PRODUCT_NAME_LIMIT}
                    placeholder="Pokémon TCG: Prismatic Evolutions Elite Trainer Box"
                    className={field}
                  />
                </div>
                <div>
                  <label htmlFor={`listing-${id}-sku`} className={LABEL}>
                    SKU (optional)
                  </label>
                  <input
                    id={`listing-${id}-sku`}
                    value={fields.sku}
                    onChange={(e) => set("sku", e.currentTarget.value)}
                    autoComplete="off"
                    className={field}
                  />
                </div>
              </div>

              <div>
                <label htmlFor={`listing-${id}-set`} className={LABEL}>
                  Set (optional)
                </label>
                <input
                  id={`listing-${id}-set`}
                  value={fields.setName}
                  onChange={(e) => set("setName", e.currentTarget.value)}
                  maxLength={SET_NAME_LIMIT}
                  placeholder="30th Celebration"
                  className={field}
                />
              </div>

              <div>
                <label htmlFor={`listing-${id}-url`} className={LABEL}>
                  {marketSiteLabel(fields.site)} link (optional)
                </label>
                <input
                  id={`listing-${id}-url`}
                  value={fields.url}
                  onChange={(e) => set("url", e.currentTarget.value)}
                  inputMode="url"
                  autoComplete="off"
                  placeholder={fields.site === "target" ? "https://www.target.com/p/…/-/A-95082118" : "https://www.pokemoncenter.com/product/…"}
                  className={field}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor={`listing-${id}-qty`} className={LABEL}>
                    Units per win
                  </label>
                  <input
                    id={`listing-${id}-qty`}
                    inputMode="numeric"
                    value={fields.qty}
                    onChange={(e) => set("qty", e.currentTarget.value.replace(/[^\d]/g, "").slice(0, 2))}
                    className={`${field} tabular-nums`}
                  />
                </div>
                <div>
                  <label htmlFor={`listing-${id}-price`} className={LABEL}>
                    Retail per unit ($)
                  </label>
                  <input
                    id={`listing-${id}-price`}
                    inputMode="decimal"
                    value={fields.price}
                    onChange={(e) => set("price", e.currentTarget.value)}
                    placeholder="49.99"
                    className={`${field} tabular-nums`}
                  />
                </div>
                <div>
                  <label htmlFor={`listing-${id}-fee`} className={LABEL}>
                    Your fee per win ($)
                  </label>
                  <input
                    id={`listing-${id}-fee`}
                    inputMode="decimal"
                    value={fields.fee}
                    onChange={(e) => set("fee", e.currentTarget.value)}
                    placeholder="25"
                    className={`${field} tabular-nums`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor={`listing-${id}-deadline`} className={LABEL}>
                  Claim and pay by (Central)
                </label>
                <input
                  id={`listing-${id}-deadline`}
                  type="datetime-local"
                  value={fields.deadline}
                  onChange={(e) => set("deadline", e.currentTarget.value)}
                  aria-describedby={`listing-${id}-deadline-hint`}
                  className={field}
                />
                <p id={`listing-${id}-deadline-hint`} className="mt-1 text-xs text-[var(--color-muted)]">
                  Leave yourself time to check out after they pay.
                </p>
              </div>

              {!editing && (
                <div className="space-y-2">
                  <p id={`listing-${id}-wins`} className={LABEL}>
                    How many wins?
                  </p>
                  <div role="radiogroup" aria-labelledby={`listing-${id}-wins`} className={FILTER_GROUP}>
                    {(
                      [
                        ["accounts", "One per winning account"],
                        ["count", "Just a number"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={mode === key}
                        onClick={() => {
                          setMode(key);
                          // "Paste the emails -- or choose Just a number" is moot once they switch.
                          setError(null);
                        }}
                        className={`${FILTER} ${mode === key ? FILTER_ON : FILTER_OFF}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {mode === "accounts" ? (
                    <>
                      <textarea
                        aria-label="Winning accounts' emails, one per line"
                        rows={4}
                        value={fields.accounts}
                        onChange={(e) => set("accounts", e.currentTarget.value)}
                        placeholder={"win1@icloud.com\nwin2@icloud.com"}
                        spellCheck={false}
                        className={`${field} font-mono`}
                      />
                      <p className="text-xs text-[var(--color-muted)]">
                        Only you see these. Each email is one win, and its order emails are matched to its
                        claim.
                      </p>
                    </>
                  ) : (
                    <input
                      aria-label="Number of wins"
                      inputMode="numeric"
                      value={fields.count}
                      onChange={(e) => set("count", e.currentTarget.value.replace(/[^\d]/g, "").slice(0, 2))}
                      className={`${FIELD} block w-24 tabular-nums`}
                    />
                  )}
                </div>
              )}

              <div>
                <label htmlFor={`listing-${id}-note`} className={LABEL}>
                  Note for buyers (optional)
                </label>
                <input
                  id={`listing-${id}-note`}
                  value={fields.note}
                  maxLength={MAX_NOTE_LENGTH}
                  onChange={(e) => set("note", e.currentTarget.value)}
                  placeholder="Ships to the buyer's address · PKC invite expires in 48h"
                  className={field}
                />
              </div>

              <details className="text-sm">
                <summary className={`${BUTTON_QUIET} cursor-pointer`}>Picture</summary>
                <div className="mt-2">
                  <label htmlFor={`listing-${id}-image`} className={LABEL}>
                    Picture link (https)
                  </label>
                  <input
                    id={`listing-${id}-image`}
                    value={fields.imageUrl}
                    onChange={(e) => set("imageUrl", e.currentTarget.value)}
                    inputMode="url"
                    className={field}
                  />
                </div>
              </details>

              {checked.ok && !needsAccounts && (
                <p className="text-xs text-[var(--color-muted)]">
                  {editing ? "Each unclaimed win" : `${winCount} win${winCount === 1 ? "" : "s"}`}:{" "}
                  {checked.value.qty > 1 ? `${checked.value.qty} × ` : ""}
                  {productTitle(checked.value)} at {money(checked.value.priceCents)} each, for a{" "}
                  <span className="text-[var(--color-fg)]">{money(checked.value.feeCents)}</span> fee per win.
                </p>
              )}
              {error && (
                <p role="alert" className="text-sm text-[var(--color-warn)]">
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button type="submit" disabled={saving} className={BUTTON_PRIMARY}>
                  {saving
                    ? "Saving…"
                    : editing
                      ? "Save changes"
                      : `List ${winCount > 1 ? `${winCount} wins` : "it"}`}
                </button>
                <p className="text-xs text-[var(--color-muted)]">
                  Up to {MAX_LISTINGS_PER_POST} wins at once, {MAX_QTY_PER_WIN} units each.
                </p>
              </div>
            </>
          )}
        </form>
      </dialog>
    </>
  );
}
