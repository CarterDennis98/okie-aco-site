"use client";

import { Suspense, use, useState } from "react";
import { TermsFields } from "@/components/marketplace/listing-form";
import { priceText } from "@/components/products/product-form";
import { ProductImage } from "@/components/products/product-image";
import { PanelBody, PanelForm, SidePanel } from "@/components/ui/side-panel";
import type { ProductChoice } from "@/db/queries/marketplace";
import { plural } from "@/lib/format";
import {
  MAX_DEADLINE_DAYS,
  MAX_LISTINGS_PER_POST,
  parseListingTerms,
  productTitle,
  type ListingTermsFields,
} from "@/lib/marketplace/listing-input";
import { listFoundWins, type FetchWinsResult } from "@/lib/marketplace/win-actions";
import type { FoundWin } from "@/lib/marketplace/win-finder";
import { raffleTimeLabel, toZonedInput } from "@/lib/raffles/time";

/**
 * Fetch orders: the seller's new wins, found in their inboxes, listed in two steps.
 *
 * First every win found, the new ones ticked, and ones already listed or past their deadline
 * shown but not pickable. Then the ticked wins, grouped the way List wins would post them -- a
 * listing per product, one win per winning account -- each filled in from the product list (or
 * what the email calls it) and the fee the seller charged last time, to check and price.
 *
 * Times are Central, like the rest of the Marketplace.
 */

/** Time to check out after the buyer pays: the listing closes this long before the win does. */
const CHECKOUT_LEAD_MS = 2 * 3_600_000;

type Draft = {
  id: string;
  wins: { key: string; account: string | null }[];
  fields: ListingTermsFields;
  /** When the win itself has to be bought by, ISO. */
  expiresAt: string | null;
  subject: string;
};

/** A picture a listing may carry: https only (listing-input.ts). Any other is left off. */
function securePicture(url: string | null | undefined): string {
  return url && url.toLowerCase().startsWith("https://") ? url : "";
}

/** Wins that would post as one listing: same retailer, product, units and deadline. */
function groupOf(win: FoundWin): string {
  const sku = win.product?.sku ?? win.emailSku;
  const product = sku
    ? `sku:${sku.toLowerCase()}`
    : win.productName
      ? `name:${win.productName.toLowerCase()}`
      : `win:${win.key}`;
  return [win.siteKey, product, win.qty, win.expiresAt ?? ""].join("|");
}

/** "Claim and pay by": a couple of hours before the win closes, or a day out when the email didn't say. */
function suggestedDeadline(expiresAt: string | null, now: number): string {
  let at = expiresAt ? Date.parse(expiresAt) - CHECKOUT_LEAD_MS : now + 24 * 3_600_000;
  at = Math.min(at, now + MAX_DEADLINE_DAYS * 86_400_000 - 60_000);
  at = Math.max(at, now + 15 * 60_000);
  return toZonedInput(new Date(at));
}

function draftsFor(wins: FoundWin[], now: number): Draft[] {
  const drafts = new Map<string, Draft>();
  for (const win of wins) {
    const id = groupOf(win);
    const existing = drafts.get(id);
    if (existing) {
      existing.wins.push({ key: win.key, account: win.account });
      continue;
    }
    drafts.set(id, {
      id,
      wins: [{ key: win.key, account: win.account }],
      expiresAt: win.expiresAt,
      subject: win.subject,
      fields: {
        site: win.siteKey,
        name: win.product?.name ?? win.productName ?? "",
        setName: win.product?.setName ?? "",
        sku: win.product?.sku ?? win.emailSku ?? "",
        url: win.product?.url ?? "",
        imageUrl: securePicture(win.product?.imageUrl),
        qty: String(win.qty),
        price: priceText(win.product?.priceCents ?? null),
        fee: priceText(win.lastFeeCents),
        deadline: suggestedDeadline(win.expiresAt, now),
        note: "",
      },
    });
  }
  return [...drafts.values()];
}

const TITLE = "Fetch orders";

