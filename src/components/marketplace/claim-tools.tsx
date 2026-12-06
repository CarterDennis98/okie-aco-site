"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  BUTTON_DANGER_SM,
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY_SM,
  BUTTON_QUIET,
  FIELD_SM,
  LABEL,
} from "@/components/ui/styles";
import type { ClaimStatus } from "@/generated/prisma/enums";
import { AddressLimitCheck, AddressWarning } from "@/components/marketplace/address-warning";
import { CheckoutPickerFields, useCheckoutPicker } from "@/components/marketplace/checkout-picker";
import type { CheckoutChoice } from "@/db/queries/marketplace";
import { changeClaimCheckout, markClaimPaid } from "@/lib/marketplace/actions";
import type { Crowded } from "@/lib/marketplace/address-limit";
import {
  cancelClaim,
  markFeesPaid,
  revealClaimCard,
  updateClaimProgress,
  type SellerResult,
} from "@/lib/marketplace/seller-actions";

/**
 * The buttons on a claim's page. Sellers: fee received, where the order is, cancel, and the
 * buyer's full card for checkout. Buyers: mark the fee paid, and switch to another profile, or
 * address and card, before it's ordered.
 */

type Message = { tone: "ok" | "error"; text: string } | null;

function MessageLine({ message }: { message: Message }) {
  if (!message) return null;
  return (
    <p
      role={message.tone === "error" ? "alert" : "status"}
      className={`text-xs ${message.tone === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
    >
      {message.text}
    </p>
  );
}

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<Message>(null);
  const run = (action: () => Promise<SellerResult>, after?: () => void) =>
    start(async () => {
      const result = await action().catch(() => ({ ok: false as const, error: "That didn't save. Check your connection." }));
      setMessage(result.ok ? (result.message ? { tone: "ok", text: result.message } : null) : { tone: "error", text: result.error });
      if (result.ok) {
        after?.();
        router.refresh();
      }
    });
  return { pending, message, run };
}

export function MarkFeesPaidButton({ claimIds, total }: { claimIds: string[]; total: string }) {
  const { pending, message, run } = useRun();
  return (
    <div className="space-y-1">
      <button type="button" disabled={pending} onClick={() => run(() => markFeesPaid({ claimIds }))} className={BUTTON_PRIMARY_SM}>
        {pending ? "Saving…" : `I've received ${total}`}
      </button>
      <MessageLine message={message} />
    </div>
  );
}

/**
 * The buyer's "Mark paid", asked twice since it DMs the seller and can't be taken back. Once
 * pressed it stays in place as the line saying so, keeping the note on whether the DM went.
 */
export function MarkClaimPaid({
  claimBatchId,
  total,
  sellerName,
  sentWhen,
}: {
  claimBatchId: string;
  total: string;
  sellerName: string;
  /** "just now", "2 hours ago" -- when it was marked; null until it is. */
  sentWhen: string | null;
}) {
  const { pending, message, run } = useRun();
  const [sure, setSure] = useState(false);
  return (
    <div className="space-y-1">
      {sentWhen ? (
        <p className="text-xs text-[var(--color-muted)]">
          You marked it paid {sentWhen}. {sellerName} orders once it arrives.
        </p>
      ) : sure ? (
        <div className="flex flex-wrap items-center gap-2 motion-safe:animate-reveal">
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => markClaimPaid({ claimBatchId }))}
            className={BUTTON_PRIMARY_SM}
          >
            {pending ? "Saving…" : `Yes, I sent ${total}`}
          </button>
          <button type="button" onClick={() => setSure(false)} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
            Back
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setSure(true)} className={BUTTON_PRIMARY_SM}>
          Mark paid
        </button>
      )}
      <MessageLine message={message} />
    </div>
  );
}

