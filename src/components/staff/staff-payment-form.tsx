"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { BUTTON_OUTLINE_SM, BUTTON_PRIMARY, BUTTON_QUIET, FIELD, FIELD_SM, LABEL, PANEL } from "@/components/ui/styles";
import { saveStaffPayment } from "@/lib/staff/actions";
import {
  MAX_HANDLES,
  MAX_HANDLE_LENGTH,
  MAX_NOTE_LENGTH,
  STAFF_METHODS,
  paymentLine,
  type StaffHandle,
  type StaffMethod,
  type StaffPaymentInfo,
} from "@/lib/staff/payment";

/**
 * A team member's own payment info: the handles a member is DMed when this person claims their
 * request, or when they claim this person's Marketplace win. Shared by the Services and
 * Marketplace pages; one row per person, whichever page saves it.
 */
export function StaffPaymentForm({ initial }: { initial: StaffPaymentInfo | null }) {
  const router = useRouter();
  const [handles, setHandles] = useState<StaffHandle[]>(
    initial?.handles.length ? initial.handles : [{ method: "venmo", value: "" }],
  );
  const [note, setNote] = useState(initial?.note ?? "");
  const [editing, setEditing] = useState(!initial || initial.handles.length === 0 || Boolean(initial.fallback));
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [saving, start] = useTransition();

  const setHandle = (index: number, patch: Partial<StaffHandle>) =>
    setHandles((list) => list.map((h, i) => (i === index ? { ...h, ...patch } : h)));

  function save() {
    setMessage(null);
    start(async () => {
      const result = await saveStaffPayment({
        handles: handles.filter((h) => h.value.trim() !== ""),
        note,
      });
      if (!result.ok) {
        setMessage({ tone: "error", text: result.error });
        return;
      }
      setMessage({ tone: "ok", text: "Saved." });
      setEditing(false);
      router.refresh();
    });
  }

  const saved = initial && initial.handles.length > 0 && !initial.fallback ? initial : null;

  if (!editing && saved) {
    return (
      <div className={`${PANEL} flex flex-wrap items-center justify-between gap-3 px-5 py-4`}>
        <div className="min-w-0">
          <p className="text-xs text-[var(--color-muted)]">How members pay you</p>
          <p className="mt-0.5 text-sm text-[var(--color-fg)]">{paymentLine(saved)}</p>
          {saved.note && <p className="mt-0.5 text-xs text-[var(--color-muted)]">{saved.note}</p>}
        </div>
        <div className="flex items-center gap-3">
          {message?.tone === "ok" && <span className="text-xs text-[var(--color-muted)]">{message.text}</span>}
          <button type="button" onClick={() => setEditing(true)} className={BUTTON_OUTLINE_SM}>
            Edit
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`${PANEL} max-w-4xl px-5 py-5`}>
      <p className="text-sm font-semibold text-white">How members pay you</p>
      <p className="mt-1 text-xs text-[var(--color-muted)]">
        {initial?.fallback
          ? "Filled in from the PAS payee list. Check it and save — this is what the Okie bot DMs a member when you claim their request or they claim your win."
          : "The Okie bot DMs this to a member when you claim their request, or when they claim one of your wins."}
      </p>

      <div className="mt-4 space-y-2">
        {handles.map((handle, index) => (
          <div key={index} className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor={`pay-method-${index}`}>
              Method
            </label>
            <select
              id={`pay-method-${index}`}
              value={handle.method}
              onChange={(e) => setHandle(index, { method: e.target.value as StaffMethod })}
              className={`${FIELD_SM} w-32`}
            >
              {STAFF_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor={`pay-value-${index}`}>
              Handle
            </label>
            <input
              id={`pay-value-${index}`}
              value={handle.value}
              maxLength={MAX_HANDLE_LENGTH}
              onChange={(e) => setHandle(index, { value: e.target.value })}
              placeholder={
                handle.method === "venmo" || handle.method === "cashapp"
                  ? "@handle"
                  : handle.method === "other"
                    ? "e.g. Apple Pay (405) 555-0100"
                    : "email or phone"
              }
              className={`${FIELD_SM} min-w-0 flex-1`}
            />
            {handles.length > 1 && (
              <button
                type="button"
                onClick={() => setHandles((list) => list.filter((_, i) => i !== index))}
                className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}
              >
                Remove
              </button>
            )}
          </div>
        ))}
        {handles.length < MAX_HANDLES && (
          <button
            type="button"
            onClick={() => setHandles((list) => [...list, { method: "zelle", value: "" }])}
            className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}
          >
            + Another way to pay
          </button>
        )}
      </div>

      <div className="mt-4">
        <label htmlFor="pay-note" className={LABEL}>
          Note for members (optional)
        </label>
        <input
          id="pay-note"
          value={note}
          maxLength={MAX_NOTE_LENGTH}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Friends & family only"
          className={`${FIELD} w-full`}
        />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={saving} className={BUTTON_PRIMARY}>
          {saving ? "Saving…" : "Save"}
        </button>
        {saved && (
          <button type="button" onClick={() => setEditing(false)} className={`${BUTTON_QUIET} min-h-11 px-1 sm:min-h-0`}>
            Cancel
          </button>
        )}
        {message && (
          <p
            role={message.tone === "error" ? "alert" : "status"}
            className={`text-sm ${message.tone === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
          >
            {message.text}
          </p>
        )}
      </div>
    </div>
  );
}
