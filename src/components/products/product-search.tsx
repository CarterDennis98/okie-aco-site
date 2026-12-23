"use client";

import { useState } from "react";
import { ProductImage } from "@/components/products/product-image";
import { Field } from "@/components/ui/field";
import { matchesSearch, searchTerms } from "@/lib/products/sets";

/** Products offered for a search, at most. */
const MATCHES = 6;

type Searchable = { name: string; sku: string; setName: string | null; imageUrl: string | null };

/** A search over the products already listed, for a form that can be filled in from one. */
export function ProductSearch<P extends Searchable>({
  products,
  titleOf = (product) => product.name,
  onPick,
}: {
  products: P[];
  titleOf?: (product: P) => string;
  onPick: (product: P) => void;
}) {
  const [query, setQuery] = useState("");
  const terms = searchTerms(query);
  const matches =
    terms.length === 0
      ? []
      : products
          .filter((p) => matchesSearch({ ...p, setName: p.setName ?? "" }, terms))
          .slice(0, MATCHES);
  if (products.length === 0) return null;

  return (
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
            <li key={product.sku}>
              <button
                type="button"
                onClick={() => {
                  onPick(product);
                  setQuery("");
                }}
                className="-mx-3 flex min-h-12 w-[calc(100%+1.5rem)] items-center gap-3 rounded-control px-3 py-1 text-left text-sm transition-colors hover:bg-[var(--color-elevated)]"
              >
                <ProductImage src={product.imageUrl} size="size-9" />
                <span className="min-w-0 flex-1 truncate text-white">{titleOf(product)}</span>
              </button>
            </li>
          ))}
          {matches.length === 0 && (
            <li className="py-2 text-sm text-[var(--color-muted)]">No products match</li>
          )}
        </ul>
      )}
    </div>
  );
}
