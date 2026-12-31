"use client";

import { useState, type ReactNode } from "react";
import type { VaultLoginSummary, VaultProfileDetail } from "@/db/queries/vault";
import {
  addressLine,
  addressTitle,
  cardTitle,
  EMPTY_ADDRESS_BOOK,
  profilesUsingCard,
  type AddressBook,
  type SavedAddressSummary,
} from "@/lib/vault/address-book";
import { saveProfile } from "@/lib/vault/actions";
import {
  siteBillsToCanada,
  siteMembership,
  siteProfilesPerAccount,
  siteRequiresPhone,
  siteStoresPassword,
  siteStyle,
  siteUsesAccounts,
} from "@/lib/sites";
import { randomFirstName, randomLastName, randomPhone } from "@/lib/vault/random-identity";
import { loginStanding } from "@/lib/vault/shared-login";
import { Field, FieldGroup, SelectField } from "@/components/ui/field";
import { PanelForm } from "@/components/ui/side-panel";
import { AddressFields, BillingFields, billingOf } from "@/components/vault/address-fields";
import { Expiry } from "@/components/vault/card-expiry";

/**
 * Add / edit form for one checkout profile.
 *
 * The secret fields (card number, security code, account password) are WRITE-ONLY: nothing can
 * read a stored value back to prefill them, so on an existing profile the password starts empty
 * and says one is saved, and the card is named by its last four in the Card list. `saveProfile`
 * re-validates everything server-side, since a Server Action is a public POST endpoint.
 *
 * Given a `login` instead of a profile, it FINISHES that login: a new profile on the account
 * already on file, which has the email and usually the password and is missing only the address
 * and the card. Every Costco login from before Costco took full profiles is finished this way.
 *
 * Given a `template`, it adds ANOTHER CARD to that profile's account: a new profile with
 * everything the template has but the card, where several may share a login (Topps --
 * lib/vault/shared-login.ts). Wherever they may, the email is what decides: the form asks for a
 * password only where the account it names has none yet.
 *
 * KEY IT on what it was opened on. Its fields read their starting values once, when they mount:
 * the same form handed a second profile would save the first one's address onto it.
 */

/** The member's other profiles on this retailer, as far as this form reads them. */
type Sibling = {
  name: string;
  email: string;
  firstName: string;
  lastName: string;
  cardBrand?: string;
  cardLast4?: string;
  cardExpMonth?: string;
  cardExpYear?: string;
};

