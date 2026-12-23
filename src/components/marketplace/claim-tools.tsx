"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AddressLimit, useAddressLimit } from "@/components/marketplace/address-warning";
import {
  AddToBook,
  addingTitle,
  CheckoutFields,
  useCheckoutPicker,
} from "@/components/marketplace/checkout-picker";
import { Field, SelectField } from "@/components/ui/field";
import { PanelForm, SidePanel } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE_SM, BUTTON_PRIMARY, BUTTON_QUIET } from "@/components/ui/styles";
import type { CheckoutChoice } from "@/db/queries/marketplace";
import type { ClaimStatus } from "@/generated/prisma/enums";
import { changeClaimCheckout, markClaimPaid } from "@/lib/marketplace/actions";
import { ORDER_WORDS } from "@/lib/marketplace/claim-lines";
import { refreshClaimTracking } from "@/lib/marketplace/mailbox-actions";
import {
  cancelClaim,
  markFeesPaid,
  revealClaimCard,
  updateClaimProgress,
} from "@/lib/marketplace/seller-actions";

/**
 * The buttons on a claim's page. Sellers: fee received, where the order is, cancel, and the
 * buyer's full card for checkout. Buyers: fee sent, and another profile, or address and card,
 * before it's ordered.
 */

type Result = { ok: true; message?: string } | { ok: false; error: string };
type Message = { ok: boolean; text: string } | null;

const OFFLINE = { ok: false as const, error: "That didn't go through. Check your connection." };
const tool = `${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`;
const primary = `${BUTTON_PRIMARY} min-h-11 sm:min-h-10`;
const quiet = `${BUTTON_QUIET} min-h-11 px-1 sm:min-h-10`;

function MessageLine({ message }: { message: Message }) {
  if (!message) return null;
  return (
    <p
      role={message.ok ? "status" : "alert"}
      className={`text-sm ${message.ok ? "" : "text-[var(--color-warn)]"}`}
    >
      {message.text}
    </p>
  );
}

/** A button's save, what it said, and the page read again after it. */
function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<Message>(null);
  const run = (action: () => Promise<Result>) => {
    setMessage(null);
    start(async () => {
      const result = await action().catch(() => OFFLINE);
      setMessage(
        result.ok
          ? result.message
            ? { ok: true, text: result.message }
            : null
          : { ok: false, text: result.error },
      );
      if (result.ok) router.refresh();
    });
  };
  return { pending, message, setMessage, run };
}

export function MarkFeesPaidButton({ claimIds, total }: { claimIds: string[]; total: string }) {
  const { pending, message, run } = useRun();
  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => run(() => markFeesPaid({ claimIds }))}
        className={primary}
      >
        {pending ? "Saving…" : `I’ve received ${total}`}
      </button>
      <MessageLine message={message} />
    </div>
  );
}

/** The buyer's word that they paid. Asked twice: it messages the seller and can't be taken back. */
export function MarkClaimPaid({
  claimBatchId,
  total,
  sellerName,
}: {
  claimBatchId: string;
  total: string;
  sellerName: string;
}) {
  const { pending, message, run } = useRun();
  const [asking, setAsking] = useState(false);
  return (
    <div className="space-y-2">
      {asking ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="basis-full text-sm text-white">
            Tell {sellerName} you sent {total}?
          </p>
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => markClaimPaid({ claimBatchId }))}
            className={primary}
          >
            {pending ? "Saving…" : "Yes, I sent it"}
          </button>
          <button type="button" onClick={() => setAsking(false)} className={quiet}>
            Not yet
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setAsking(true)} className={primary}>
          I’ve paid {total}
        </button>
      )}
      <MessageLine message={message} />
    </div>
  );
}

type Step = "ORDERED" | "SHIPPED" | "DELIVERED";
const STEPS: Step[] = ["ORDERED", "SHIPPED", "DELIVERED"];

