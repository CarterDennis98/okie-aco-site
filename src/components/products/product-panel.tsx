"use client";

import { useState, useTransition } from "react";
import { SKU_ACTIONS } from "@/components/products/sku-actions";
import { ProductImage } from "@/components/products/product-image";
import { ProfilePicks, type PickProfile } from "@/components/products/profile-picks";
import type { SaveResult } from "@/components/products/use-picks";
import { PanelFacts } from "@/components/ui/facts";
import { PanelBody, PanelForm, SidePanel, useLeavePanel } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE_SM } from "@/components/ui/styles";
import type { CatalogProduct } from "@/db/queries/products";
import { money } from "@/lib/money";
import { saveProductChoice } from "@/lib/products/actions";
import { setDropProductActive } from "@/lib/products/admin-actions";
import { draftOf, pickFrom } from "@/lib/products/pick-draft";
import type { Choice } from "@/lib/products/selection";
import { SKU_LISTS, type SkuSite } from "@/lib/products/sku-lists";
import { siteStyle } from "@/lib/sites";

export type ProductSite = "target" | SkuSite;

const OFFLINE = { ok: false as const, error: "That didn't save. Check your connection." };

function setActive(site: ProductSite, id: string, active: boolean): Promise<SaveResult> {
  if (site !== "target") return SKU_ACTIONS[site].setActive({ id, active });
  const form = new FormData();
  form.set("id", id);
  form.set("active", String(active));
  return setDropProductActive(form);
}

/**
 * One product: what it costs, and which of the member's profiles run it. Whoever posts here
 * also gets from it to the product's own form.
 */
export function ProductPanel({
  site,
  product,
  profiles,
  choice,
  canPost,
  onEdit,
  onSaved,
  onClose,
}: {
  site: ProductSite;
  product: CatalogProduct;
  profiles: PickProfile[];
  choice: Choice | undefined;
  canPost: boolean;
  onEdit: () => void;
  onSaved: (choice: Choice | null) => void;
  onClose: () => void;
}) {
  const active = profiles.filter((p) => p.active);
  const listed = active.map((p) => p.id);
  const [draft, setDraft] = useState(() => draftOf(choice, listed, product.maxQty));
  // Only Target's checkouts take a qty; the other bots buy what their own tasks are set to.
  const takesQty = site === "target";

  async function save() {
    const next = pickFrom(draft, choice, listed, product.maxQty);
    if (!next && !choice) return { ok: true as const };
    const result = await saveProductChoice({
      productIds: [product.id],
      mode: next === null ? "off" : next.all ? "all" : "some",
      profileIds: next?.profileIds ?? [],
      ...(next && takesQty ? { qty: next.qty, profileQty: next.profileQty } : {}),
    }).catch(() => OFFLINE);
    if (result.ok) onSaved(next);
    return result;
  }

  const about = (
    <>
      <PanelFacts
        facts={{
          Price: product.priceCents && money(product.priceCents),
          "PAS fee per unit": product.pasFeeCents !== null ? money(product.pasFeeCents) : null,
          "Limit per checkout": product.maxQty,
          SKU: site === "target" || SKU_LISTS[site].showSku ? product.sku : null,
        }}
      />
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
        {product.url && <ProductLink href={product.url} site={site} />}
        {canPost && <PostControls site={site} product={product} onEdit={onEdit} onDone={onClose} />}
      </div>
    </>
  );

  return (
    <SidePanel
      title={product.name}
      over={product.setName || undefined}
      lead={<ProductImage src={product.imageUrl} size="size-12" />}
      onClose={onClose}
    >
      {product.active ? (
        <PanelForm action={save} submit="Save changes" onDone={onClose} onCancel={onClose}>
          {about}
          <ProfilePicks
            title="Runs on"
            profiles={active}
            draft={draft}
            onChange={setDraft}
            limit={
              takesQty ? { maxQty: product.maxQty, retailer: siteStyle(site).label } : undefined
            }
          />
        </PanelForm>
      ) : (
        <PanelBody>{about}</PanelBody>
      )}
    </SidePanel>
  );
}

export function ProductLink({ href, site }: { href: string; site: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center text-sm underline decoration-[var(--color-edge-strong)] underline-offset-2 hover:text-white sm:min-h-9"
    >
      Open on {siteStyle(site).label}
    </a>
  );
}

function PostControls({
  site,
  product,
  onEdit,
  onDone,
}: {
  site: ProductSite;
  product: CatalogProduct;
  onEdit: () => void;
  onDone: () => void;
}) {
  const leave = useLeavePanel();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const button = `${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => leave(onEdit)} className={button}>
        Edit product
      </button>
      <button
        type="button"
        disabled={pending}
        data-tip={
          product.active
            ? "Takes it off the page and out of exports. Sign-ups are kept."
            : undefined
        }
        onClick={() =>
          leave(() =>
            start(async () => {
              const result = await setActive(site, product.id, !product.active).catch(
                () => OFFLINE,
              );
              if (result.ok) onDone();
              else setError(result.error);
            }),
          )
        }
        className={button}
      >
        {product.active ? "Retire product" : "Restore product"}
      </button>
      {error && (
        <span role="alert" className="basis-full text-sm text-[var(--color-warn)]">
          {error}
        </span>
      )}
    </span>
  );
}
