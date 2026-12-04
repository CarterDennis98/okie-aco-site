"use client";

import { useMemo, useState } from "react";
import { FIELD, LABEL } from "@/components/ui/styles";
import type { ProductChoice } from "@/db/queries/marketplace";
import { productTitle } from "@/lib/marketplace/listing-input";
import { money } from "@/lib/money";
import { matchesSearch, searchTerms } from "@/lib/products/sets";

const MATCHES = 6;

/**
 * "Pick the product from the SKU list or raffles": a search over the retailer's listed products
 * whose pick fills a listing's fields. Shared by List wins and Fetch orders. Nothing at all for a
 * retailer with no listed products -- Premium Bandai, so far: the name is typed in.
 */
export function ProductPicker({
  id,
  products,
  siteKey,
  onPick,
  label = "Pick the product from the SKU list or raffles",
}: {
  id: string;
  products: ProductChoice[];
  siteKey: string;
  onPick: (product: ProductChoice) => void;
  label?: string;
}) {
  const [query, setQuery] = useState("");
  const terms = useMemo(() => searchTerms(query), [query]);
  const own = useMemo(() => products.filter((p) => p.siteKey === siteKey), [products, siteKey]);
  const matches = useMemo(
    () =>
      terms.length === 0
        ? []
        : own.filter((p) => matchesSearch({ name: p.name, sku: p.sku, setName: p.setName ?? "" }, terms)).slice(0, MATCHES),
    [own, terms],
  );
  if (own.length === 0) return null;

  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <input
        id={id}
        type="search"
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        placeholder="Search names or SKUs"
        autoComplete="off"
        className={`${FIELD} w-full`}
      />
      {terms.length > 0 && (
        <ul className="mt-1.5 divide-y divide-[var(--color-edge)] overflow-hidden rounded-panel border border-[var(--color-edge)]">
          {matches.length === 0 ? (
            <li className="px-3 py-2 text-xs text-[var(--color-muted)]">Nothing matches. Type the product in below instead.</li>
          ) : (
            matches.map((product) => (
              <li key={`${product.siteKey}:${product.sku}`}>
                <button
                  type="button"
                  onClick={() => {
                    onPick(product);
                    setQuery("");
                  }}
                  className="flex min-h-11 w-full items-center gap-3 px-3 py-1.5 text-left text-sm transition-colors hover:bg-[var(--color-elevated)]"
                >
                  {product.imageUrl ? (
                    // A plain <img>, as for products: see ProductImage. Its name is beside it, so
                    // it says nothing itself.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={product.imageUrl}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="size-10 shrink-0 rounded-control bg-white object-contain p-0.5"
                    />
                  ) : (
                    <span aria-hidden className="size-10 shrink-0 rounded-control border border-[var(--color-edge)]" />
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
  );
}
