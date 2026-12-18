"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { AddressLimitCheck, AddressWarning } from "@/components/marketplace/address-warning";
import { CheckoutPickerFields, useCheckoutPicker } from "@/components/marketplace/checkout-picker";
import { BUTTON_OUTLINE, BUTTON_PRIMARY, BUTTON_PRIMARY_SM, BUTTON_QUIET, FIELD, LABEL, PANEL } from "@/components/ui/styles";
import type { CheckoutChoice } from "@/db/queries/marketplace";
import { discordProfileUrl } from "@/lib/discord/profile";
import { claimListings } from "@/lib/marketplace/actions";
import { crowdedAddresses, type Crowded, type ShipTo } from "@/lib/marketplace/address-limit";
import { marketSiteLabel, productTitle } from "@/lib/marketplace/listing-input";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * Claiming wins: how many, what the seller checks out with -- a profile per win, or an address
 * and a card for all of them, typed in here if need be -- then a short confirm: what's owed and
 * by when, what the retailer charges, what the seller sees. Confirming is the commitment: the
 * fee is owed from that moment, by the listing's deadline, so the last step asks for it in words.
 *
 * Wins past the usual number per address (address-limit.ts) -- earlier claims on the same raffle
 * counted -- are warned about as they're picked, and confirming them takes a second checkbox.
 * The server counts again, and stops a claim the page didn't know was past it.
 */

export type ClaimGroup = {
  batchId: string;
  name: string;
  setName: string | null;
  siteKey: string;
  qty: number;
  priceCents: number;
  feeCents: number;
  deadlineIso: string;
  count: number;
  sellerId: string;
  sellerName: string;
};