/** Where one win's order is, set by hand in a side panel, which can cancel the claim too. */
export function UpdateOrder({
  title,
  claim,
  buyerName,
}: {
  /** The panel's: "Win 2", or what the only win is. */
  title: string;
  claim: {
    id: string;
    status: ClaimStatus;
    orderNumber: string | null;
    carrier: string | null;
    trackingNumber: string | null;
    feePaidAt: Date | null;
  };
  buyerName: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"update" | "cancel" | null>(null);
  const [message, setMessage] = useState<Message>(null);
  // A step it's already at can be saved again, to correct a number.
  const at = STEPS.indexOf(claim.status as Step);
  const [status, setStatus] = useState<Step>(STEPS[Math.min(at + 1, STEPS.length - 1)]);

  if (claim.status === "CANCELLED" || claim.status === "DELIVERED") {
    return <MessageLine message={message} />;
  }

  const close = () => setOpen(null);
  const done = (result: { ok: true; message?: string }) => {
    setMessage(result.message ? { ok: true, text: result.message } : null);
    close();
    router.refresh();
  };
  const text = (form: FormData, name: string) => String(form.get(name) ?? "");

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setStatus(STEPS[Math.min(at + 1, STEPS.length - 1)]);
          setOpen("update");
        }}
        className={tool}
      >
        Update order
      </button>
      {message && (
        <div className="basis-full">
          <MessageLine message={message} />
        </div>
      )}

      {open && (
        <SidePanel title={open === "cancel" ? `Cancel ${title}` : title} onClose={close}>
          {open === "update" ? (
            <PanelForm
              key="update"
              action={(form): Promise<Result> =>
                updateClaimProgress({
                  claimId: claim.id,
                  status,
                  orderNumber: text(form, "orderNumber"),
                  carrier: text(form, "carrier"),
                  trackingNumber: text(form, "trackingNumber"),
                }).catch(() => OFFLINE)
              }
              onDone={done}
              submit="Save changes"
              onCancel={close}
            >
              <div className="flex flex-col gap-3">
                <SelectField
                  label="Order"
                  value={status}
                  onChange={(event) => setStatus(event.currentTarget.value as Step)}
                >
                  {STEPS.filter((_, step) => step >= at).map((step) => (
                    <option key={step} value={step}>
                      {ORDER_WORDS[step]}
                    </option>
                  ))}
                </SelectField>
                <Field
                  name="orderNumber"
                  label="Order number (optional)"
                  defaultValue={claim.orderNumber ?? ""}
                  maxLength={60}
                />
                {status !== "ORDERED" && (
                  <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-3">
                    <Field
                      name="carrier"
                      label="Carrier"
                      defaultValue={claim.carrier ?? ""}
                      maxLength={40}
                    />
                    <Field
                      name="trackingNumber"
                      label="Tracking number"
                      defaultValue={claim.trackingNumber ?? ""}
                      maxLength={60}
                    />
                  </div>
                )}
              </div>
              <div className="mt-5 space-y-2 text-sm">
                {!claim.feePaidAt && (
                  <p className="text-[var(--color-warn)]">
                    You haven’t confirmed {buyerName}’s fee yet.
                  </p>
                )}
                {claim.status === "CLAIMED" && (
                  <p>Saving this erases {buyerName}’s card number from the claim.</p>
                )}
                {status === "DELIVERED" && <p>A delivered order can’t be changed afterwards.</p>}
              </div>
              <button type="button" onClick={() => setOpen("cancel")} className={`${tool} mt-6`}>
                Cancel claim
              </button>
            </PanelForm>
          ) : (
            <PanelForm
              key="cancel"
              action={(form): Promise<Result> =>
                cancelClaim({
                  claimId: claim.id,
                  reason: text(form, "reason"),
                  relist: form.get("relist") === "on",
                }).catch(() => OFFLINE)
              }
              onDone={done}
              submit="Cancel claim"
              submitting="Cancelling…"
              onCancel={() => setOpen("update")}
              cancelLabel="Back"
            >
              <Field
                name="reason"
                label={`Reason, sent to ${buyerName} (optional)`}
                maxLength={300}
              />
              {claim.status === "CLAIMED" && (
                <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    name="relist"
                    defaultChecked
                    className="size-4 accent-[var(--color-brand)]"
                  />
                  Put the win back up for sale
                </label>
              )}
            </PanelForm>
          )}
        </SidePanel>
      )}
    </>
  );
}

