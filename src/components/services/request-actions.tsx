"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ClaimRequest } from "@/components/services/claim-request";
import { useUnsavedWork } from "@/components/services/unsaved-work";
import { PaymentInfoPanel } from "@/components/staff/payment-info";
import { PanelFacts } from "@/components/ui/facts";
import { Field } from "@/components/ui/field";
import { PanelForm, SidePanel } from "@/components/ui/side-panel";
import {
  BUTTON_DANGER,
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
} from "@/components/ui/styles";
import { MessageLine, OFFLINE, useRun } from "@/components/ui/use-run";
import type { GenStatus } from "@/generated/prisma/enums";
import { money } from "@/lib/money";
import { cancelMyGenRequest } from "@/lib/services/actions";
import {
  cancelGenRequest,
  completeGenRequest,
  markGenPaid,
  releaseGenRequest,
} from "@/lib/services/staff-actions";
import { hasConfirmedPaymentInfo, type StaffPaymentInfo } from "@/lib/staff/payment";

/**
 * The buttons that move a request along. Each is a conditional update on the server
 * (staff-actions.ts), so a stale page pressing one gets a sentence back, never a double claim.
 */

const tool = `${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`;

type Panel = "claim" | "payment" | "done" | "cancel";

/**
 * What the team can do from a request's page, for the state it's in. `isWorker` is whoever
 * claimed it, or a full admin; anyone else on the team only claims or cancels an unclaimed one.
 */
export function StaffActions({
  request,
  isWorker,
  canClaim,
  payment,
  made,
}: {
  request: {
    id: string;
    title: string;
    memberName: string;
    totalCents: number;
    status: GenStatus;
  };
  isWorker: boolean;
  canClaim: boolean;
  /** The viewer's own, for claiming. */
  payment: StaffPaymentInfo | null;
  /** What's saved so far, and how much of it was asked for. */
  made: Record<string, { saved: number; of: number }>;
}) {
  const router = useRouter();
  const { pending, message, run } = useRun();
  const [unsaved] = useUnsavedWork();
  const [asked, setAsked] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);
  const moved = () => {
    close();
    router.refresh();
  };
  const { id, status, memberName } = request;
  const open = status === "OPEN";
  const unpaid = status === "CLAIMED" && isWorker;
  const working = status === "PAID" && isWorker;
  if (!open && !unpaid && !working) return null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setPanel("cancel")} className={tool}>
          Cancel request
        </button>
        {unpaid && (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => releaseGenRequest({ id }))}
            data-tip={`${memberName} is told not to pay you, and anyone can claim it`}
            className={tool}
          >
            Unclaim
          </button>
        )}
        {working && (
          <button
            type="button"
            onClick={() => {
              setAsked(true);
              if (!unsaved) setPanel("done");
            }}
            className={tool}
          >
            Mark as done
          </button>
        )}
        {unpaid && (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => markGenPaid({ id }))}
            className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-9`}
          >
            I’ve received {money(request.totalCents)}
          </button>
        )}
        {open && canClaim && (
          <button
            type="button"
            onClick={() => setPanel(hasConfirmedPaymentInfo(payment) ? "claim" : "payment")}
            className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-9`}
          >
            Claim request
          </button>
        )}
      </div>
      <MessageLine
        message={
          working && asked && unsaved ? { ok: false, text: "Save your changes first." } : message
        }
      />

      {panel === "claim" && <ClaimRequest request={request} payment={payment} onClose={close} />}
      {panel === "payment" && <PaymentInfoPanel info={payment} onClose={close} />}
      {panel === "done" && (
        <SidePanel title="Mark as done" onClose={close}>
          <PanelForm
            action={() => completeGenRequest({ id }).catch(() => OFFLINE)}
            onDone={moved}
            submit="Mark as done"
            onCancel={close}
          >
            <PanelFacts
              facts={Object.fromEntries(
                Object.entries(made).map(([label, { saved, of }]) => [
                  label,
                  <span key={label} className={saved < of ? "text-[var(--color-warn)]" : undefined}>
                    {saved} of {of}
                  </span>,
                ]),
              )}
            />
            <p className="mt-6 text-sm">
              {memberName} gets a DM and can open what’s saved. You can’t add to it or change it
              afterwards.
            </p>
          </PanelForm>
        </SidePanel>
      )}
      {panel === "cancel" && (
        <SidePanel title="Cancel request" onClose={close}>
          <PanelForm
            action={(form) =>
              cancelGenRequest({ id, reason: String(form.get("reason") ?? "") }).catch(
                () => OFFLINE,
              )
            }
            onDone={moved}
            submit="Cancel request"
            submitting="Cancelling…"
            onCancel={close}
            cancelLabel="Keep it"
          >
            <Field
              name="reason"
              label={`Reason, sent to ${memberName} (optional)`}
              maxLength={300}
            />
          </PanelForm>
        </SidePanel>
      )}
    </div>
  );
}

/** The member cancelling their own request, which they can until someone claims it. */
export function CancelMyRequest({ id }: { id: string }) {
  const { pending, message, run } = useRun();
  const [asking, setAsking] = useState(false);
  return (
    <div className="space-y-2">
      {asking ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => cancelMyGenRequest({ id }))}
            className={`${BUTTON_DANGER} min-h-11 sm:min-h-9`}
          >
            {pending ? "Cancelling…" : "Yes, cancel it"}
          </button>
          <button
            type="button"
            onClick={() => setAsking(false)}
            className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-9`}
          >
            Keep it
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setAsking(true)} className={tool}>
          Cancel request
        </button>
      )}
      <MessageLine message={message} />
    </div>
  );
}
