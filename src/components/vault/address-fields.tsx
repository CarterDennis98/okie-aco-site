"use client";

import { Field, SelectField } from "@/components/ui/field";
import type { SavedAddressFields } from "@/lib/vault/address-book";
import { POSTAL_CODE_RE } from "@/lib/vault/profile-input";

/**
 * An address's fields, shipping or billing, on a profile and in the address book alike.
 *
 * The ZIP's rule is DERIVED from the server's rather than retyped, so what the browser takes and
 * what a save refuses can't drift apart. `pattern` is implicitly anchored, which is why the ^ and
 * $ come off. No numeric keypad: iOS's has no hyphen, and ZIP+4 is valid.
 */
const ZIP_PATTERN = POSTAL_CODE_RE.source.replace(/^\^/, "").replace(/\$$/, "");

type From = Partial<SavedAddressFields> | null | undefined;

export function AddressFields({
  kind,
  from,
  state,
}: {
  kind: "ship" | "bill";
  from: From;
  /** Controlled, where something else on the form reads it. */
  state?: { value: string; onChange: (value: string) => void };
}) {
  return (
    <>
      <div className="grid grid-cols-[3fr_1fr] gap-3">
        <Field
          name={`${kind}Line1`}
          label="Address"
          defaultValue={from?.[`${kind}Line1`] ?? ""}
          required
        />
        <Field name={`${kind}Line2`} label="Apt" defaultValue={from?.[`${kind}Line2`] ?? ""} />
      </div>
      <div className="grid grid-cols-[2fr_1fr_1fr] gap-3">
        <Field
          name={`${kind}City`}
          label="City"
          defaultValue={from?.[`${kind}City`] ?? ""}
          required
        />
        <Field
          name={`${kind}State`}
          label="State"
          maxLength={2}
          required
          {...(state
            ? { value: state.value, onChange: (e) => state.onChange(e.currentTarget.value) }
            : { defaultValue: from?.[`${kind}State`] ?? "" })}
        />
        <Field
          name={`${kind}PostalCode`}
          label="ZIP"
          defaultValue={from?.[`${kind}PostalCode`] ?? ""}
          maxLength={10}
          pattern={ZIP_PATTERN}
          format="Five digits, or ZIP+4 like 73069-1234"
          required
        />
      </div>
    </>
  );
}

/** Whether billing is the shipping address or its own, and its own if so. */
export function BillingFields({
  from,
  same,
  onSame,
}: {
  from: From;
  same: boolean;
  onSame: (same: boolean) => void;
}) {
  return (
    <>
      {same && <input type="hidden" name="sameBillingAndShipping" value="on" />}
      <SelectField
        label="Billing address"
        value={same ? "same" : "other"}
        onChange={(e) => onSame(e.currentTarget.value === "same")}
      >
        <option value="same">Same as shipping</option>
        <option value="other">Different address</option>
      </SelectField>
      {!same && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field
              name="billFirstName"
              label="Billing first name"
              defaultValue={from?.billFirstName ?? ""}
            />
            <Field
              name="billLastName"
              label="Billing last name"
              defaultValue={from?.billLastName ?? ""}
            />
          </div>
          <AddressFields kind="bill" from={from} />
        </>
      )}
    </>
  );
}
