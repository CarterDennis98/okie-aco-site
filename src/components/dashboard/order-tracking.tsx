"use client";

import { useState, useTransition } from "react";
import { BUTTON_DANGER_SM, BUTTON_OUTLINE_SM, BUTTON_QUIET } from "@/components/ui/styles";
import { checkMyOrders, setOrderTracking, type OrdersResult } from "@/lib/orders/actions";

const TOUCH = "min-h-11 sm:min-h-9";

/** Runs one of the order-tracking actions and keeps what it said. Each refreshes the page itself. */
function useOrdersAction() {
  const [result, setResult] = useState<OrdersResult | null>(null);
  const [busy, start] = useTransition();
  function run(action: () => Promise<OrdersResult>) {
    setResult(null);
    start(async () => setResult(await action()));
  }
  return { result, busy, run };
}

/** What an action said, on a row of its own under the controls. */
function Said({ result }: { result: OrdersResult | null }) {
  if (!result) return null;
  return (
    <p
      role={result.ok ? "status" : "alert"}
      className={`w-full text-sm ${result.ok ? "text-[var(--color-muted)]" : "text-[var(--color-warn)]"}`}
    >
      {result.ok ? result.message : result.error}
    </p>
  );
}

/**
 * Reads the member's order emails now, or turns that on when it's off. Beside the Checkouts
 * heading; `following` is whether any order is still on its way, so there's something to check.
 */
export function CheckForUpdates({ on, following }: { on: boolean; following: boolean }) {
  const { result, busy, run } = useOrdersAction();
  return (
    <>
      {on ? (
        following && (
          <button
            type="button"
            disabled={busy}
            onClick={() => run(checkMyOrders)}
            className={`${BUTTON_OUTLINE_SM} ${TOUCH}`}
          >
            {busy ? "Checking…" : "Check for updates"}
          </button>
        )
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => setOrderTracking({ on: true }))}
          className={`${BUTTON_OUTLINE_SM} ${TOUCH}`}
        >
          Track orders
        </button>
      )}
      {!on && !result && (
        <p className="w-full text-sm text-[var(--color-muted)]">
          Track orders reads your Target and Pokémon Center order emails to show when each one
          arrives.
        </p>
      )}
      <Said result={result} />
    </>
  );
}

/** Turns order tracking off, asking first: it deletes what was found. */
export function StopTracking() {
  const { result, busy, run } = useOrdersAction();
  const [asking, setAsking] = useState(false);

  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className={`${BUTTON_QUIET} ${TOUCH}`}>
        Stop tracking orders
      </button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <p className="text-sm">Stop reading your order emails and delete the delivery dates found?</p>
      <button
        type="button"
        disabled={busy}
        onClick={() => run(() => setOrderTracking({ on: false }))}
        className={`${BUTTON_DANGER_SM} ${TOUCH}`}
      >
        Stop tracking
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => setAsking(false)}
        className={`${BUTTON_QUIET} ${TOUCH}`}
      >
        Cancel
      </button>
      <Said result={result} />
    </div>
  );
}
