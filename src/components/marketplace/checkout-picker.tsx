"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { FIELD, FIELD_SM, FILTER, FILTER_GROUP, FILTER_OFF, FILTER_ON, LABEL } from "@/components/ui/styles";
import { AddressForm, CardForm } from "@/components/vault/address-book";
import type { CheckoutChoice } from "@/db/queries/marketplace";
import type { ShipTo } from "@/lib/marketplace/address-limit";
import { siteStyle } from "@/lib/sites";

/**
 * What the seller checks out with, as the claim dialog and a claim's "Change profile or card"
 * both ask it: the buyer's profiles -- one per win, so several wins can go to different
 * addresses and cards -- or an address and a card from their address book for all of them, or
 * new ones typed in on the spot.
 *
 * A typed-in address or card goes through the address book's own forms and actions, so the
 * book's rules hold (the card is sealed on the server and never shown back), and lands in the
 * book before it's picked. The page is then refreshed so it's listed like any other.
 */

/** The select value for "type a new one in". Never an id: ids are UUIDs. */
const NEW = "new";

type Profile = Extract<CheckoutChoice, { kind: "profile" }>;
type Address = Extract<CheckoutChoice, { kind: "address" }>;
type Card = Extract<CheckoutChoice, { kind: "card" }>;

export type CheckoutPick =
  | { kind: "profile"; profileId: string }
  | { kind: "address_book"; addressId: string; cardId: string };

export type CheckoutPicker = ReturnType<typeof useCheckoutPicker>;

/**
 * The picker's state, kept by the component that submits it.
 *
 * `wins` is how many wins it's for: a profile each, or one address and card for all of them.
 * It can change while the picker is open (the claim dialog's "How many wins?"); a profile
 * picked for a win stays picked if the count drops and comes back.
 */
export function useCheckoutPicker(choices: CheckoutChoice[], siteKey: string, wins = 1) {
  // This retailer's profiles first: they're the ones most likely meant for it.
  const profiles = choices
    .filter((c): c is Profile => c.kind === "profile")
    .sort((a, b) => Number(b.siteKey === siteKey) - Number(a.siteKey === siteKey));
  const addresses = choices.filter((c): c is Address => c.kind === "address");
  const cards = choices.filter((c): c is Card => c.kind === "card");
  const usable = profiles.filter((p) => !p.cardExpired);
  // Each win starts on a different profile of this retailer's, in turn, going round again if
  // there are more wins than profiles. Another retailer's only when it has none.
  const ownSite = usable.filter((p) => p.siteKey === siteKey);
  const turns = ownSite.length > 0 ? ownSite : usable;
  const firstCard = cards.find((c) => !c.cardExpired);

  const [via, setVia] = useState<"profile" | "address_book">(turns.length > 0 ? "profile" : "address_book");
  const [picked, setPicked] = useState<Record<number, string>>({});
  // With nothing saved yet, the new-entry forms are open from the start.
  const [addressId, setAddressId] = useState(addresses[0]?.id ?? NEW);
  const [cardId, setCardId] = useState(firstCard?.id ?? NEW);

  const profileIds = Array.from({ length: wins }, (_, win) => picked[win] ?? turns[win % turns.length]?.id ?? "");
  const setProfileId = (win: number, id: string) => setPicked((now) => ({ ...now, [win]: id }));

  const chosen = (id: string) => id !== "" && id !== NEW;
  /** What each win checks out with, in order; null until every one is picked. */
  const picks: CheckoutPick[] | null =
    via === "profile"
      ? profileIds.every(Boolean)
        ? profileIds.map((profileId) => ({ kind: "profile" as const, profileId }))
        : null
      : chosen(addressId) && chosen(cardId)
        ? profileIds.map(() => ({ kind: "address_book" as const, addressId, cardId }))
        : null;

  const profileLabel = (id: string) => {
    const profile = profiles.find((p) => p.id === id);
    return profile ? `${siteStyle(profile.siteKey).label} · ${profile.label} (${profile.cardLabel})` : "";
  };
  /**
   * Each win's, for the confirm step: "Target · Main (Visa ···· 4242)", "Home and Daily · Visa
   * ···· 4242". "and", not "·": a card's own label already has a "·" in it.
   */
  const labels =
    via === "profile"
      ? profileIds.map(profileLabel)
      : profileIds.map(
          () =>
            `${addresses.find((a) => a.id === addressId)?.label ?? "your new address"} and ${
              cards.find((c) => c.id === cardId)?.label ?? "your new card"
            }`,
        );

  /**
   * Where each win ships, for the per-address warning (address-limit.ts). Null for one not known
   * yet: an address just typed in, until the refresh lists it.
   */
  const ships: (ShipTo | null)[] =
    via === "profile"
      ? profileIds.map((id) => profiles.find((p) => p.id === id)?.ship ?? null)
      : profileIds.map(() => addresses.find((a) => a.id === addressId)?.ship ?? null);

  return {
    profiles,
    addresses,
    cards,
    firstCard,
    wins,
    via,
    setVia,
    profileIds,
    setProfileId,
    addressId,
    setAddressId,
    cardId,
    setCardId,
    picks,
    labels,
    ships,
    /** An address or card form is open and unsaved: the pick waits on it. */
    typing: via === "address_book" && (addressId === NEW || cardId === NEW),
  };
}

