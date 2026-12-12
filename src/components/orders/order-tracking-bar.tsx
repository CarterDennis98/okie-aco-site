"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { LeadDot, Status } from "@/components/ui/status";
import { BUTTON_OUTLINE_SM, BUTTON_PRIMARY_SM, BUTTON_QUIET, PANEL } from "@/components/ui/styles";
import { checkMyOrders, setOrderTracking, type OrdersResult } from "@/lib/orders/actions";

type Message = { tone: "ok" | "error"; text: string } | null;

export type OrderTrackingBarProps = {
  on: boolean;
  /** Target and Pokémon Center orders on their way. */
  following: number;
  /** When their mailboxes were last read, worded on the server so it reads the same before and after hydration. */
  checkedLabel: string | null;
  /** Mailboxes whose password was refused on a read. */
  refused: string[];
  /** Mailboxes whose server asked us to slow down, and when they're read again ("in about 5 hours"). */
  waiting: { email: string; untilLabel: string }[];
  /** Per retailer, logins whose email has no app password. */
  uncovered: { label: string; count: number }[];
};

const PROFILES = "/dashboard/profiles";
const LINK =
  "font-medium text-[var(--color-fg)] underline underline-offset-2 transition-colors hover:text-white";

/**
 * Order tracking's bar, above the member's checkouts: whether it's on, what it's following and
 * when it last looked, Check for updates, the switch -- and whatever stops an order being followed,
 * each with where to fix it. lib/orders/tracking.ts does the reading.
 */
export function OrderTrackingBar(props: OrderTrackingBarProps) {
  const { on, following, checkedLabel, refused, waiting, uncovered } = props;
  const router = useRouter();
  const [message, setMessage] = useState<Message>(null);
  const [confirmingOff, setConfirmingOff] = useState(false);
  const [busy, start] = useTransition();

  function run(action: () => Promise<OrdersResult>) {
    setMessage(null);
    start(async () => {
      const result = await action();
      setMessage(
        result.ok ? { tone: "ok", text: result.message } : { tone: "error", text: result.error },
      );
      setConfirmingOff(false);
      router.refresh();
    });
  }

  const summary = !on
    ? "Switched off: your order emails aren’t read. Switch it on to see where your Target and Pokémon Center orders are — here, and in a DM when they ship or are delivered."
    : following > 0
      ? `Following ${following} Target and Pokémon Center order${following === 1 ? "" : "s"} from the retailers’ emails in your mailbox, every three hours${checkedLabel ? ` — last ${checkedLabel}` : ""}. You get a DM when one ships, is delivered or runs late.`
      : "No Target or Pokémon Center orders on their way. New ones are followed from the retailers’ emails in your mailbox, with a DM when they ship, are delivered or run late.";

  const notices = on
    ? [
        ...refused.map((email) => (
          <>
            The app password for <span className="font-medium text-[var(--color-fg)]">{email}</span>{" "}
            was refused, so its orders aren&rsquo;t followed. Save a new one on your{" "}
            <Link href={PROFILES} className={LINK}>
              Profiles page
            </Link>
            .
          </>
        )),
        ...waiting.map(({ email, untilLabel }) => (
          <>
            The mail server for <span className="font-medium text-[var(--color-fg)]">{email}</span>{" "}
            asked us to slow down. It&rsquo;ll be read again {untilLabel}.
          </>
        )),
        ...uncovered.map(({ label, count }) => (
          <>
            {label}:{" "}
            {count === 1
              ? "one of your logins uses an email"
              : `${count} of your logins use emails`}{" "}
            with no app password, so {count === 1 ? "its" : "their"} orders can&rsquo;t be followed.
            Add one on your{" "}
            <Link href={PROFILES} className={LINK}>
              Profiles page
            </Link>
            .
          </>
        )),
      ]
    : [];

  return (
    <div className={`${PANEL} mb-3 space-y-3 px-5 py-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* A real basis, so on a phone the buttons wrap below rather than squeeze this to a sliver. */}
        <div className="min-w-0 flex-[1_1_20rem]">
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-semibold text-white">
            Order tracking
            <Status tone={on ? "good" : "neutral"}>{on ? "On" : "Off"}</Status>
          </p>
          <p className="mt-1 max-w-2xl text-xs text-[var(--color-muted)]">{summary}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {confirmingOff ? (
            <>
              <span className="text-xs text-[var(--color-muted)]">
                Stop reading your order emails, and delete what it found?
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => run(() => setOrderTracking({ on: false }))}
                className={BUTTON_PRIMARY_SM}
              >
                Switch off
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmingOff(false)}
                className={`${BUTTON_QUIET} min-h-11 px-2 sm:min-h-0`}
              >
                Cancel
              </button>
            </>
          ) : on ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => run(checkMyOrders)}
                className={BUTTON_OUTLINE_SM}
              >
                {busy ? "Checking…" : "Check for updates"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setMessage(null);
                  setConfirmingOff(true);
                }}
                className={`${BUTTON_QUIET} min-h-11 px-2 sm:min-h-0`}
              >
                Switch off
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => setOrderTracking({ on: true }))}
              className={BUTTON_OUTLINE_SM}
            >
              Switch on
            </button>
          )}
        </div>
      </div>

      {notices.length > 0 && (
        <ul className="space-y-1.5">
          {notices.map((notice, index) => (
            <li key={index} className="flex items-start gap-2 text-xs text-[var(--color-warn)]">
              <LeadDot tone="warn" />
              <span>{notice}</span>
            </li>
          ))}
        </ul>
      )}

      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={`text-xs ${message.tone === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