export function ProfileForm({
  siteKey,
  profile,
  login,
  template,
  siblings = [],
  addressBook = EMPTY_ADDRESS_BOOK,
  before,
  account,
  after,
  remove,
  onDone,
  onCancel = onDone,
}: {
  siteKey: string;
  profile?: VaultProfileDetail;
  /** A login with no profile behind it, to finish into one. Never with `profile`. */
  login?: VaultLoginSummary;
  /** A profile to copy all but the card from, into a new one. Never with either of the above. */
  template?: VaultProfileDetail;
  /**
   * Their other profiles on this retailer: so a random name doesn't come back as one they
   * already use, a card already on some of them is pointed out, and the email can say whether it
   * would share an account.
   */
  siblings?: Sibling[];
  /** Their saved addresses and cards, to fill this form from. */
  addressBook?: AddressBook;
  /** Above the fields: what's wrong with the profile, or which retailer it's for. */
  before?: ReactNode;
  /** Under the account's fields. */
  account?: ReactNode;
  /** Below the fields. */
  after?: ReactNode;
  remove?: Parameters<typeof PanelForm>[0]["remove"];
  /** It was saved. */
  onDone: () => void;
  /** It was closed unsaved, where that's different. */
  onCancel?: () => void;
}) {
  // What the fields start with. The card is the exception: a copied profile starts without one.
  const source = profile ?? template;
  const retailer = siteStyle(siteKey).label;
  // Guest-checkout retailers have no login: the email is only where the order's emails go.
  const usesAccounts = siteUsesAccounts(siteKey);
  // Mattel has an account, but its bot needs only the email, and whether it has the membership.
  const storesPassword = siteStoresPassword(siteKey);
  const membership = siteMembership(siteKey);
  const phoneRequired = siteRequiresPhone(siteKey);
  const canada = siteBillsToCanada(siteKey);

  // Controlled, because what's typed decides the rest of the account fields: whether it names an
  // account some of their other profiles are on, or takes this one off such an account.
  const [email, setEmail] = useState(source?.email ?? login?.email ?? "");
  const [emailForAll, setEmailForAll] = useState(false);
  // Not asked about a login being finished: that one is never joined to another.
  const standing = loginStanding(siteKey, login ? [] : siblings, email, profile?.email);
  // Leaving a shared account for one of its own, unless the account's email is what changed.
  const splits = standing.is === "leaving" && !emailForAll;
  // Where the account has a password on file the field may stay blank, and `saveProfile` keeps
  // the stored one: on an edit, on an account others of theirs are on already, and on a login
  // being finished that came with one.
  const keepsPassword =
    !splits && (Boolean(profile) || standing.is === "joining" || Boolean(login?.hasPassword));

  // Controlled, because the random buttons -- and the address book -- write to them.
  const [firstName, setFirstName] = useState(source?.firstName ?? "");
  const [lastName, setLastName] = useState(source?.lastName ?? "");
  const [phone, setPhone] = useState(source?.phone ?? "");
  const [shipState, setShipState] = useState(source?.shipState ?? "");
  const [billing, setBilling] = useState(() => billingOf(source, canada));

  // The address book entry last filled in, and how many times one has been. The rest of the
  // address fields are uncontrolled, and an uncontrolled input reads its defaultValue only when
  // it mounts -- so filling bumps the count, which is the key those fields sit under, and they
  // remount holding the entry's values.
  const [filled, setFilled] = useState<SavedAddressSummary | null>(null);
  const [fills, setFills] = useState(0);
  const address = filled ?? source;

  function fillAddress(id: string) {
    const entry = addressBook.addresses.find((a) => a.id === id);
    if (!entry) return;
    setFirstName(entry.firstName);
    setLastName(entry.lastName);
    // A phone already on the form beats none: an entry may simply not have one.
    if (entry.phone) setPhone(entry.phone);
    setShipState(entry.shipState);
    setBilling(billingOf(entry, canada));
    setFilled(entry);
    setFills((n) => n + 1);
  }

  const emailField = (
    <Field
      name="email"
      label={usesAccounts ? "Email" : "Email for order updates"}
      type="email"
      value={email}
      onChange={(e) => setEmail(e.currentTarget.value)}
      required
      problem={
        standing.is === "full"
          ? `That account already has ${siteProfilesPerAccount(siteKey)} profiles, the most it can take.`
          : undefined
      }
    />
  );
  const phoneField = (
    <Field
      name="phone"
      label={phoneRequired ? "Phone that takes calls and texts" : "Phone (optional)"}
      value={phone}
      onChange={(e) => setPhone(e.currentTarget.value)}
      required={phoneRequired}
      // Nothing random where the number has to reach the member: Walmart calls or texts it.
      // The area code follows the shipping state, so the number is plausible for the address.
      end={
        phoneRequired ? undefined : (
          <Dice what="phone number" onClick={() => setPhone(randomPhone(shipState))} />
        )
      }
    />
  );

  return (
    <PanelForm
      action={saveProfile}
      onDone={onDone}
      submit={profile ? "Save changes" : "Add profile"}
      onCancel={onCancel}
      remove={remove}
    >
      <input type="hidden" name="siteKey" value={siteKey} />
      {profile && <input type="hidden" name="profileId" value={profile.id} />}
      {login && <input type="hidden" name="loginId" value={login.id} />}
      {/* AYCD's own setting, carried through a save as it was: nobody has to answer it. */}
      {(source?.matchNameOnCardAndAddress ?? true) && (
        <input type="hidden" name="matchNameOnCardAndAddress" value="on" />
      )}

      {before}

      <FieldGroup title="Payment">
        <CardFields
          profile={profile}
          cards={addressBook.cards}
          siblings={siblings}
          retailer={retailer}
          focusNumber={Boolean(template)}
        />
        <div key={fills} className="flex flex-col gap-3">
          <BillingFields from={address} billing={billing} onBilling={setBilling} canada={canada} />
        </div>
      </FieldGroup>

      {usesAccounts && (
        <FieldGroup title={`${retailer} account`}>
          <div className={storesPassword ? "grid gap-3 sm:grid-cols-2" : undefined}>
            {emailField}
            {storesPassword && (
              <Field
                name="accountPassword"
                label="Password"
                type="password"
                placeholder={keepsPassword ? "•••••••• saved" : undefined}
                required={!keepsPassword}
              />
            )}
          </div>
          {/* A new email on an account they share. An edit reaches only the profile it's made on,
              so that is what happens unless this is ticked. */}
          {standing.is === "leaving" && (
            <Tick
              name="emailForAll"
              checked={emailForAll}
              onChange={setEmailForAll}
              label={`Change the email for all ${standing.with.length + 1} profiles on this account`}
            />
          )}
          {membership && (
            <Tick
              name="hasMembership"
              defaultChecked={source?.hasMembership ?? false}
              label={`This account has ${membership.name}`}
            />
          )}
          {account}
        </FieldGroup>
      )}

      <FieldGroup title="Ships to">
        {addressBook.addresses.length > 0 && (
          // No name: what is sent is the fields it fills, which can still be changed.
          <SelectField
            label="Fill from address book"
            value={filled?.id ?? ""}
            onChange={(e) => fillAddress(e.currentTarget.value)}
          >
            <option value="" disabled>
              Choose an address
            </option>
            {addressBook.addresses.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {addressTitle(entry)}, {addressLine(entry)}
              </option>
            ))}
          </SelectField>
        )}
        <div className="grid grid-cols-2 gap-3">
          {/* A name is checked against their other profiles on the PAIR: retailers throttle
              orders that look like one person checking out five times. */}
          <Field
            name="firstName"
            label="First name"
            value={firstName}
            onChange={(e) => setFirstName(e.currentTarget.value)}
            required
            end={
              <Dice
                what="first name"
                onClick={() => setFirstName(randomFirstName(lastName, siblings))}
              />
            }
          />
          <Field
            name="lastName"
            label="Last name"
            value={lastName}
            onChange={(e) => setLastName(e.currentTarget.value)}
            required
            end={
              <Dice
                what="last name"
                onClick={() => setLastName(randomLastName(firstName, siblings))}
              />
            }
          />
        </div>
        <div key={fills} className="flex flex-col gap-3">
          <AddressFields
            kind="ship"
            from={address}
            state={{ value: shipState, onChange: setShipState }}
          />
        </div>
        {usesAccounts ? (
          phoneField
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {emailField}
            {phoneField}
          </div>
        )}
      </FieldGroup>

      {after}
    </PanelForm>
  );
}

