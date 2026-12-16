"use client";

import { useState } from "react";
import {
  ProductImage,
  ProfileChoice,
  Switch,
  type PickProfile,
  type ProfilePick,
} from "@/components/products/pick-controls";
import { SKU_ACTIONS } from "@/components/products/sku-actions";
import { DeleteSkuButton, SkuProductEditor } from "@/components/products/sku-product-editor";
import {
  BUTTON_DANGER_SM,
  BUTTON_OUTLINE_SM,
  COUNT_NEUTRAL,
  PANEL,
  ROWS_TWO_UP,
  SECTION_BAR,
  SECTION_TITLE,
} from "@/components/ui/styles";
import type { CatalogProduct } from "@/db/queries/products";
import { money } from "@/lib/money";
import { saveProductChoice } from "@/lib/products/actions";
import { SKU_LISTS, type SkuSite } from "@/lib/products/sku-lists";
import { siteStyle } from "@/lib/sites";

/**
 * The SKUs on a retailer's SKU page, and whether to be run for each.
 *
 * Signing up works exactly like entering a Target raffle -- the switch saves the moment it's
 * flipped, every profile by default, "Only some" to narrow it -- through the same save as a
 * Target product (saveProductChoice), which holds the profiles to the product's retailer.
 *
 * Whoever posts here (mayPostSkus, sku-lists.ts) also edits, retires and deletes SKUs, and sees
 * how many members and profiles each one would run on. Retired SKUs fold away at the end, theirs
 * alone to restore.
 */

const allIn = (): ProfilePick => ({ all: true, profileIds: [] });