/** Where one claim's order is, set by hand: ordered, shipped, delivered -- or cancelled. */
export function ClaimProgress({
  claimId,
  status,
  orderNumber,
  carrier,
  trackingNumber,
  feePaid,
  canRelist,
}: {
  claimId: string;
  status: ClaimStatus;
  orderNumber: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  feePaid: boolean;
  canRelist: boolean;
}) {
  const { pending, message, run } = useRun();
  const [editing, setEditing] = useState<"ORDERED" | "SHIPPED" | "DELIVERED" | "cancel" | null>(null);
  const [order, setOrder] = useState(orderNumber ?? "");
  const [ship, setShip] = useState({ carrier: carrier ?? "", tracking: trackingNumber ?? "" });
  const [reason, setReason] = useState("");
  const [relist, setRelist] = useState(true);

  if (status === "CANCELLED" || status === "DELIVERED") return <MessageLine message={message} />;

  const save = (next: "ORDERED" | "SHIPPED" | "DELIVERED") =>
    run(
      () =>
        updateClaimProgress({
          claimId,
          status: next,
          orderNumber: order,
          carrier: ship.carrier,
          trackingNumber: ship.tracking,
        }),
      () => setEditing(null),
    );

  return (
    <div className="space-y-2">
      {!editing && (
        <div className="flex flex-wrap items-center gap-2">
          {status === "CLAIMED" && (
            <button type="button" onClick={() => setEditing("ORDERED")} className={BUTTON_OUTLINE_SM}>
              Ordered…
            </button>
          )}
          {(status === "CLAIMED" || status === "ORDERED") && (
            <button type="button" onClick={() => setEditing("SHIPPED")} className={BUTTON_OUTLINE_SM}>
              Shipped…
            </button>
          )}
          <button type="button" onClick={() => setEditing("DELIVERED")} className={BUTTON_OUTLINE_SM}>
            Delivered…
          </button>
          <button type="button" onClick={() => setEditing("cancel")} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
            Cancel claim…
          </button>
        </div>
      )}

      {editing === "ORDERED" && (
        <div className="flex flex-wrap items-end gap-2 motion-safe:animate-reveal">
          <div>
            <label htmlFor={`order-${claimId}`} className={LABEL}>
              Order number
            </label>
            <input id={`order-${claimId}`} value={order} onChange={(e) => setOrder(e.target.value)} className={FIELD_SM} />
          </div>
          <button type="button" disabled={pending} onClick={() => save("ORDERED")} className={BUTTON_PRIMARY_SM}>
            Save as ordered
          </button>
          <button type="button" onClick={() => setEditing(null)} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
            Back
          </button>
          {!feePaid && (
            <p className="w-full text-xs text-[var(--color-warn)]">The fee isn&rsquo;t marked paid yet.</p>
          )}
          <p className="w-full text-xs text-[var(--color-muted)]">
            The buyer&rsquo;s card is erased from the claim once it&rsquo;s saved as ordered.
          </p>
        </div>
      )}

      {editing === "SHIPPED" && (
        <div className="flex flex-wrap items-end gap-2 motion-safe:animate-reveal">
          <div>
            <label htmlFor={`carrier-${claimId}`} className={LABEL}>
              Carrier
            </label>
            <input
              id={`carrier-${claimId}`}
              value={ship.carrier}
              onChange={(e) => setShip((s) => ({ ...s, carrier: e.target.value }))}
              placeholder="UPS"
              className={`${FIELD_SM} w-28`}
            />
          </div>
          <div>
            <label htmlFor={`tracking-${claimId}`} className={LABEL}>
              Tracking number
            </label>
            <input
              id={`tracking-${claimId}`}
              value={ship.tracking}
              onChange={(e) => setShip((s) => ({ ...s, tracking: e.target.value }))}
              className={FIELD_SM}
            />
          </div>
          <button type="button" disabled={pending} onClick={() => save("SHIPPED")} className={BUTTON_PRIMARY_SM}>
            Save as shipped
          </button>
          <button type="button" onClick={() => setEditing(null)} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
            Back
          </button>
        </div>
      )}

      {editing === "DELIVERED" && (
        <div className="flex flex-wrap items-center gap-2 motion-safe:animate-reveal">
          <button type="button" disabled={pending} onClick={() => save("DELIVERED")} className={BUTTON_PRIMARY_SM}>
            Save as delivered
          </button>
          <button type="button" onClick={() => setEditing(null)} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
            Back
          </button>
          <p className="w-full text-xs text-[var(--color-muted)]">That closes it: a delivered claim can&rsquo;t be changed.</p>
        </div>
      )}

      {editing === "cancel" && (
        <div className="space-y-2 motion-safe:animate-reveal">
          <input
            aria-label="Why (the buyer is told)"
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why (the buyer is told)"
            className={`${FIELD_SM} w-full sm:w-80`}
          />
          {canRelist && status === "CLAIMED" && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--color-fg)]">
              <input
                type="checkbox"
                checked={relist}
                onChange={(e) => setRelist(e.target.checked)}
                className="size-4 accent-[var(--color-brand)]"
              />
              Put the win back on the market
            </label>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => cancelClaim({ claimId, reason, relist: canRelist && relist }), () => setEditing(null))}
              className={BUTTON_DANGER_SM}
            >
              Cancel this claim
            </button>
            <button type="button" onClick={() => setEditing(null)} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
              Keep it
            </button>
          </div>
        </div>
      )}
      <MessageLine message={message} />
    </div>
  );
}

