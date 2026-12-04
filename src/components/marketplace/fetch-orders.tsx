"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState, useTransition } from "react";
import { ProductPicker } from "@/components/marketplace/product-picker";
import { Status } from "@/components/ui/status";
import { BUTTON_OUTLINE, BUTTON_OUTLINE_SM, BUTTON_PRIMARY, BUTTON_QUIET, FIELD, LABEL, PANEL } from "@/components/ui/styles";
import type { ProductChoice } from "@/db/queries/marketplace";
import { relativeTime } from "@/lib/format";
import {
  MAX_DEADLINE_DAYS,
  MAX_LISTINGS_PER_POST,
  MAX_NOTE_LENGTH,
  MAX_QTY_PER_WIN,
  marketSiteLabel,
  parseListingTerms,
  productTitle,
  type ListingTermsFields,
} from "@/lib/marketplace/listing-input";
import { fetchSellerWins, listFoundWins, type FetchWinsResult } from "@/lib/marketplace/win-actions";
import type { FoundWin } from "@/lib/marketplace/win-finder";
import { money } from "@/lib/money";
import { PRODUCT_NAME_LIMIT, SET_NAME_LIMIT } from "@/lib/products/product-input";
import { raffleTimeLabel, toZonedInput } from "@/lib/raffles/time";
import { siteStyle } from "@/lib/sites";

/**
 * Fetch orders: the seller's new wins, found in their inboxes, listed in a few clicks.
 *
 * Three steps in one dialog. It reads the inboxes as it opens and lists every win it found --
 * the new ones ticked, ones already listed or past their deadline shown but not pickable. Next,
 * the ticked wins are grouped the way List wins would post them -- a listing per product, one win
 * per winning account -- each filled in from the SKU list (or what the email calls it) and the fee
 * the seller charged last time, to check, fix and price. Then List posts them all.
 *
 * Times are Central, like the rest of the Marketplace.
 */

const field = `${FIELD} w-full`;
/** Time to check out after the buyer pays: the listing closes this long before the win does. */
const CHECKOUT_LEAD_MS = 2 * 3_600_000;

type WinRef = { key: string; account: string | null };

type Draft = {
  id: string;
  wins: WinRef[];
  fields: ListingTermsFields;
  /** When the win itself has to be bought by, ISO, and how the email put it. */
  expiresAt: string | null;
  expiresText: string | null;
  /** True when the product came from the SKU list or a raffle, not the email's own words. */
  matched: boolean;
  subject: string;
};

/**
 * A product's picture, if it's one a listing may carry: https only (listing-input.ts). This dialog
 * has no picture field to fix one in, so anything else is left off rather than blocking the post.
 */
function securePicture(url: string | null | undefined): string {
  return url && url.toLowerCase().startsWith("https://") ? url : "";
}

/** Wins that would post as one listing: same retailer, product, units and deadline. */
function groupOf(win: FoundWin): string {
  const sku = win.product?.sku ?? win.emailSku;
  const product = sku ? `sku:${sku.toLowerCase()}` : win.productName ? `name:${win.productName.toLowerCase()}` : `win:${win.key}`;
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
      expiresText: win.expiresText,
      matched: Boolean(win.product),
      subject: win.subject,
      fields: {
        site: win.siteKey,
        name: win.product?.name ?? win.productName ?? "",
        setName: win.product?.setName ?? "",
        sku: win.product?.sku ?? win.emailSku ?? "",
        url: win.product?.url ?? "",
        imageUrl: securePicture(win.product?.imageUrl),
        qty: String(win.qty),
        price: win.product?.priceCents != null ? (win.product.priceCents / 100).toFixed(2) : "",
        fee: win.lastFeeCents != null ? (win.lastFeeCents / 100).toFixed(2) : "",
        deadline: suggestedDeadline(win.expiresAt, now),
        note: "",
      },
    });
  }
  return [...drafts.values()];
}