/**
 * The card a profile pays with: the one it has, one from the address book, or one typed in.
 *
 * A saved card is sent as its id and nothing else -- `saveProfile` copies its number and code
 * across on the server, so the browser never holds them. The profile's own card is sent as its
 * expiry alone, with the number left blank, which is what keeps it. That expiry can be changed
 * only once it has passed: a renewed card often keeps its number.
 */
function CardFields({
  profile,
  cards,
  siblings,
  retailer,
  focusNumber,
}: {
  profile?: VaultProfileDetail;
  cards: AddressBook["cards"];
  siblings: Sibling[];
  retailer: string;
  /** The card number is the one thing left to fill in. */
  focusNumber: boolean;
}) {
  const [choice, setChoice] = useState(profile ? "current" : "typed");
  const saved = cards.find((card) => card.id === choice);
  // The card just chosen, or picked already: the profile's own is no news to it.
  const uses = saved ? profilesUsingCard(siblings, saved) : 0;
  const expiry = (month: string, year: string) => `${month}/${year.slice(-2)}`;

  return (
    <>
      {(profile || cards.length > 0) && (
        <SelectField
          label="Card"
          value={choice}
          onChange={(e) => setChoice(e.currentTarget.value)}
          problem={
            saved?.cardExpired
              ? "This card has expired."
              : uses > 0
                ? `Already on ${uses} of your ${retailer} profiles, which can make orders fail.`
                : undefined
          }
        >
          {profile && (
            <option value="current">
              {profile.cardLabel}, expires {expiry(profile.cardExpMonth, profile.cardExpYear)}{" "}
              (current)
            </option>
          )}
          {cards.map((card) => (
            <option key={card.id} value={card.id}>
              {cardTitle(card)}, expires {expiry(card.cardExpMonth, card.cardExpYear)}
            </option>
          ))}
          <option value="typed">Enter a card</option>
        </SelectField>
      )}

      {saved && <input type="hidden" name="savedCardId" value={saved.id} />}

      {choice === "current" &&
        (profile!.cardExpired ? (
          <Expiry from={profile} />
        ) : (
          <>
            <input type="hidden" name="cardExpMonth" value={profile!.cardExpMonth} />
            <input type="hidden" name="cardExpYear" value={profile!.cardExpYear} />
          </>
        ))}

      {choice === "typed" && (
        <>
          <Field
            name="cardNumber"
            label="Card number"
            inputMode="numeric"
            required
            autoFocus={focusNumber}
          />
          <Expiry>
            <Field
              name="cardCvv"
              label="Security code"
              type="password"
              inputMode="numeric"
              maxLength={4}
              required
            />
          </Expiry>
          <p className="text-xs text-[var(--color-muted)]">
            Card details are encrypted and never shown again.
          </p>
        </>
      )}
    </>
  );
}

function Tick({
  name,
  label,
  onChange,
  ...input
}: {
  name: string;
  label: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2.5 text-sm sm:min-h-8">
      <input
        type="checkbox"
        name={name}
        {...input}
        onChange={onChange && ((e) => onChange(e.currentTarget.checked))}
        className="size-4 accent-[var(--color-brand)]"
      />
      {label}
    </label>
  );
}

/**
 * Fills its field with a made-up value. Only names and phones have one: the address and the card
 * are what the payment clears against, so a random one there is a declined order.
 */
function Dice({ what, onClick }: { what: string; onClick: () => void }) {
  const label = `Use a random ${what}`;
  return (
    <button
      type="button"
      onClick={onClick}
      data-tip={label}
      aria-label={label}
      className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-control text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)]"
    >
      <svg
        viewBox="0 0 16 16"
        width="15"
        height="15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        aria-hidden
      >
        <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.6" />
        <circle cx="5.6" cy="5.6" r="0.95" fill="currentColor" stroke="none" />
        <circle cx="8" cy="8" r="0.95" fill="currentColor" stroke="none" />
        <circle cx="10.4" cy="10.4" r="0.95" fill="currentColor" stroke="none" />
      </svg>
    </button>
  );
}