/** The buyer's full card, for typing in at checkout. Logged; gone once ordered. */
export function RevealCard({ claimId }: { claimId: string }) {
  const [card, setCard] = useState<{ number: string; cvv: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState<string | null>(null);

  function reveal() {
    start(async () => {
      const result = await revealClaimCard({ claimId }).catch(() => OFFLINE);
      if (result.ok) setCard({ number: result.number, cvv: result.cvv });
      setError(result.ok ? null : result.error);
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
      <div className="space-y-2">
        <button
          type="button"
          disabled={pending}
          onClick={reveal}
          title="Each time a card is shown is logged"
          className={tool}
        >
          {pending ? "Loading…" : "Show card number"}
        </button>
        <MessageLine message={error ? { ok: false, text: error } : null} />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 text-sm text-white">
      <span className="font-mono">{card.number.replace(/(\d{4})(?=\d)/g, "$1 ")}</span>
      <button type="button" onClick={() => copy("number", card.number)} className={quiet}>
        {copied === "number" ? "Copied" : "Copy number"}
      </button>
      <span className="font-mono">{card.cvv}</span>
      <button type="button" onClick={() => copy("cvv", card.cvv)} className={quiet}>
        {copied === "cvv" ? "Copied" : "Copy security code"}
      </button>
      <button type="button" onClick={() => setCard(null)} className={quiet}>
        Hide
      </button>
    </div>
  );
}

/**
 * The buyer switching what the seller checks out with before it's ordered: one win, or every win
 * still waiting. Picking the one it already uses copies it afresh.
 */
export function ChangeCheckout({
  claimBatchId,
  wins,
  choices,
  siteKey,
  sellerName,
}: {
  claimBatchId: string;
  /** The wins not yet ordered, numbered as the page numbers them. Empty for a claim of one. */
  wins: { claimId: string; win: number }[];
  choices: CheckoutChoice[];
  siteKey: string;
  sellerName: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // "" for every win still waiting. The only one left is named, so the seller hears which.
  const [claimId, setClaimId] = useState(wins.length === 1 ? wins[0].claimId : "");
  const picker = useCheckoutPicker(choices, siteKey);
  const limit = useAddressLimit(JSON.stringify([picker.picks, claimId]));
  const [message, setMessage] = useState<Message>(null);

  async function save() {
    const source = picker.picks?.[0];
    if (!source) return { ok: false as const, error: "Add an address and a card first." };
    const result = await changeClaimCheckout({
      claimBatchId,
      source,
      ...(claimId ? { claimId } : {}),
      ...(limit.understood ? { addressLimitOk: true } : {}),
    }).catch(() => ({ ...OFFLINE, crowded: undefined }));
    if (!result.ok && result.crowded) {
      limit.stopped(result.crowded);
      return { ok: false as const, error: "Confirm the address warning first." };
    }
    return result;
  }

  const change = "Change profile or card";
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={tool}>
        {change}
      </button>
      {message && (
        <div className="basis-full">
          <MessageLine message={message} />
        </div>
      )}
      {open && (
        <SidePanel title={addingTitle(picker) ?? change} onClose={() => setOpen(false)}>
          {picker.adding ? (
            <AddToBook picker={picker} />
          ) : (
            <PanelForm
              action={save}
              onDone={(result) => {
                setMessage({ ok: true, text: result.message });
                setOpen(false);
                router.refresh();
              }}
              submit="Save changes"
              onCancel={() => setOpen(false)}
            >
              <div className="flex flex-col gap-3">
                {wins.length > 0 && (
                  <SelectField
                    label="Wins"
                    value={claimId}
                    onChange={(event) => setClaimId(event.currentTarget.value)}
                  >
                    {wins.length > 1 && <option value="">All {wins.length} wins</option>}
                    {wins.map((win) => (
                      <option key={win.claimId} value={win.claimId}>
                        Win {win.win}
                      </option>
                    ))}
                  </SelectField>
                )}
                <CheckoutFields picker={picker} />
              </div>
              <AddressLimit limit={limit} sellerName={sellerName} />
            </PanelForm>
          )}
        </SidePanel>
      )}
    </>
  );
}

/** Reads the seller's order emails now, for this claim. */
export function RefreshTracking({
  claimBatchId,
  lastRead,
}: {
  claimBatchId: string;
  /** "Last read 2 hours ago", worded on the server. */
  lastRead: string | null;
}) {
  const { pending, message, run } = useRun();
  return (
    <>
      <button
        type="button"
        disabled={pending}
        title={lastRead ?? undefined}
        onClick={() => run(() => refreshClaimTracking({ claimBatchId }))}
        className={tool}
      >
        {pending ? "Reading…" : "Check for updates"}
      </button>
      {message && (
        <div className="basis-full">
          <MessageLine message={message} />
        </div>
      )}
    </>
  );
}