export function CheckoutPickerFields({
  picker,
  idPrefix,
  small = false,
}: {
  picker: CheckoutPicker;
  /** Scopes the radiogroup's label id: two pickers can share a page. */
  idPrefix: string;
  small?: boolean;
}) {
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const {
    profiles,
    addresses,
    cards,
    firstCard,
    wins,
    via,
    setVia,
    profileIds,
    setProfileId,
    addressId,
    setAddressId,
    cardId,
    setCardId,
  } = picker;
  const field = `${small ? FIELD_SM : FIELD} w-full`;

  /**
   * A form closed: pick what it saved, or go back to what was there before. The pick shows at
   * once -- so the form can't be sent twice -- and the refresh then lists it by name.
   */
  function saved(set: (id: string) => void, fallback: string) {
    return (id?: string) => {
      set(id ?? fallback);
      if (id) startRefresh(() => router.refresh());
    };
  }

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <p id={`${idPrefix}-via`} className={LABEL}>
          The seller checks out with
        </p>
        {/* The style guide's filter, like every other either-or on the site. With no profile
            there's no either-or: the address and card fields follow the label on their own. */}
        {profiles.length > 0 && (
          <div role="radiogroup" aria-labelledby={`${idPrefix}-via`} className={FILTER_GROUP}>
            <button
              type="button"
              role="radio"
              aria-checked={via === "profile"}
              onClick={() => setVia("profile")}
              className={`${FILTER} ${via === "profile" ? FILTER_ON : FILTER_OFF}`}
            >
              {wins > 1 ? "My profiles" : "One of my profiles"}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={via === "address_book"}
              onClick={() => setVia("address_book")}
              className={`${FILTER} ${via === "address_book" ? FILTER_ON : FILTER_OFF}`}
            >
              Address and card
            </button>
          </div>
        )}
      </div>

      {via === "profile" ? (
        // A profile per win: the seller places each win's order with its own.
        <div className="space-y-3">
          {profileIds.map((profileId, win) => {
            const sameAs = profileId ? profileIds.indexOf(profileId) : -1;
            return (
              <div key={win} className="space-y-1">
                {wins > 1 && (
                  <label htmlFor={`${idPrefix}-profile-${win}`} className={LABEL}>
                    Win {win + 1}
                  </label>
                )}
                <select
                  id={`${idPrefix}-profile-${win}`}
                  aria-label={wins > 1 ? undefined : "Profile"}
                  value={profileId}
                  onChange={(e) => setProfileId(win, e.target.value)}
                  className={field}
                >
                  <option value="">Pick a profile…</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id} disabled={p.cardExpired}>
                      {siteStyle(p.siteKey).label} · {p.label} · {p.cardLabel}
                      {p.cardExpired ? " (card expired)" : ""}
                    </option>
                  ))}
                </select>
                {profileId && (
                  <p className="text-xs text-[var(--color-muted)]">
                    {profiles.find((p) => p.id === profileId)?.detail}
                    {sameAs >= 0 && sameAs < win ? ` · same as Win ${sameAs + 1}` : ""}
                  </p>
                )}
              </div>
            );
          })}
          {!picker.picks && wins > 1 && <p className="text-xs text-[var(--color-muted)]">Pick a profile for each win.</p>}
        </div>
      ) : (
        <div className="space-y-3">
          {(addresses.length > 0 || addressId !== NEW) && (
            <select aria-label="Address" value={addressId} onChange={(e) => setAddressId(e.target.value)} className={field}>
              {addresses.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
              {/* Just added, and the refreshed list not here yet. */}
              {addressId !== NEW && !addresses.some((a) => a.id === addressId) && <option value={addressId}>New address</option>}
              <option value={NEW}>New address…</option>
            </select>
          )}
          {addressId === NEW && (
            <NewEntry title="New address">
              <AddressForm
                onDone={saved(setAddressId, addresses[0]?.id ?? NEW)}
                cancelable={addresses.length > 0}
              />
            </NewEntry>
          )}

          {(cards.length > 0 || cardId !== NEW) && (
            <select aria-label="Card" value={cardId} onChange={(e) => setCardId(e.target.value)} className={field}>
              {cardId === "" && <option value="">Pick a card…</option>}
              {cards.map((c) => (
                <option key={c.id} value={c.id} disabled={c.cardExpired}>
                  {c.label}
                  {c.cardExpired ? " (expired)" : ""}
                </option>
              ))}
              {cardId !== NEW && cardId !== "" && !cards.some((c) => c.id === cardId) && <option value={cardId}>New card</option>}
              <option value={NEW}>New card…</option>
            </select>
          )}
          {cardId === NEW && (
            <NewEntry title="New card">
              <CardForm onDone={saved(setCardId, firstCard?.id ?? "")} cancelable={cards.length > 0} />
            </NewEntry>
          )}

          {(addressId === NEW || cardId === NEW || wins > 1) && (
            <p className="text-xs text-[var(--color-muted)]">
              {addressId === NEW || cardId === NEW ? "New ones are saved to your address book. " : ""}
              {wins > 1
                ? `The seller uses this address and card for all ${wins} wins${
                    profiles.length > 0 ? " — pick My profiles to use a different one per win" : ""
                  }.`
                : ""}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function NewEntry({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-panel border border-[var(--color-edge)] p-4 motion-safe:animate-reveal">
      <p className="mb-3 text-sm font-semibold text-white">{title}</p>
      {children}
    </div>
  );
}