export function FetchOrders({
  search,
  ...props
}: {
  /** The look through their inboxes, started by the press that opened this. */
  search: Promise<FetchWinsResult>;
  products: ProductChoice[];
  /** Told what was listed. */
  onDone: (message: string) => void;
  onClose: () => void;
}) {
  return (
    <Suspense
      fallback={
        <SidePanel title={TITLE} onClose={props.onClose}>
          <PanelBody>
            <p role="status" className="text-sm">
              Reading your inboxes…
            </p>
          </PanelBody>
        </SidePanel>
      }
    >
      <Found search={search} {...props} />
    </Suspense>
  );
}

function Found({ search: looking, products, onDone, onClose }: Parameters<typeof FetchOrders>[0]) {
  const search = use(looking);
  const [now] = useState(() => Date.now());
  const wins = search.ok ? search.wins : [];
  const expired = (win: FoundWin) => win.expiresAt !== null && Date.parse(win.expiresAt) <= now;
  const pickable = (win: FoundWin) => !win.listed && !expired(win);
  const [picked, setPicked] = useState(() => new Set(wins.filter(pickable).map((win) => win.key)));
  const [drafts, setDrafts] = useState<Draft[] | null>(null);

  if (!search.ok) {
    return (
      <SidePanel title={TITLE} onClose={onClose}>
        <PanelBody>
          <p role="alert" className="text-sm text-[var(--color-warn)]">
            {search.error}
          </p>
        </PanelBody>
      </SidePanel>
    );
  }

  const unread = search.inboxes.filter((inbox) => inbox.reason);
  const troubles = unread.length > 0 && (
    <div className="mb-4 space-y-1 text-sm text-[var(--color-warn)]">
      {unread.map((inbox) => (
        <p key={inbox.email}>
          Couldn’t read {inbox.email}: {inbox.reason}.
        </p>
      ))}
    </div>
  );

  if (drafts) {
    return (
      <SidePanel title="Price your wins" onClose={onClose}>
        <PriceForm
          key="price"
          drafts={drafts}
          onChange={(id, patch) =>
            setDrafts(
              drafts.map((draft) =>
                draft.id === id ? { ...draft, fields: { ...draft.fields, ...patch } } : draft,
              ),
            )
          }
          products={products}
          onDone={onDone}
          onBack={() => setDrafts(null)}
        />
      </SidePanel>
    );
  }

  if (wins.length === 0) {
    return (
      <SidePanel title={TITLE} onClose={onClose}>
        <PanelBody>
          {troubles}
          <p className="text-sm">No wins in your inboxes from the last {search.days} days.</p>
        </PanelBody>
      </SidePanel>
    );
  }

  const chosen = wins.filter((win) => pickable(win) && picked.has(win.key));
  return (
    <SidePanel title={TITLE} onClose={onClose}>
      <PanelForm
        key="pick"
        action={async () => {
          if (chosen.length === 0) return { ok: false as const, error: "Tick the wins to list." };
          if (chosen.length > MAX_LISTINGS_PER_POST) {
            return { ok: false as const, error: `Tick ${MAX_LISTINGS_PER_POST} wins or fewer.` };
          }
          return { ok: true as const };
        }}
        onDone={() => setDrafts(draftsFor(chosen, now))}
        submit={
          chosen.length > 0
            ? `Price ${chosen.length} ${plural(chosen.length, "win")}`
            : "Price wins"
        }
        onCancel={onClose}
      >
        {troubles}
        <ul>
          {/* What can be listed first. */}
          {[...wins]
            .sort((a, b) => Number(pickable(b)) - Number(pickable(a)))
            .map((win) => {
              const can = pickable(win);
              return (
                <li key={win.key}>
                  <label
                    className={`-mx-3 flex min-h-16 items-center gap-3 rounded-control px-3 py-2 text-sm ${can ? "cursor-pointer hover:bg-[var(--color-elevated)]" : "opacity-60"}`}
                  >
                    <input
                      type="checkbox"
                      checked={can && picked.has(win.key)}
                      disabled={!can}
                      onChange={(event) => {
                        const next = new Set(picked);
                        if (event.currentTarget.checked) next.add(win.key);
                        else next.delete(win.key);
                        setPicked(next);
                      }}
                      className="size-4 shrink-0 accent-[var(--color-brand)]"
                    />
                    <ProductImage src={win.product?.imageUrl ?? null} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold break-words text-white">
                        {win.product ? productTitle(win.product) : (win.productName ?? win.subject)}
                      </span>
                      <span className="block text-xs break-words text-[var(--color-muted)]">
                        {win.account ?? win.inbox}
                      </span>
                      <span className="block text-xs text-[var(--color-muted)]">
                        {win.listed
                          ? "Already listed"
                          : win.expiresAt
                            ? `${expired(win) ? "Expired" : "Buy by"} ${raffleTimeLabel(new Date(win.expiresAt))}`
                            : "No deadline in the email"}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
        </ul>
      </PanelForm>
    </SidePanel>
  );
}

function PriceForm({
  drafts,
  onChange,
  products,
  onDone,
  onBack,
}: {
  drafts: Draft[];
  onChange: (id: string, patch: Partial<ListingTermsFields>) => void;
  products: ProductChoice[];
  onDone: (message: string) => void;
  onBack: () => void;
}) {
  const total = drafts.reduce((sum, draft) => sum + draft.wins.length, 0);

  /** A listing's fields are wrong: bring that listing into view too. */
  function wrong(index: number, error: string) {
    document.getElementById(`fetch-${index}`)?.scrollIntoView({ block: "start" });
    return { ok: false as const, error };
  }

  async function list() {
    for (const [index, draft] of drafts.entries()) {
      const checked = parseListingTerms(draft.fields);
      if (!checked.ok) {
        return wrong(
          index,
          drafts.length > 1 ? `Listing ${index + 1}: ${checked.error}` : checked.error,
        );
      }
    }
    const result = await listFoundWins({
      groups: drafts.map(({ fields, wins }) => ({ fields, wins })),
    }).catch(() => ({
      ok: false as const,
      error: "That didn't save. Check your connection.",
      group: undefined,
    }));
    if (!result.ok && result.group !== undefined) return wrong(result.group, result.error);
    return result;
  }

  return (
    <PanelForm
      action={list}
      submit={`List ${total} ${plural(total, "win")}`}
      submitting="Listing…"
      onCancel={onBack}
      cancelLabel="Back"
      onDone={({ listed, skipped }) =>
        onDone(
          [
            listed > 0
              ? `Listed ${listed} ${plural(listed, "win")} and posted in #marketplace.`
              : "Nothing new to list.",
            skipped > 0 && `${skipped} ${plural(skipped, "was", "were")} already listed.`,
          ]
            .filter(Boolean)
            .join(" "),
        )
      }
    >
      <ol className="space-y-8">
        {drafts.map((draft, index) => (
          <li key={draft.id} id={`fetch-${index}`} className="scroll-mt-2">
            <h3 className="text-base font-semibold text-white">
              {drafts.length > 1 && `Listing ${index + 1}: `}
              {draft.wins.length} {plural(draft.wins.length, "win")}
            </h3>
            <ul className="mt-1 text-sm break-words text-[var(--color-muted)]">
              {draft.wins.map((win) => (
                <li key={win.key}>{win.account ?? draft.subject}</li>
              ))}
            </ul>
            <p className={`mt-1 mb-4 text-sm ${draft.expiresAt ? "" : "text-[var(--color-warn)]"}`}>
              {draft.expiresAt
                ? `Buy by ${raffleTimeLabel(new Date(draft.expiresAt))}`
                : "The email doesn’t say when to buy by"}
            </p>
            <TermsFields
              fields={draft.fields}
              onChange={(patch) => onChange(draft.id, patch)}
              products={products}
            />
          </li>
        ))}
      </ol>
    </PanelForm>
  );
}
