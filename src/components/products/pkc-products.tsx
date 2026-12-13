"use client";

import { useState } from "react";
import {
  ProductImage,
  ProfileChoice,
  Switch,
  type PickProfile,
  type ProfilePick,
} from "@/components/products/pick-controls";
import { DeletePkcProductButton, PkcProductEditor } from "@/components/products/pkc-product-editor";
import {
  BUTTON_DANGER_SM,
  BUTTON_OUTLINE_SM,
  COUNT_NEUTRAL,
  PANEL,
  SECTION_BAR,
  SECTION_TITLE,
} from "@/components/ui/styles";
import type { CatalogProduct } from "@/db/queries/products";
import { money } from "@/lib/money";
import { saveProductChoice } from "@/lib/products/actions";
import { setPkcProductActive } from "@/lib/products/pkc-actions";

/**
 * The SKUs on Pokémon Center Products, and whether to be run for each.
 *
 * Signing up works exactly like entering a Target raffle -- the switch saves the moment it's
 * flipped, every profile by default, "Only some" to narrow it -- through the same save as a
 * Target product (saveProductChoice), which holds the profiles to the product's retailer.
 *
 * Full admins also post, edit, retire and delete SKUs here, and see how many members and
 * profiles each one would run on. Retired SKUs fold away at the end, theirs alone to restore.
 */

const allIn = (): ProfilePick => ({ all: true, profileIds: [] });

export function PkcProducts({
  products,
  retired,
  profiles,
  initialChoices,
  admin,
  counts,
  picks,
}: {
  /** The SKUs posted, in the order they were posted. */
  products: CatalogProduct[];
  /** Retired SKUs: an admin's only. */
  retired: CatalogProduct[];
  profiles: PickProfile[];
  initialChoices: Record<string, ProfilePick>;
  admin: boolean;
  counts: Record<string, { members: number; profiles: number }> | null;
  /** Sign-ups on file per SKU, whatever their profiles: what deleting one deletes. */
  picks: Record<string, number> | null;
}) {
  const [choices, setChoices] = useState<Record<string, ProfilePick>>(initialChoices);
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const active = profiles.filter((p) => p.active);
  const choosable = active.length > 1;
  const sets = [...new Set([...products, ...retired].map((p) => p.setName))].sort();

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
    <section aria-labelledby="pkc-skus" className="mt-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="pkc-skus" className={SECTION_TITLE}>
          <span aria-hidden className={SECTION_BAR} />
          SKUs
        </h2>
        {admin && <PkcProductEditor product={null} sets={sets} />}
      </div>
      {products.length > 0 && (
        <p className="mb-3 max-w-2xl text-sm text-[var(--color-muted)]">
          You&rsquo;re signed up for {on} of {products.length}. Change it any time before the drop.
        </p>
      )}

      {products.length > 0 ? (
        <ul className={`${PANEL} divide-y divide-[var(--color-edge)] overflow-hidden`}>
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
                  <ProductTitle product={product} />
                  {/* One fact a line: run together, they wrap mid-way on a phone. */}
                  <div className="mt-0.5 text-xs text-[var(--color-muted)]">
                    <p>{product.setName}</p>
                    {product.pasFeeCents !== null && <p>PAS: {money(product.pasFeeCents)}/unit</p>}
                    <p>
                      SKU <span className="tabular-nums">{product.sku}</span>
                    </p>
                    {count && (
                      <p>
                        {count.members} member{count.members === 1 ? "" : "s"}, {count.profiles}{" "}
                        profile{count.profiles === 1 ? "" : "s"} signed up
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

                  {admin && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <PkcProductEditor product={product} sets={sets} />
                      <RetireButton id={product.id} active />
                      <DeletePkcProductButton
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
        admin && (
          <p className={`${PANEL} px-4 py-3 text-sm text-[var(--color-muted)]`}>
            No SKUs are posted. &ldquo;Post SKU&rdquo; puts one up for members to sign up for; once
            any is up, the Valor export offers to build from the sign-ups.
          </p>
        )
      )}

      {admin && retired.length > 0 && (
        <details className={`${PANEL} mt-3 px-4 py-3`}>
          <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-sm text-[var(--color-muted)] hover:text-[var(--color-fg)] sm:min-h-0">
            Retired {/* A small count, so one of the few pills left. */}
            <span className={COUNT_NEUTRAL}>{retired.length}</span>
          </summary>
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            Off the page and out of the Valor export. Restoring one brings back every sign-up as it
            was.
          </p>
          <ul className="mt-2 divide-y divide-[var(--color-edge)]">
            {retired.map((product) => (
              <li key={product.id} className="py-2.5 text-sm">
                <span className="text-[var(--color-fg)]">{product.name}</span>{" "}
                <span className="text-xs text-[var(--color-muted)]">
                  · {product.setName} · SKU {product.sku} · {picks?.[product.id] ?? 0} sign-up
                  {(picks?.[product.id] ?? 0) === 1 ? "" : "s"}
                </span>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <RetireButton id={product.id} active={false} />
                  <PkcProductEditor product={product} sets={sets} />
                  <DeletePkcProductButton productId={product.id} picks={picks?.[product.id] ?? 0} />
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function ProductTitle({ product }: { product: CatalogProduct }) {
  return (
    <>
      {/* Underlined throughout, so it reads as a link without an icon -- as a Target product's
          does. The price follows it outside the link, and wraps as one piece. */}
      <a
        href={product.url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sm font-semibold break-words text-white underline decoration-[var(--color-muted)] underline-offset-2 transition-colors hover:decoration-white"
      >
        {product.name}
        <span className="sr-only"> (opens Pokémon Center in a new tab)</span>
      </a>
      {product.priceCents !== null && (
        <span className="ml-1.5 text-xs whitespace-nowrap text-[var(--color-muted)] tabular-nums">
          {money(product.priceCents)}
        </span>
      )}
    </>
  );
}

/** Retire on a posted SKU, edged as a danger; Restore on a retired one, plainly outlined. */
function RetireButton({ id, active }: { id: string; active: boolean }) {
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
          const result = await setPkcProductActive({ id, active: !active }).catch(() => ({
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
