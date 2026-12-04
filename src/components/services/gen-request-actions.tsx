"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  BUTTON_DANGER_SM,
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY_SM,
  BUTTON_QUIET,
  FIELD_SM,
} from "@/components/ui/styles";
import type { GenStatus } from "@/generated/prisma/enums";
import { cancelMyGenRequest } from "@/lib/services/actions";
import {
  cancelGenRequest,
  claimGenRequest,
  completeGenRequest,
  markGenPaid,
  releaseGenRequest,
  type StaffResult,
} from "@/lib/services/staff-actions";

/**
 * The buttons that move a generation request along. Each is a conditional update on the server
 * (staff-actions.ts), so a stale page pressing one gets a sentence back, never a double claim.
 */

type Outcome = { tone: "ok" | "error"; text: string } | null;

function OutcomeLine({ outcome }: { outcome: Outcome }) {
  if (!outcome) return null;
  return (
    <p
      role={outcome.tone === "error" ? "alert" : "status"}
      className={`text-xs ${outcome.tone === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
    >
      {outcome.text}
    </p>
  );
}

/** Run an action, show what it said, and re-render the page with the new state. */
function useStaffAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [outcome, setOutcome] = useState<Outcome>(null);
  const run = (action: () => Promise<StaffResult>, after?: () => void) =>
    start(async () => {
      const result = await action();
      if (result.ok) {
        setOutcome(result.message ? { tone: "ok", text: result.message } : null);
        after?.();
        router.refresh();
      } else {
        setOutcome({ tone: "error", text: result.error });
      }
    });
  return { pending, outcome, run };
}

/**
 * Claim, from the queue's list. Asks once first: claiming DMs the member your payment info,
 * and a mis-tap shouldn't do that.
 */
export function GenClaimButton({
  id,
  number,
  blockedReason,
}: {
  id: string;
  number: number;
  /** Why this person can't claim yet -- no payment info. Shown instead of claiming. */
  blockedReason?: string | null;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const { pending, outcome, run } = useStaffAction();

  if (blockedReason) {
    return (
      <span className="text-xs text-[var(--color-muted)]" title={blockedReason}>
        Add payment info to claim
      </span>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      {!asking ? (
        <button type="button" onClick={() => setAsking(true)} className={BUTTON_PRIMARY_SM}>
          Claim
        </button>
      ) : (
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(
                () => claimGenRequest({ id }),
                () => router.push(`/dashboard/services/${id}`),
              )
            }
            className={BUTTON_PRIMARY_SM}
          >
            {pending ? "Claiming…" : `Claim #${number}`}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => setAsking(false)}
            className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}
          >
            Not yet
          </button>
        </div>
      )}
      {asking && !outcome && (
        <p className="text-xs text-[var(--color-muted)]">The member is DMed your payment info.</p>
      )}
      <OutcomeLine outcome={outcome} />
    </div>
  );
}

/**
 * Everything the team can do from a request's own page, for the state it's in. `isWorker` is
 * whoever claimed it, or a full admin; anyone else on the team only claims or cancels an open one.
 */
export function GenStaffControls({
  id,
  number,
  status,
  isWorker,
  canClaim,
  claimBlockedReason,
}: {
  id: string;
  number: number;
  status: GenStatus;
  isWorker: boolean;
  canClaim: boolean;
  claimBlockedReason: string | null;
}) {
  const { pending, outcome, run } = useStaffAction();
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");

  const cancellable = status === "OPEN" || ((status === "CLAIMED" || status === "PAID") && isWorker);
  const buttons: React.ReactNode[] = [];

  if (status === "OPEN" && canClaim) {
    buttons.push(
      claimBlockedReason ? (
        <span key="claim" className="text-xs text-[var(--color-warn)]">
          {claimBlockedReason}
        </span>
      ) : (
        <button
          key="claim"
          type="button"
          disabled={pending}
          onClick={() => run(() => claimGenRequest({ id }))}
          className={BUTTON_PRIMARY_SM}
        >
          {pending ? "Working…" : `Claim #${number}`}
        </button>
      ),
    );
  }
  if (status === "CLAIMED" && isWorker) {
    buttons.push(
      <button
        key="paid"
        type="button"
        disabled={pending}
        onClick={() => run(() => markGenPaid({ id }))}
        className={BUTTON_PRIMARY_SM}
      >
        Payment received
      </button>,
      <button
        key="release"
        type="button"
        disabled={pending}
        onClick={() => run(() => releaseGenRequest({ id }))}
        className={BUTTON_OUTLINE_SM}
      >
        Put back in the queue
      </button>,
    );
  }
  if (status === "PAID" && isWorker) {
    buttons.push(
      <button
        key="complete"
        type="button"
        disabled={pending}
        onClick={() => run(() => completeGenRequest({ id }))}
        className={BUTTON_PRIMARY_SM}
      >
        Close and notify the member
      </button>,
    );
  }

  if (buttons.length === 0 && !cancellable) return null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {buttons}
        {cancellable && !cancelling && (
          <button
            type="button"
            disabled={pending}
            onClick={() => setCancelling(true)}
            className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}
          >
            Cancel request…
          </button>
        )}
      </div>
      {cancelling && (
        <div className="flex flex-wrap items-center gap-2 motion-safe:animate-reveal">
          <label htmlFor={`cancel-${id}`} className="sr-only">
            Why (the member is told)
          </label>
          <input
            id={`cancel-${id}`}
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why (the member is told)"
            className={`${FIELD_SM} w-full sm:w-72`}
          />
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => cancelGenRequest({ id, reason }), () => setCancelling(false))}
            className={BUTTON_DANGER_SM}
          >
            Cancel #{number}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => setCancelling(false)}
            className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}
          >
            Keep it
          </button>
        </div>
      )}
      <OutcomeLine outcome={outcome} />
    </div>
  );
}

/** The member withdrawing a request nobody has claimed yet. */
export function GenWithdrawButton({ id }: { id: string }) {
  const { pending, outcome, run } = useStaffAction();
  const [asking, setAsking] = useState(false);
  return (
    <div className="space-y-1">
      {!asking ? (
        <button type="button" onClick={() => setAsking(true)} className={BUTTON_OUTLINE_SM}>
          Withdraw request
        </button>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => cancelMyGenRequest({ id }))}
            className={BUTTON_DANGER_SM}
          >
            {pending ? "Withdrawing…" : "Yes, withdraw it"}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => setAsking(false)}
            className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}
          >
            Keep it
          </button>
        </div>
      )}
      <OutcomeLine outcome={outcome} />
    </div>
  );
}
