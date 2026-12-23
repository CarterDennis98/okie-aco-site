"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field } from "@/components/ui/field";
import { PanelForm, SidePanel, usePanelChanged } from "@/components/ui/side-panel";
import {
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  FIELD,
  LABEL,
} from "@/components/ui/styles";
import { saveStaffPayment } from "@/lib/staff/actions";
import {
  MAX_HANDLES,
  MAX_HANDLE_LENGTH,
  MAX_NOTE_LENGTH,
  STAFF_METHODS,
  hasConfirmedPaymentInfo,
  type StaffHandle,
  type StaffMethod,
  type StaffPaymentInfo,
} from "@/lib/staff/payment";

/**
 * A team member's own payment info: what a member is sent when this person claims their request,
 * or when they claim one of this person's wins. One for each person, wherever they save it.
 */

/** The button and its panel, for a page that has no panel of its own to put it in. */
export function PaymentInfo({ info }: { info: StaffPaymentInfo | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PaymentInfoButton info={info} onOpen={() => setOpen(true)} />
      {open && <PaymentInfoPanel info={info} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The page's main button until there's some, since nothing can be claimed or listed before it. */
export function PaymentInfoButton({
  info,
  onOpen,
}: {
  info: StaffPaymentInfo | null;
  onOpen: () => void;
}) {
  const saved = hasConfirmedPaymentInfo(info);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={
        saved
          ? `${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`
          : `${BUTTON_PRIMARY} min-h-11 sm:min-h-10`
      }
    >
      {saved ? "Payment info" : "Add payment info"}
    </button>
  );
}

type Row = StaffHandle & { key: number };

export function PaymentInfoPanel({
  info,
  onClose,
}: {
  info: StaffPaymentInfo | null;
  onClose: () => void;
}) {
  const router = useRouter();
  return (
    <SidePanel title="How members pay you" onClose={onClose}>
      <PaymentForm
        info={info}
        onCancel={onClose}
        onDone={() => {
          onClose();
          router.refresh();
        }}
      />
    </SidePanel>
  );
}

function PaymentForm({
  info,
  onDone,
  onCancel,
}: {
  info: StaffPaymentInfo | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const changed = usePanelChanged();
  const [rows, setRows] = useState<Row[]>(() =>
    (info?.handles.length ? info.handles : [{ method: "venmo" as const, value: "" }]).map(
      (handle, key) => ({ ...handle, key }),
    ),
  );
  const edit = (key: number, patch: Partial<StaffHandle>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  return (
    <PanelForm
      action={(form) =>
        saveStaffPayment({
          handles: rows
            .filter((row) => row.value.trim() !== "")
            .map(({ method, value }) => ({ method, value })),
          note: String(form.get("note") ?? ""),
        }).catch(() => ({
          ok: false as const,
          error: "That didn't save. Check your connection.",
        }))
      }
      onDone={onDone}
      submit="Save payment info"
      onCancel={onCancel}
    >
      {info?.fallback && (
        <p className="mb-5 text-sm">
          Filled in from how members pay your PAS fees. Check it, then save.
        </p>
      )}
      {/* A fieldset is as wide as what it holds unless told otherwise. */}
      <fieldset className="min-w-0">
        <legend className={LABEL}>Ways to pay you</legend>
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.key} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <select
                aria-label="Payment app"
                value={row.method}
                onChange={(event) =>
                  edit(row.key, { method: event.currentTarget.value as StaffMethod })
                }
                className={`${FIELD} w-32 shrink-0`}
              >
                {STAFF_METHODS.map((method) => (
                  <option key={method.value} value={method.value}>
                    {method.label}
                  </option>
                ))}
              </select>
              <input
                aria-label="Username, email or phone"
                value={row.value}
                maxLength={MAX_HANDLE_LENGTH}
                onChange={(event) => edit(row.key, { value: event.currentTarget.value })}
                placeholder="Username, email or phone"
                autoComplete="off"
                // Under the app on a phone, beside it on anything wider.
                className={`${FIELD} order-last min-w-0 basis-full sm:order-none sm:flex-1`}
              />
              {rows.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    changed();
                    setRows(rows.filter((one) => one.key !== row.key));
                  }}
                  className={`${BUTTON_QUIET} ml-auto min-h-11 px-1 sm:min-h-0`}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      </fieldset>
      {rows.length < MAX_HANDLES && (
        <button
          type="button"
          onClick={() =>
            setRows([
              ...rows,
              { method: "zelle", value: "", key: Math.max(...rows.map((row) => row.key)) + 1 },
            ])
          }
          className={`${BUTTON_OUTLINE_SM} mt-3 min-h-11 sm:min-h-9`}
        >
          Add another way
        </button>
      )}
      <Field
        name="note"
        label="Note for members (optional)"
        defaultValue={info?.note ?? ""}
        maxLength={MAX_NOTE_LENGTH}
        className="mt-6"
      />
    </PanelForm>
  );
}
