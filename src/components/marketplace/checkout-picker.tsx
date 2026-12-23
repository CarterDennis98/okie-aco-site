"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { SelectField } from "@/components/ui/field";
import { BUTTON_OUTLINE, LABEL } from "@/components/ui/styles";
import { AddressForm, CardForm } from "@/components/vault/address-book-forms";
import type { CheckoutChoice } from "@/db/queries/marketplace";
import type { ShipTo } from "@/lib/marketplace/address-limit";
import { siteStyle } from "@/lib/sites";

/**
 * What the seller checks out with, as claiming and changing a claim both ask it: one of the
 * buyer's profiles for each win, or an address and a card from their address book.
 *
 * A new address or card is typed into the address book's own form, which takes the panel over
 * (AddToBook) and hands back what it saved. A form can't sit inside the claim's.
 */

/** Select values that aren't ids: ids are UUIDs. */
const BOOK = "book";
const NEW = "new";

type Profile = Extract<CheckoutChoice, { kind: "profile" }>;
type Address = Extract<CheckoutChoice, { kind: "address" }>;
type Card = Extract<CheckoutChoice, { kind: "card" }>;

type CheckoutPick =
  | { kind: "profile"; profileId: string }
  | { kind: "address_book"; addressId: string; cardId: string };

export type CheckoutPicker = ReturnType<typeof useCheckoutPicker>;

/**
 * The picker's state, kept by the component that submits it. `wins` can change while it's open;
 * what was picked for a win stays picked if the count drops and comes back.
 */
export function useCheckoutPicker(choices: CheckoutChoice[], siteKey: string, wins = 1) {
  const profiles = choices.filter((c): c is Profile => c.kind === "profile");
  const addresses = choices.filter((c): c is Address => c.kind === "address");
  const cards = choices.filter((c): c is Card => c.kind === "card");
  // Each win starts on a different profile of this retailer's, in turn, going round again if
  // there are more wins than profiles. Another retailer's only when it has none.
  const usable = profiles.filter((p) => !p.cardExpired);
  const ownSite = usable.filter((p) => p.siteKey === siteKey);
  const turns = ownSite.length > 0 ? ownSite : usable;

  const [picked, setPicked] = useState<Record<number, string>>({});
  const [addressId, setAddressId] = useState(addresses[0]?.id ?? "");
  const [cardId, setCardId] = useState(cards.find((c) => !c.cardExpired)?.id ?? "");
  const [adding, setAdding] = useState<"address" | "card" | null>(null);

  const values = Array.from(
    { length: wins },
    (_, win) => picked[win] ?? turns[win % turns.length]?.id ?? BOOK,
  );
  const usesBook = values.includes(BOOK);
  const picks = values.map((value): CheckoutPick => {
    if (value === BOOK) return { kind: "address_book", addressId, cardId };
    return { kind: "profile", profileId: value };
  });

  return {
    siteKey,
    profiles,
    addresses,
    cards,
    values,
    setValue: (win: number, value: string) => setPicked((now) => ({ ...now, [win]: value })),
    addressId,
    setAddressId,
    cardId,
    setCardId,
    adding,
    setAdding,
    usesBook,
    /** What each win checks out with, in order; null until there's an address and a card. */
    picks: usesBook && !(addressId && cardId) ? null : picks,
    /**
     * Where each win ships, for the per-address warning. One isn't known yet for an address just
     * typed in, until the refresh lists it.
     */
    ships: values
      .map((value) =>
        value === BOOK
          ? addresses.find((a) => a.id === addressId)?.ship
          : profiles.find((p) => p.id === value)?.ship,
      )
      .filter((ship): ship is ShipTo => ship !== undefined),
  };
}

export function CheckoutFields({ picker }: { picker: CheckoutPicker }) {
  const { profiles, addresses, cards, values, usesBook, siteKey } = picker;
  // This retailer's profiles first: they're the ones most likely meant for it.
  const sites = [...new Set(profiles.map((p) => p.siteKey))].sort(
    (a, b) => Number(b === siteKey) - Number(a === siteKey),
  );

  return (
    <>
      {profiles.length > 0 &&
        values.map((value, win) => (
          <SelectField
            key={win}
            label={values.length > 1 ? `Check out win ${win + 1} with` : "Check out with"}
            value={value}
            onChange={(event) => picker.setValue(win, event.currentTarget.value)}
          >
            {sites.map((site) => (
              <optgroup key={site} label={`${siteStyle(site).label} profiles`}>
                {profiles
                  .filter((p) => p.siteKey === site)
                  .map((p) => (
                    <option key={p.id} value={p.id} disabled={p.cardExpired}>
                      {p.label} ({p.cardLabel}
                      {p.cardExpired ? ", expired" : ""})
                    </option>
                  ))}
              </optgroup>
            ))}
            <optgroup label="Address book">
              <option value={BOOK}>An address and a card</option>
            </optgroup>
          </SelectField>
        ))}

      {usesBook && (
        <div className="grid gap-3 sm:grid-cols-2">
          <BookField
            label="Address"
            entries={addresses}
            value={picker.addressId}
            onChange={picker.setAddressId}
            add="Add an address"
            onAdd={() => picker.setAdding("address")}
          />
          <BookField
            label="Card"
            entries={cards}
            value={picker.cardId}
            onChange={picker.setCardId}
            add="Add a card"
            onAdd={() => picker.setAdding("card")}
          />
        </div>
      )}
    </>
  );
}

function BookField({
  label,
  entries,
  value,
  onChange,
  add,
  onAdd,
}: {
  label: string;
  entries: (Address | Card)[];
  value: string;
  onChange: (id: string) => void;
  add: string;
  onAdd: () => void;
}) {
  if (entries.length === 0 && value === "") {
    return (
      <div>
        <p className={LABEL}>{label}</p>
        <button type="button" onClick={onAdd} className={`${BUTTON_OUTLINE} w-full`}>
          {add}
        </button>
      </div>
    );
  }
  return (
    <SelectField
      label={label}
      required
      value={value}
      onChange={(event) => {
        if (event.currentTarget.value === NEW) onAdd();
        else onChange(event.currentTarget.value);
      }}
    >
      {value === "" && <option value="">Choose</option>}
      {/* Just added, and the refreshed list not here yet. */}
      {value !== "" && !entries.some((entry) => entry.id === value) && (
        <option value={value}>New {label.toLowerCase()}</option>
      )}
      {entries.map((entry) => {
        const expired = entry.kind === "card" && entry.cardExpired;
        return (
          <option key={entry.id} value={entry.id} disabled={expired}>
            {entry.label}
            {expired ? " (expired)" : ""}
          </option>
        );
      })}
      <option value={NEW}>{add}</option>
    </SelectField>
  );
}

/** The panel's title while a new address or card is being typed in, or null when none is. */
export function addingTitle(picker: CheckoutPicker): string | null {
  if (!picker.adding) return null;
  return picker.adding === "address" ? "Add address" : "Add card";
}

/** In the panel's place while something's being added. What it saves is picked. */
export function AddToBook({ picker }: { picker: CheckoutPicker }) {
  const router = useRouter();
  const [, start] = useTransition();
  const done = (set: (id: string) => void) => (id?: string) => {
    if (id) {
      set(id);
      start(() => router.refresh());
    }
    picker.setAdding(null);
  };
  return picker.adding === "address" ? (
    <AddressForm onDone={done(picker.setAddressId)} />
  ) : (
    <CardForm onDone={done(picker.setCardId)} />
  );
}
