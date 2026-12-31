"use client";

import { Field, SelectField } from "@/components/ui/field";
import type { SavedAddressFields } from "@/lib/vault/address-book";
import { CA_POSTAL_CODE_RE, isProvince, PROVINCE_NAMES } from "@/lib/vault/canada";
import { POSTAL_CODE_RE } from "@/lib/vault/profile-input";

/**
 * An address's fields, shipping or billing, on a profile and in the address book alike.
 *
 * The ZIP's rule is DERIVED from the server's rather than retyped, so what the browser takes and
 * what a save refuses can't drift apart. `pattern` is implicitly anchored, which is why the ^ and
 * $ come off. No numeric keypad: iOS's has no hyphen, and ZIP+4 is valid.
 */
const patternOf = (rule: RegExp) => rule.source.replace(/^\^/, "").replace(/\$$/, "");
const ZIP_PATTERN = patternOf(POSTAL_CODE_RE);
const CA_POSTAL_PATTERN = patternOf(CA_POSTAL_CODE_RE);

type From = Partial<SavedAddressFields> | null | undefined;

export function AddressFields({
  kind,
  from,
  state,
  canadian = false,
}: {
  kind: "ship" | "bill";
  from: From;
  /** Controlled, where something else on the form reads it. */
  state?: { value: string; onChange: (value: string) => void };
  /** A province and a postal code in place of the state and ZIP. Billing only. */
  canadian?: boolean;
}) {
  const province = from?.[`${kind}State`] ?? "";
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
      <div
        className={`grid gap-3 ${
          // On a phone a quarter of the row cuts a postal code short.
          canadian
            ? "grid-cols-[3fr_2fr_2.7fr] sm:grid-cols-[2fr_1fr_1fr]"
            : "grid-cols-[2fr_1fr_1fr]"
        }`}
      >
        <Field
          name={`${kind}City`}
          label="City"
          defaultValue={from?.[`${kind}City`] ?? ""}
          required
        />
        {canadian ? (
          <SelectField
            name={`${kind}State`}
            label="Province"
            defaultValue={isProvince(province) ? province : ""}
            required
          >
            <option value="" disabled />
            {Object.entries(PROVINCE_NAMES).map(([code, name]) => (
              <option key={code} value={code} aria-label={name}>
                {code}
              </option>
            ))}
          </SelectField>
        ) : (
          <Field
            name={`${kind}State`}
            label="State"
            maxLength={2}
            required
            {...(state
              ? { value: state.value, onChange: (e) => state.onChange(e.currentTarget.value) }
              : { defaultValue: from?.[`${kind}State`] ?? "" })}
          />
        )}
        <Field
          name={`${kind}PostalCode`}
          label={canadian ? "Postal code" : "ZIP"}
          defaultValue={from?.[`${kind}PostalCode`] ?? ""}
          maxLength={10}
          pattern={canadian ? CA_POSTAL_PATTERN : ZIP_PATTERN}
          format={
            canadian
              ? "A Canadian postal code, like M5V 2T6"
              : "Five digits, or ZIP+4 like 73069-1234"
          }
          required
        />
      </div>
    </>
  );
}

/** Where the card bills: the shipping address, one of its own, or one of its own in Canada. */
export type Billing = "same" | "other" | "canada";

/** What a saved address says, for the form to start on. `canada` as BillingFields takes it. */
export function billingOf(from: From, canada = false): Billing {
  if (from?.sameBillingAndShipping ?? true) return "same";
  return canada && from?.billCountry === "CA" ? "canada" : "other";
}

/**
 * Whether billing is the shipping address or its own, and its own if so. `canada` offers a
 * Canadian one, where the retailer takes it (siteBillsToCanada).
 */
export function BillingFields({
  from,
  billing,
  onBilling,
  canada = false,
}: {
  from: From;
  billing: Billing;
  onBilling: (billing: Billing) => void;
  canada?: boolean;
}) {
  return (
    <>
      {billing === "same" && <input type="hidden" name="sameBillingAndShipping" value="on" />}
      {billing === "canada" && <input type="hidden" name="billCountry" value="CA" />}
      <SelectField
        label="Billing address"
        value={billing}
        onChange={(e) => onBilling(e.currentTarget.value as Billing)}
      >
        <option value="same">Same as shipping</option>
        <option value="other">{canada ? "Different US address" : "Different address"}</option>
        {canada && <option value="canada">Canadian address</option>}
      </SelectField>
      {billing !== "same" && (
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
          {/* Keyed, so going from one country to the other starts its address blank: neither one's
              state or postal code means anything in the other. */}
          <AddressFields
            key={billing}
            kind="bill"
            from={billingOf(from, canada) === billing ? from : null}
            canadian={billing === "canada"}
          />
        </>
      )}
    </>
  );
}