export function SkuProducts({
  site,
  products,
  retired,
  profiles,
  initialChoices,
  canPost,
  counts,
  ownCounts = false,
  picks,
}: {
  site: SkuSite;
  /** The SKUs posted, in the order they were posted. */
  products: CatalogProduct[];
  /** Retired SKUs: only for whoever posts here. */
  retired: CatalogProduct[];
  profiles: PickProfile[];
  initialChoices: Record<string, ProfilePick>;
  canPost: boolean;
  counts: Record<string, { members: number; profiles: number }> | null;
  /** The counts cover only the viewer's own members: a runner's, who runs nobody else. */
  ownCounts?: boolean;
  /** Sign-ups on file per SKU, whatever their profiles: what deleting one deletes. */
  picks: Record<string, number> | null;
}) {
  const { showSku, copy } = SKU_LISTS[site];
  const [choices, setChoices] = useState<Record<string, ProfilePick>>(initialChoices);
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const active = profiles.filter((p) => p.active);
  const choosable = active.length > 1;
  const sets = [...new Set([...products, ...retired].map((p) => p.setName).filter(Boolean))].sort();

  /** Saves `next` for a SKU: null switches it off. Optimistic, undone on refusal. */
  async function save(productId: string, next: ProfilePick | null) {
    const before = choices[productId];
    setChoices((current) => {
      const copy = { ...current };
      if (next) copy[productId] = next;
      else delete copy[productId];
      return copy;
    });
    setErrors((current) => {
      const copy = { ...current };
      delete copy[productId];
      return copy;
    });
    setSaving((current) => new Set([...current, productId]));

    const result = await saveProductChoice({
      productIds: [productId],
      mode: next === null ? "off" : next.all ? "all" : "some",
      profileIds: next && !next.all ? next.profileIds : [],
    }).catch(() => ({ ok: false as const, error: "That didn't save. Check your connection." }));

    setSaving((current) => new Set([...current].filter((id) => id !== productId)));
    if (!result.ok) {
      setChoices((current) => {
        const copy = { ...current };
        if (before) copy[productId] = before;
        else delete copy[productId];
        return copy;
      });
      setErrors((current) => ({ ...current, [productId]: result.error }));
    }
  }

  const on = products.filter((p) => choices[p.id]).length;

  return (
    <section aria-labelledby="skus" className="mt-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="skus" className={SECTION_TITLE}>
          <span aria-hidden className={SECTION_BAR} />
          SKUs
        </h2>
        {canPost && <SkuProductEditor site={site} product={null} sets={sets} />}
      </div>
      {products.length > 0 && (
        <p className="mb-3 max-w-2xl text-sm text-[var(--color-muted)]">
          You&rsquo;re signed up for {on} of {products.length}. Change it any time before the drop.
        </p>
      )}

      {products.length > 0 ? (
        <ul className={`${PANEL} ${ROWS_TWO_UP} overflow-hidden`}>
          {products.map((product) => {
            const choice = choices[product.id];
            const busy = saving.has(product.id);
            const count = counts?.[product.id];
            return (
              // The switch first, centred on the row, as on a Target product.
              <li key={product.id} className="flex items-center gap-4 px-4 py-3">
                <Switch
                  on={Boolean(choice)}
                  disabled={busy}
                  label={`Run me for ${product.name}`}
                  onChange={() => save(product.id, choice ? null : allIn())}
                />
                <ProductImage src={product.imageUrl} />
                <div className="min-w-0 flex-1">
                  <ProductTitle product={product} site={site} />
                  {/* One fact a line: run together, they wrap mid-way on a phone. */}
                  <div className="mt-0.5 text-xs text-[var(--color-muted)]">
                    {product.setName && <p>{product.setName}</p>}
                    {product.pasFeeCents !== null && <p>PAS: {money(product.pasFeeCents)}/unit</p>}
                    {showSku && (
                      <p>
                        SKU <span className="tabular-nums">{product.sku}</span>
                      </p>
                    )}
                    {count && (
                      <p>
                        {count.members} {ownCounts ? "of your " : ""}member
                        {count.members === 1 && !ownCounts ? "" : "s"}, {count.profiles} profile
                        {count.profiles === 1 ? "" : "s"} signed up
                      </p>
                    )}
                  </div>

                  {choice && choosable && (
                    <ProfileChoice
                      productName={product.name}
                      choice={choice}
                      profiles={active}
                      disabled={busy}
                      onChange={(next) => save(product.id, next)}
                    />
                  )}

                  {errors[product.id] && (
                    <p role="alert" className="mt-1.5 text-xs text-[var(--color-warn)]">
                      {errors[product.id]}
                    </p>
                  )}

                  {canPost && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <SkuProductEditor site={site} product={product} sets={sets} />
                      <RetireButton site={site} id={product.id} active />
                      <DeleteSkuButton
                        site={site}
                        productId={product.id}
                        picks={picks?.[product.id] ?? 0}
                      />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        canPost && (
          <p className={`${PANEL} px-4 py-3 text-sm text-[var(--color-muted)]`}>{copy.empty}</p>
        )
      )}

      {canPost && retired.length > 0 && (
        <details className={`${PANEL} mt-3 px-4 py-3`}>
          <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-sm text-[var(--color-muted)] hover:text-[var(--color-fg)] sm:min-h-0">
            Retired {/* A small count, so one of the few pills left. */}
            <span className={COUNT_NEUTRAL}>{retired.length}</span>
          </summary>
          <p className="mt-1 text-xs text-[var(--color-muted)]">{copy.retired}</p>
          <ul className="mt-2 divide-y divide-[var(--color-edge)]">
            {retired.map((product) => (
              <li key={product.id} className="py-2.5 text-sm">
                <span className="text-[var(--color-fg)]">{product.name}</span>{" "}
                <span className="text-xs text-[var(--color-muted)]">
                  {product.setName && `· ${product.setName} `}
                  {showSku && `· SKU ${product.sku} `}· {picks?.[product.id] ?? 0} sign-up
                  {(picks?.[product.id] ?? 0) === 1 ? "" : "s"}
                </span>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <RetireButton site={site} id={product.id} active={false} />
                  <SkuProductEditor site={site} product={product} sets={sets} />
                  <DeleteSkuButton
                    site={site}
                    productId={product.id}
                    picks={picks?.[product.id] ?? 0}
                  />
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function ProductTitle({ product, site }: { product: CatalogProduct; site: SkuSite }) {
  return (
    <>
      {/* Underlined throughout, so it reads as a link without an icon -- as a Target product's
          does. The price follows it outside the link, and wraps as one piece. One posted before
          its page was up has nothing to open, and is plain text until it does. */}
      {product.url ? (
        <a
          href={product.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-semibold break-words text-white underline decoration-[var(--color-muted)] underline-offset-2 transition-colors hover:decoration-white"
        >
          {product.name}
          <span className="sr-only"> (opens {siteStyle(site).label} in a new tab)</span>
        </a>
      ) : (
        <span className="text-sm font-semibold break-words text-white">{product.name}</span>
      )}
      {product.priceCents !== null && (
        <span className="ml-1.5 text-xs whitespace-nowrap text-[var(--color-muted)] tabular-nums">
          {money(product.priceCents)}
        </span>
      )}
    </>
  );
}

/** Retire on a posted SKU, edged as a danger; Restore on a retired one, plainly outlined. */
function RetireButton({ site, id, active }: { site: SkuSite; id: string; active: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const result = await SKU_ACTIONS[site].setActive({ id, active: !active }).catch(() => ({
            ok: false as const,
            error: "That didn't go through. Check your connection.",
          }));
          setBusy(false);
          if (!result.ok) setError(result.error);
        }}
        className={`${active ? BUTTON_DANGER_SM : BUTTON_OUTLINE_SM} inline-flex min-h-11 items-center sm:min-h-0`}
      >
        {busy ? "…" : active ? "Retire" : "Restore"}
      </button>
      {error && (
        <span role="alert" className="text-xs text-[var(--color-warn)]">
          {error}
        </span>
      )}
    </>
  );
}