/** The buyer's full card, for typing in at checkout. Logged; gone once ordered. */
export function RevealCard({ claimId }: { claimId: string }) {
  const [card, setCard] = useState<{ number: string; cvv: string } | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState<string | null>(null);

  function reveal() {
    start(async () => {
      const result = await revealClaimCard({ claimId });
      if (result.ok) setCard({ number: result.number, cvv: result.cvv });
      else setMessage({ tone: "error", text: result.error });
    });
  }

  function copy(label: string, value: string) {
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(label);
      setTimeout(() => setCopied(null), 1500);
    });
  }

  if (!card) {
    return (
      <div className="space-y-1">
        <button type="button" disabled={pending} onClick={reveal} className={BUTTON_OUTLINE_SM}>
          {pending ? "Loading…" : "Show card number"}
        </button>
        <p className="text-xs text-[var(--color-muted)]">Showing it is logged.</p>
        <MessageLine message={message} />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-sm text-white">
      <span>{card.number.replace(/(\d{4})(?=\d)/g, "$1 ")}</span>
      <button type="button" onClick={() => copy("number", card.number)} className={`${BUTTON_QUIET} font-sans`}>
        {copied === "number" ? "Copied" : "Copy"}
      </button>
      <span>CVV {card.cvv}</span>
      <button type="button" onClick={() => copy("cvv", card.cvv)} className={`${BUTTON_QUIET} font-sans`}>
        {copied === "cvv" ? "Copied" : "Copy"}
      </button>
      <button type="button" onClick={() => setCard(null)} className={`${BUTTON_QUIET} font-sans`}>
        Hide
      </button>
    </div>
  );
}

/**
 * The buyer switching what the seller checks out with -- another profile, or an address and card
 * -- before anything is ordered: one win, or every win still waiting. Picking the one it already
 * uses copies it afresh.
 */
export function ChangeCheckout({
  claimBatchId,
  wins,
  choices,
  siteKey,
  sellerName,
}: {
  claimBatchId: string;
  /** The wins not yet ordered, numbered as the page numbers them. Empty for a batch of one. */
  wins: { claimId: string; win: number; sourceLabel: string }[];
  choices: CheckoutChoice[];
  siteKey: string;
  sellerName: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // "" for every win still waiting.
  const [claimId, setClaimId] = useState("");
  const picker = useCheckoutPicker(choices, siteKey);
  const [message, setMessage] = useState<Message>(null);
  const [pending, start] = useTransition();
  // The server's per-address warning, for the choice it was about; a different choice is
  // counted afresh when it's saved.
  const choice = JSON.stringify([picker.picks?.[0] ?? null, claimId]);
  const [warned, setWarned] = useState<{ choice: string; crowded: Crowded[] } | null>(null);
  const [understood, setUnderstood] = useState(false);
  const crowded = warned?.choice === choice ? warned.crowded : [];

  function save() {
    const source = picker.picks?.[0];
    if (!source) return;
    // The only win left to change is named, so the seller hears which.
    const target = wins.length === 1 ? wins[0].claimId : claimId;
    start(async () => {
      const result = await changeClaimCheckout({
        claimBatchId,
        source,
        ...(target ? { claimId: target } : {}),
        ...(crowded.length > 0 && understood ? { addressLimitOk: true } : {}),
      }).catch(() => ({
        ok: false as const,
        error: "That didn't save. Check your connection.",
      }));
      if (!result.ok && "crowded" in result && result.crowded) {
        setWarned({ choice, crowded: result.crowded });
        setUnderstood(false);
        setMessage(null);
        return;
      }
      setMessage(result.ok ? { tone: "ok", text: result.message } : { tone: "error", text: result.error });
      if (result.ok) {
        setWarned(null);
        setOpen(false);
        router.refresh();
      }
    });
  }

  if (!open) {
    return (
      <div className="space-y-1">
        <button type="button" onClick={() => setOpen(true)} className={BUTTON_OUTLINE_SM}>
          Change profile or card
        </button>
        <MessageLine message={message} />
      </div>
    );
  }

  return (
    <div className="space-y-3 motion-safe:animate-reveal">
      {wins.length > 1 && (
        <div>
          <label htmlFor={`change-${claimBatchId}-win`} className={LABEL}>
            Change
          </label>
          <select
            id={`change-${claimBatchId}-win`}
            value={claimId}
            onChange={(e) => setClaimId(e.target.value)}
            className={`${FIELD_SM} w-full`}
          >
            <option value="">All {wins.length} wins</option>
            {wins.map((win) => (
              <option key={win.claimId} value={win.claimId}>
                Win {win.win} — {win.sourceLabel}
              </option>
            ))}
          </select>
        </div>
      )}
      {wins.length === 1 && (
        <p className="text-xs text-[var(--color-muted)]">For Win {wins[0].win}, the only one not ordered yet.</p>
      )}
      <CheckoutPickerFields picker={picker} idPrefix={`change-${claimBatchId}`} small />
      {crowded.length > 0 && (
        <>
          <AddressWarning crowded={crowded} />
          <AddressLimitCheck checked={understood} onChange={setUnderstood} sellerName={sellerName} />
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!picker.picks || (crowded.length > 0 && !understood) || pending}
          onClick={save}
          className={BUTTON_PRIMARY_SM}
        >
          {pending ? "Saving…" : "Use this instead"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
          Cancel
        </button>
      </div>
      <MessageLine message={message} />
    </div>
  );
}