export function ClaimDialog({
  group,
  choices,
  sellerPayment,
  earlier = [],
  compact = false,
}: {
  group: ClaimGroup;
  choices: CheckoutChoice[];
  /** "Venmo @x · Zelle y", shown once they've claimed. */
  sellerPayment: string | null;
  /** Where the buyer's earlier wins of this raffle ship, one entry each. */
  earlier?: ShipTo[];
  compact?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Minted when it opens and kept through Back and retries: pressing Confirm twice, or again
  // after the connection dropped, comes back with the one claim instead of a second.
  const [key, setKey] = useState("");
  const [step, setStep] = useState<"pick" | "review" | "done">("pick");
  const [count, setCount] = useState(1);
  // A profile per win: several wins can go to different addresses and cards.
  const picker = useCheckoutPicker(choices, group.siteKey, count);
  const [agreed, setAgreed] = useState(false);
  // Going past the usual wins per address anyway, once warned.
  const [understood, setUnderstood] = useState(false);
  // What the server counted, when it stopped a claim the page didn't know was past it.
  const [counted, setCounted] = useState<Crowded[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [claimed, setClaimed] = useState<{ batchId: string; count: number } | null>(null);
  const [pending, start] = useTransition();

  const total = count * group.feeCents;
  const payBy = raffleTimeLabel(new Date(group.deadlineIso));
  const sellerProfile = discordProfileUrl(group.sellerId);
  const crowded =
    counted ??
    crowdedAddresses(
      picker.ships.filter((ship): ship is ShipTo => ship !== null),
      earlier,
    );

  function open() {
    setKey(crypto.randomUUID());
    setStep("pick");
    setCount(1);
    setAgreed(false);
    setUnderstood(false);
    setCounted(null);
    setError(null);
    setClaimed(null);
    dialog.current?.showModal();
  }

  function confirm() {
    const sources = picker.picks;
    if (!sources) return;
    setError(null);
    start(async () => {
      const result = await claimListings({
        key,
        batchId: group.batchId,
        terms: {
          name: group.name,
          qty: group.qty,
          priceCents: group.priceCents,
          feeCents: group.feeCents,
          deadline: group.deadlineIso,
        },
        count,
        sources,
        confirmFeeCents: total,
        addressLimitOk: crowded.length > 0 && understood,
      }).catch(() => ({ ok: false as const, error: "That didn't go through. Check your connection." }));
      if (!result.ok) {
        // Past the limit in a way the page didn't know (a claim since, a new address): say so
        // here, by the checkbox that answers it.
        if ("crowded" in result && result.crowded) {
          setCounted(result.crowded);
          setUnderstood(false);
          return;
        }
        setError(result.error);
        setStep("pick");
        return;
      }
      setClaimed({ batchId: result.claimBatchId, count: result.count });
      setStep("done");
    });
  }

  return (
    <>
      <button type="button" onClick={open} className={compact ? BUTTON_PRIMARY_SM : BUTTON_PRIMARY}>
        Claim
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`claim-${group.batchId}-title`}
        className={`${PANEL} m-auto max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100vw-2rem))] overflow-hidden p-0 text-left text-[var(--color-fg)] backdrop:bg-black/60 open:flex open:flex-col`}
      >
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id={`claim-${group.batchId}-title`} className="text-base font-semibold text-white">
                {step === "done" ? "Claimed" : `Claim ${group.qty > 1 ? `${group.qty} × ` : ""}${productTitle(group)}`}
              </h2>
              <p className="mt-1 text-xs text-[var(--color-muted)]">
                {marketSiteLabel(group.siteKey)} · from {group.sellerName} · {money(group.feeCents)} fee
                {group.count > 1 ? " each" : ""}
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

          {step === "pick" && (
            <>
              {group.count > 1 && (
                <div>
                  <label htmlFor={`claim-${group.batchId}-count`} className={LABEL}>
                    How many wins? ({group.count} available)
                  </label>
                  <select
                    id={`claim-${group.batchId}-count`}
                    value={count}
                    onChange={(e) => setCount(Number(e.target.value))}
                    className={`${FIELD} block w-28 tabular-nums`}
                  >
                    {Array.from({ length: Math.min(group.count, 50) }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <CheckoutPickerFields picker={picker} idPrefix={`claim-${group.batchId}`} />

              <AddressWarning crowded={crowded} hint="Spread them over other addresses to stay under it." />

              {error && (
                <p role="alert" className="text-sm text-[var(--color-warn)]">
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={!picker.picks}
                  onClick={() => {
                    setAgreed(false);
                    setUnderstood(false);
                    setStep("review");
                  }}
                  className={BUTTON_PRIMARY}
                >
                  Review · {money(total)}
                </button>
                <button type="button" onClick={() => dialog.current?.close()} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
                  Cancel
                </button>
                {picker.typing && (
                  <p className="w-full text-xs text-[var(--color-muted)]">Add the new address and card first.</p>
                )}
              </div>
            </>
          )}

          {step === "review" && (
            <div className="space-y-4">
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-[var(--color-fg)] marker:text-[var(--color-muted)]">
                <li>
                  Pay {group.sellerName} <strong className="text-white">{money(total)}</strong>
                  {count > 1 ? ` for ${count} wins` : ""} by <strong className="text-white">{payBy}</strong> — they
                  order once it&rsquo;s paid.
                </li>
                <li>
                  {new Set(picker.labels).size > 1
                    ? `${marketSiteLabel(group.siteKey)} charges each win's card ${money(group.priceCents * group.qty)}`
                    : `${marketSiteLabel(group.siteKey)} charges your card ${money(group.priceCents * group.qty * count)}`}{" "}
                  plus tax and shipping.
                </li>
                {new Set(picker.labels).size === 1 ? (
                  <li>
                    {group.sellerName} sees the name, address and full card on{" "}
                    <span className="text-white">{picker.labels[0]}</span> until{" "}
                    {count > 1 ? "they’re" : "it’s"} ordered.
                  </li>
                ) : (
                  <li>
                    {group.sellerName} sees the name, address and full card on each until it&rsquo;s ordered:
                    <ul className="mt-1 space-y-0.5">
                      {picker.labels.map((label, win) => (
                        <li key={win}>
                          Win {win + 1} — <span className="text-white">{label}</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                )}
              </ul>
              {crowded.length > 0 && (
                <>
                  <AddressWarning crowded={crowded} />
                  <AddressLimitCheck checked={understood} onChange={setUnderstood} sellerName={group.sellerName} />
                </>
              )}
              <label className="flex cursor-pointer items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => setAgreed(e.target.checked)}
                  className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand)]"
                />
                <span>
                  I&rsquo;ll pay {group.sellerName} {money(total)} by then.
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={!agreed || (crowded.length > 0 && !understood) || pending}
                  onClick={confirm}
                  className={BUTTON_PRIMARY}
                >
                  {pending ? "Claiming…" : `Confirm claim · ${money(total)}`}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    // Back to picking: the page counts again as they change it.
                    setCounted(null);
                    setStep("pick");
                  }}
                  className={BUTTON_OUTLINE}
                >
                  Back
                </button>
              </div>
            </div>
          )}

          {step === "done" && claimed && (
            <div className="space-y-3">
              <p className="text-sm text-[var(--color-fg)]">
                {claimed.count === 1 ? "It's yours." : `All ${claimed.count} are yours.`} The Okie bot DMed you a receipt.
              </p>
              <p className="text-sm text-[var(--color-fg)]">
                Pay {group.sellerName} <strong className="text-white">{money(claimed.count * group.feeCents)}</strong> by{" "}
                {payBy}
                {sellerPayment ? `: ${sellerPayment}` : "."}
              </p>
              <p className="text-xs text-[var(--color-muted)]">
                Then press Mark paid on the claim so they know.
                {sellerProfile && (
                  <>
                    {" "}
                    Questions?{" "}
                    <a
                      href={sellerProfile}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline underline-offset-2 hover:text-white"
                    >
                      Message {group.sellerName} on Discord
                    </a>
                  </>
                )}
              </p>
              <div className="flex flex-wrap gap-3">
                <Link href={`/dashboard/marketplace/claims/${claimed.batchId}`} className={`${BUTTON_PRIMARY} inline-flex`}>
                  Go to the claim
                </Link>
                <button type="button" onClick={() => dialog.current?.close()} className={BUTTON_OUTLINE}>
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}