/** The retailer's logo, 20px. `className` places it: inline in a line of text, or in a flex row. */
function RetailerMark({ siteKey, className = "" }: { siteKey: string; className?: string }) {
  const style = siteStyle(siteKey);
  return style.logo ? (
    <Image
      src={style.logo}
      alt=""
      width={20}
      height={20}
      className={`size-5 shrink-0 rounded-full object-contain ${className}`}
      style={style.needsLightBacking ? { backgroundColor: "#fff", padding: 1 } : undefined}
    />
  ) : (
    <span aria-hidden className={`size-5 shrink-0 rounded-full ${className}`} style={{ backgroundColor: style.tint }} />
  );
}

function Picture({ url }: { url: string | null | undefined }) {
  return url ? (
    // A plain <img>, as for products: see ProductImage. Its name is beside it.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-10 shrink-0 rounded-control bg-white object-contain p-0.5" />
  ) : (
    <span aria-hidden className="size-10 shrink-0 rounded-control border border-[var(--color-edge)]" />
  );
}

export function FetchOrders({ products, disabledReason }: { products: ProductChoice[]; disabledReason: string | null }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<"reading" | "pick" | "terms" | "done">("reading");
  const [search, setSearch] = useState<FetchWinsResult | null>(null);
  const [now, setNow] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState<{ text: string; group: number | null } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const body = useRef<HTMLDivElement>(null);

  // Each step starts at its top: on a phone the seller scrolls down to Next or List, and the
  // next step would otherwise open part-way down its first listing.
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [step]);

  const wins = search?.ok ? search.wins : [];
  const expired = (win: FoundWin) => win.expiresAt !== null && Date.parse(win.expiresAt) <= now;
  const pickable = (win: FoundWin) => !win.listed && !expired(win);
  const chosen = wins.filter((win) => picked.has(win.key) && pickable(win));
  const total = drafts.reduce((sum, draft) => sum + draft.wins.length, 0);

  function open() {
    setStep("reading");
    setSearch(null);
    setError(null);
    setDone(null);
    setDrafts([]);
    dialog.current?.showModal();
    start(async () => {
      const result = await fetchSellerWins().catch(
        (): FetchWinsResult => ({ ok: false, error: "Couldn't reach the site. Check your connection." }),
      );
      const at = Date.now();
      setNow(at);
      setSearch(result);
      if (result.ok) {
        setPicked(new Set(result.wins.filter((w) => !w.listed && !(w.expiresAt && Date.parse(w.expiresAt) <= at)).map((w) => w.key)));
      }
      setStep("pick");
    });
  }

  function close() {
    dialog.current?.close();
  }

  function toggle(key: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function update(id: string, change: Partial<ListingTermsFields>) {
    setDrafts((current) => current.map((draft) => (draft.id === id ? { ...draft, fields: { ...draft.fields, ...change } } : draft)));
    setError(null);
  }

  function pick(id: string, product: ProductChoice) {
    setDrafts((current) =>
      current.map((draft) =>
        draft.id === id
          ? {
              ...draft,
              matched: true,
              fields: {
                ...draft.fields,
                name: product.name,
                setName: product.setName ?? "",
                sku: product.sku,
                url: product.url,
                imageUrl: securePicture(product.imageUrl),
                price: product.priceCents === null ? draft.fields.price : (product.priceCents / 100).toFixed(2),
              },
            }
          : draft,
      ),
    );
    setError(null);
  }

  /** A listing's fields are wrong: say so by the List button, and bring that listing into view. */
  function fail(text: string, group: number | null) {
    setError({ text, group });
    if (group !== null) document.getElementById(`fetch-${group}-card`)?.scrollIntoView({ block: "nearest" });
  }

  function list() {
    for (const [index, draft] of drafts.entries()) {
      const checked = parseListingTerms(draft.fields);
      if (!checked.ok) return fail(drafts.length > 1 ? `Listing ${index + 1}: ${checked.error}` : checked.error, index);
    }
    setError(null);
    start(async () => {
      const result = await listFoundWins({ groups: drafts.map((draft) => ({ fields: draft.fields, wins: draft.wins })) }).catch(
        () => ({ ok: false as const, error: "That didn't save. Check your connection.", group: undefined }),
      );
      if (!result.ok) return fail(result.error, result.group ?? null);
      const parts = [
        result.listed > 0
          ? `Listed ${result.listed} win${result.listed === 1 ? "" : "s"}${result.batches > 1 ? ` in ${result.batches} listings` : ""} — posted in #marketplace.`
          : "Nothing new to list.",
        result.skipped > 0 ? `${result.skipped} ${result.skipped === 1 ? "was" : "were"} already listed.` : "",
      ];
      setDone(parts.filter(Boolean).join(" "));
      setStep("done");
      router.refresh();
    });
  }

  return (
    <>
      <button type="button" onClick={open} className={BUTTON_OUTLINE_SM}>
        Fetch orders
      </button>

      <dialog
        ref={dialog}
        aria-labelledby="fetch-orders-title"
        className={`${PANEL} m-auto max-h-[calc(100dvh-2rem)] w-[min(44rem,calc(100vw-2rem))] overflow-hidden p-0 text-left text-[var(--color-fg)] backdrop:bg-black/60 open:flex open:flex-col`}
      >
        <div ref={body} className="relative min-h-0 flex-1 space-y-4 overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id="fetch-orders-title" className="text-base font-semibold text-white">
                {step === "terms" ? "Price your wins" : "Fetch orders"}
              </h2>
              {step !== "done" && (
                <p className="mt-1 text-xs text-[var(--color-muted)]">
                  {step === "terms"
                    ? "One listing per product, one win per winning account. Check what's filled in, set your fee, and list them."
                    : `New raffle wins and invites in your inboxes from the last ${search?.ok ? search.days : 10} days. Tick the ones to list.`}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={close}
              aria-label="Close"
              className="-mt-1 -mr-1 inline-flex size-11 shrink-0 items-center justify-center rounded-control text-[var(--color-muted)] hover:text-[var(--color-fg)] sm:size-8"
            >
              ✕
            </button>
          </div>

          {step === "reading" && (
            <p role="status" className="text-sm text-[var(--color-muted)]">
              Reading your inboxes…
            </p>
          )}

          {step === "pick" && search && !search.ok && (
            <div className="space-y-4">
              <p role="alert" className="text-sm text-[var(--color-warn)]">
                {search.error}
              </p>
              <button type="button" onClick={close} className={BUTTON_OUTLINE}>
                Close
              </button>
            </div>
          )}

          {step === "pick" && search?.ok && (
            <>
              {search.inboxes
                .filter((inbox) => inbox.reason)
                .map((inbox) => (
                  <p key={inbox.email} className="text-xs text-[var(--color-warn)]">
                    Couldn&rsquo;t read {inbox.email}: {inbox.reason}.
                  </p>
                ))}

              {wins.length === 0 ? (
                <p className="text-sm text-[var(--color-muted)]">
                  No wins in the last {search.days} days. Fetch orders picks up Target, Pokémon Center and Premium Bandai
                  emails that say you won or were invited to buy. Missing one? List it with List wins below.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--color-edge)] overflow-hidden rounded-panel border border-[var(--color-edge)]">
                  {wins.map((win) => {
                    const can = pickable(win);
                    const title = win.product
                      ? productTitle(win.product)
                      : win.productName ?? "Product not recognised — you'll name it next";
                    return (
                      <li key={win.key}>
                        <label
                          className={`flex items-start gap-3 px-3 py-2.5 ${can ? "cursor-pointer hover:bg-[var(--color-elevated)]" : "opacity-60"}`}
                        >
                          <input
                            type="checkbox"
                            checked={can && picked.has(win.key)}
                            disabled={!can}
                            onChange={() => toggle(win.key)}
                            className="mt-1 size-4 shrink-0"
                          />
                          <Picture url={win.product?.imageUrl} />
                          <span className="min-w-0 flex-1">
                            <span className={`block text-sm ${win.product ? "text-white" : "text-[var(--color-fg)] italic"}`}>
                              {win.qty > 1 ? `${win.qty} × ` : ""}
                              {title}
                            </span>
                            <span className="mt-0.5 block text-xs text-[var(--color-muted)]">
                              <RetailerMark siteKey={win.siteKey} className="mr-1.5 inline-block align-[-0.375rem]" />
                              {marketSiteLabel(win.siteKey)}
                              {win.account ? ` · ${win.account}` : ""}
                              {win.expiresAt ? ` · buy by ${raffleTimeLabel(new Date(win.expiresAt))}` : " · no deadline in the email"}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-[var(--color-muted)]">
                              &ldquo;{win.subject}&rdquo; · {relativeTime(new Date(win.receivedAt), new Date(now))}
                            </span>
                          </span>
                          {win.listed ? (
                            <Status tone="neutral">Listed</Status>
                          ) : expired(win) ? (
                            <Status tone="warn">Expired</Status>
                          ) : null}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={chosen.length === 0 || chosen.length > MAX_LISTINGS_PER_POST}
                  onClick={() => {
                    setDrafts(draftsFor(chosen, now));
                    setError(null);
                    setStep("terms");
                  }}
                  className={BUTTON_PRIMARY}
                >
                  {chosen.length ? `Next: price ${chosen.length} win${chosen.length === 1 ? "" : "s"}` : "Next"}
                </button>
                <button type="button" onClick={close} className={BUTTON_QUIET}>
                  Cancel
                </button>
                {chosen.length > MAX_LISTINGS_PER_POST && (
                  <p className="text-xs text-[var(--color-warn)]">Up to {MAX_LISTINGS_PER_POST} wins at a time.</p>
                )}
              </div>
            </>
          )}

          {step === "terms" && (
            <>
              <ol className="space-y-3">
                {drafts.map((draft, index) => {
                  const id = `fetch-${index}`;
                  const accounts = draft.wins.map((w) => w.account ?? "no address");
                  return (
                    <li
                      key={draft.id}
                      id={`${id}-card`}
                      className={`space-y-3 rounded-panel border p-3 ${error?.group === index ? "border-[var(--color-warn)]" : "border-[var(--color-edge)]"}`}
                    >
                      <div className="flex items-start gap-3">
                        <Picture url={draft.fields.imageUrl} />
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
                            <RetailerMark siteKey={draft.fields.site} />
                            {draft.wins.length} win{draft.wins.length === 1 ? "" : "s"} · {marketSiteLabel(draft.fields.site)}
                          </p>
                          <p className="mt-0.5 font-mono text-xs break-all text-[var(--color-muted)]">{accounts.join(", ")}</p>
                          <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                            {draft.expiresAt
                              ? `The email says buy by ${raffleTimeLabel(new Date(draft.expiresAt))}.`
                              : "The email didn't say when it has to be bought by — check before you list."}
                            {!draft.matched && ` Not on the SKU list — “${draft.subject}”.`}
                          </p>
                        </div>
                      </div>

                      <ProductPicker
                        id={`${id}-find`}
                        products={products}
                        siteKey={draft.fields.site}
                        onPick={(product) => pick(draft.id, product)}
                        label={draft.matched ? "Not this product? Pick another" : "Pick the product from the SKU list or raffles"}
                      />

                      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
                        <div>
                          <label htmlFor={`${id}-name`} className={LABEL}>
                            Product
                          </label>
                          <input
                            id={`${id}-name`}
                            value={draft.fields.name}
                            maxLength={PRODUCT_NAME_LIMIT}
                            onChange={(e) => update(draft.id, { name: e.currentTarget.value })}
                            className={field}
                          />
                        </div>
                        <div>
                          <label htmlFor={`${id}-set`} className={LABEL}>
                            Set (optional)
                          </label>
                          <input
                            id={`${id}-set`}
                            value={draft.fields.setName}
                            maxLength={SET_NAME_LIMIT}
                            onChange={(e) => update(draft.id, { setName: e.currentTarget.value })}
                            className={field}
                          />
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
                        <div>
                          <label htmlFor={`${id}-url`} className={LABEL}>
                            {marketSiteLabel(draft.fields.site)} link (optional)
                          </label>
                          <input
                            id={`${id}-url`}
                            type="url"
                            inputMode="url"
                            value={draft.fields.url}
                            onChange={(e) => update(draft.id, { url: e.currentTarget.value })}
                            className={field}
                          />
                        </div>
                        <div>
                          <label htmlFor={`${id}-sku`} className={LABEL}>
                            SKU (optional)
                          </label>
                          <input
                            id={`${id}-sku`}
                            value={draft.fields.sku}
                            maxLength={40}
                            onChange={(e) => update(draft.id, { sku: e.currentTarget.value })}
                            className={`${field} font-mono`}
                          />
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-3">
                        <div>
                          <label htmlFor={`${id}-qty`} className={LABEL}>
                            Units per win
                          </label>
                          <input
                            id={`${id}-qty`}
                            inputMode="numeric"
                            value={draft.fields.qty}
                            onChange={(e) => update(draft.id, { qty: e.currentTarget.value.replace(/[^\d]/g, "").slice(0, 2) })}
                            className={`${field} tabular-nums`}
                          />
                        </div>
                        <div>
                          <label htmlFor={`${id}-price`} className={LABEL}>
                            Retail per unit ($)
                          </label>
                          <input
                            id={`${id}-price`}
                            inputMode="decimal"
                            value={draft.fields.price}
                            placeholder="49.99"
                            onChange={(e) => update(draft.id, { price: e.currentTarget.value })}
                            className={`${field} tabular-nums`}
                          />
                        </div>
                        <div>
                          <label htmlFor={`${id}-fee`} className={LABEL}>
                            Your fee per win ($)
                          </label>
                          <input
                            id={`${id}-fee`}
                            inputMode="decimal"
                            value={draft.fields.fee}
                            placeholder="25"
                            onChange={(e) => update(draft.id, { fee: e.currentTarget.value })}
                            className={`${field} tabular-nums`}
                          />
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-[15rem_1fr]">
                        <div>
                          <label htmlFor={`${id}-deadline`} className={LABEL}>
                            Claim and pay by
                          </label>
                          <input
                            id={`${id}-deadline`}
                            type="datetime-local"
                            value={draft.fields.deadline}
                            onChange={(e) => update(draft.id, { deadline: e.currentTarget.value })}
                            className={field}
                          />
                        </div>
                        <div>
                          <label htmlFor={`${id}-note`} className={LABEL}>
                            Note for buyers (optional)
                          </label>
                          <input
                            id={`${id}-note`}
                            value={draft.fields.note}
                            maxLength={MAX_NOTE_LENGTH}
                            onChange={(e) => update(draft.id, { note: e.currentTarget.value })}
                            className={field}
                          />
                        </div>
                      </div>

                      {/* Said again by the List button, which is the alert. */}
                      {error?.group === index && <p className="text-sm text-[var(--color-warn)]">{error.text}</p>}
                    </li>
                  );
                })}
              </ol>

              <p className="text-xs text-[var(--color-muted)]">
                Claim-by times are Central, two hours before each win closes where the email says when — time to check out after
                the buyer pays. Up to {MAX_QTY_PER_WIN} units per win.
              </p>
              {error && (
                <p role="alert" className="text-sm text-[var(--color-warn)]">
                  {error.text}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3">
                {disabledReason ? (
                  <p className="text-sm text-[var(--color-warn)]">{disabledReason}</p>
                ) : (
                  <button type="button" disabled={busy} onClick={list} className={BUTTON_PRIMARY}>
                    {busy ? "Listing…" : `List ${total} win${total === 1 ? "" : "s"}`}
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => setStep("pick")} className={BUTTON_QUIET}>
                  Back
                </button>
                {drafts.some((d) => d.fields.price && d.fields.fee) && (
                  <p className="text-xs text-[var(--color-muted)]">
                    {drafts.length} listing{drafts.length === 1 ? "" : "s"} · fees total{" "}
                    {money(
                      drafts.reduce((sum, d) => {
                        const fee = Math.round(Number(d.fields.fee) * 100);
                        return sum + (Number.isFinite(fee) ? fee * d.wins.length : 0);
                      }, 0),
                    )}
                  </p>
                )}
              </div>
            </>
          )}

          {step === "done" && (
            <div className="space-y-4">
              <p role="status" className="text-sm text-[var(--color-fg)]">
                {done}
              </p>
              <button type="button" onClick={close} className={BUTTON_PRIMARY}>
                Done
              </button>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}
