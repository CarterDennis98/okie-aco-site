"use client";

import { useState } from "react";
import {
  MAX_LABEL_LENGTH,
  type SavedAddressSummary,
  type SavedCardSummary,
} from "@/lib/vault/address-book";
import {
  deleteSavedAddress,
  deleteSavedCard,
  saveSavedAddress,
  saveSavedCard,
} from "@/lib/vault/address-book-actions";
import { Field } from "@/components/ui/field";
import { PanelForm } from "@/components/ui/side-panel";
import { AddressFields, BillingFields } from "@/components/vault/address-fields";
import { Expiry } from "@/components/vault/card-expiry";

/**
 * Adding or editing an address book entry, in the address book's panel or the claim dialog,
 * which saves a typed-in one here first and then picks it: `onDone` gets the saved id, or
 * nothing on Cancel and Remove. `cancelable` is off where there's nothing to go back to.
 */
type Props = { onDone: (savedId?: string) => void; cancelable?: boolean };

const remove = (
  name: "addressId" | "cardId",
  id: string,
  title: string,
  action: typeof deleteSavedCard,
  onDone: Props["onDone"],
) => ({
  label: "Remove",
  question: `Remove ${title} from your address book?`,
  action: () => {
    const form = new FormData();
    form.set(name, id);
    return action(form);
  },
  onDone: () => onDone(),
});

export function AddressForm({
  entry,
  title = "",
  onDone,
  cancelable = true,
}: Props & {
  entry?: SavedAddressSummary;
  /** What it's called, for the question before it's removed. */
  title?: string;
}) {
  const [sameBilling, setSameBilling] = useState(entry?.sameBillingAndShipping ?? true);

  return (
    <PanelForm
      action={saveSavedAddress}
      onDone={(saved) => onDone(saved.id)}
      submit={entry ? "Save changes" : "Add address"}
      onCancel={cancelable ? () => onDone() : undefined}
      remove={entry && remove("addressId", entry.id, title, deleteSavedAddress, onDone)}
    >
      {entry && <input type="hidden" name="addressId" value={entry.id} />}
      <div className="flex flex-col gap-3">
        <Field
          name="label"
          label="Nickname (optional)"
          defaultValue={entry?.label ?? ""}
          maxLength={MAX_LABEL_LENGTH}
        />
        <div className="grid grid-cols-2 gap-3">
          <Field name="firstName" label="First name" defaultValue={entry?.firstName} required />
          <Field name="lastName" label="Last name" defaultValue={entry?.lastName} required />
        </div>
        <AddressFields kind="ship" from={entry} />
        <Field name="phone" label="Phone (optional)" defaultValue={entry?.phone ?? ""} />
        <BillingFields from={entry} same={sameBilling} onSame={setSameBilling} />
      </div>
    </PanelForm>
  );
}

/**
 * The number and code are write-only, as on a profile: an edit shows which card it is, and a
 * blank number keeps it. The code is asked for only with a number to go with it.
 */
export function CardForm({
  card,
  title = "",
  onDone,
  cancelable = true,
}: Props & { card?: SavedCardSummary; title?: string }) {
  const [number, setNumber] = useState("");

  return (
    <PanelForm
      action={saveSavedCard}
      onDone={(saved) => onDone(saved.id)}
      submit={card ? "Save changes" : "Add card"}
      onCancel={cancelable ? () => onDone() : undefined}
      remove={card && remove("cardId", card.id, title, deleteSavedCard, onDone)}
    >
      {card && <input type="hidden" name="cardId" value={card.id} />}
      <div className="flex flex-col gap-3">
        <Field
          name="label"
          label="Nickname (optional)"
          defaultValue={card?.label ?? ""}
          maxLength={MAX_LABEL_LENGTH}
        />
        <Field
          name="cardNumber"
          label="Card number"
          inputMode="numeric"
          value={number}
          onChange={(e) => setNumber(e.currentTarget.value)}
          placeholder={card ? `${card.cardLabel} saved` : undefined}
          required={!card}
        />
        <Expiry from={card}>
          {(!card || number.trim() !== "") && (
            <Field
              name="cardCvv"
              label="Security code"
              type="password"
              inputMode="numeric"
              maxLength={4}
              required
            />
          )}
        </Expiry>
      </div>
    </PanelForm>
  );
}
