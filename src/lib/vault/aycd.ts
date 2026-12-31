/**
 * AYCD profile export.
 *
 * The shape is dictated by the files the bots already consume, not by us -- every
 * decision below was checked against the 269 real profiles in the existing exports:
 *
 *   - `state` is the FULL name ("Oklahoma"), while we store the two-letter code.
 *   - `country` is "United States", while we store "US".
 *   - `nameOnCard` always equalled the SHIPPING name, so it is derived, not stored.
 *   - `line3` was empty on all 269, so it is always "".
 *   - When `sameBillingAndShippingAddress` is true, AYCD still writes both address
 *     objects out in full, identically.
 *   - `cardType` is "" for store cards; see toAycdCardType.
 *
 * This module is pure: it takes already-decrypted values and returns objects. Nothing
 * here reads the database or touches the keyring, so it can be tested directly.
 */

import { siteBotGeneratesPhone } from "@/lib/sites";
import {
  ACCOUNT_FORMATS,
  DEFAULT_ACCOUNT_FORMAT,
  type AccountFormat,
} from "@/lib/vault/account-format";
import { PROVINCE_NAMES } from "@/lib/vault/canada";
import { toAycdCardType, type CardBrand } from "@/lib/vault/card";
import { BOT_SENTINEL_PHONE } from "@/lib/vault/profile-input";
import { randomPhone, seededRandom } from "@/lib/vault/random-identity";

/** Two-letter code to the full name AYCD writes: the states, and Canada's provinces. */
const STATE_NAMES: Record<string, string> = {
  ...PROVINCE_NAMES,
  AL: "Alabama",
  AK: "Alaska",
  AZ: "Arizona",
  AR: "Arkansas",
  CA: "California",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  DC: "District of Columbia",
  FL: "Florida",
  GA: "Georgia",
  HI: "Hawaii",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  IA: "Iowa",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  ME: "Maine",
  MD: "Maryland",
  MA: "Massachusetts",
  MI: "Michigan",
  MN: "Minnesota",
  MS: "Mississippi",
  MO: "Missouri",
  MT: "Montana",
  NE: "Nebraska",
  NV: "Nevada",
  NH: "New Hampshire",
  NJ: "New Jersey",
  NM: "New Mexico",
  NY: "New York",
  NC: "North Carolina",
  ND: "North Dakota",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  PA: "Pennsylvania",
  PR: "Puerto Rico",
  RI: "Rhode Island",
  SC: "South Carolina",
  SD: "South Dakota",
  TN: "Tennessee",
  TX: "Texas",
  UT: "Utah",
  VT: "Vermont",
  VA: "Virginia",
  WA: "Washington",
  WV: "West Virginia",
  WI: "Wisconsin",
  WY: "Wyoming",
};

/** Unknown codes pass through unchanged rather than becoming empty. */
export function stateName(code: string): string {
  return STATE_NAMES[String(code ?? "").toUpperCase()] ?? code;
}

/** The countries an address here can be in: a billing address may be Canadian. See canada.ts. */
const COUNTRY_NAMES: Record<string, string> = { US: "United States", CA: "Canada" };

/** Anything else passes through unchanged. */
export function countryName(code: string): string {
  return COUNTRY_NAMES[String(code ?? "").toUpperCase()] ?? code;
}

// The inverses, for reading an export back in. Built from the same table so the two
// directions cannot drift: a round trip has to land on the code the rest of the system
// stores, or the database ends up holding "Oklahoma" on some rows and "OK" on others.
const STATE_CODES: Record<string, string> = Object.fromEntries(
  Object.entries(STATE_NAMES).map(([code, name]) => [name.toUpperCase(), code]),
);

/** "Oklahoma" -> "OK". Already-coded input and anything unrecognised passes through. */
export function stateCode(value: string): string {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return trimmed;
  const upper = trimmed.toUpperCase();
  if (STATE_NAMES[upper]) return upper;
  return STATE_CODES[upper] ?? trimmed;
}

const COUNTRY_CODES: Record<string, string> = Object.fromEntries(
  Object.entries(COUNTRY_NAMES).map(([code, name]) => [name.toUpperCase(), code]),
);

/** "United States" -> "US". Anything else passes through. */
export function countryCode(value: string): string {
  const trimmed = String(value ?? "").trim();
  return COUNTRY_CODES[trimmed.toUpperCase()] ?? trimmed;
}

export type AycdAddress = {
  name: string;
  email: string;
  phone: string;
  line1: string;
  line2: string;
  line3: string;
  postCode: string;
  city: string;
  country: string;
  state: string;
};

export type AycdProfile = {
  name: string;
  notes: string;
  billingAddress: AycdAddress;
  shippingAddress: AycdAddress;
  paymentDetails: {
    nameOnCard: string;
    cardType: string;
    cardNumber: string;
    cardExpMonth: string;
    cardExpYear: string;
    cardCvv: string;
  };
  sameBillingAndShippingAddress: boolean;
  onlyCheckoutOnce: boolean;
  matchNameOnCardAndAddress: boolean;
};

/** Everything one profile needs, with secrets already decrypted by the caller. */
export type ExportableProfile = {
  /** Seeds the number a profile with no phone goes out with -- see exportPhone. */
  id: string;
  /** Whose bot the file is for, which decides what a missing phone becomes. */
  siteKey: string;
  name: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  shipLine1: string;
  shipLine2: string | null;
  shipCity: string;
  shipState: string;
  shipPostalCode: string;
  shipCountry: string;
  sameBillingAndShipping: boolean;
  billFirstName: string | null;
  billLastName: string | null;
  billLine1: string | null;
  billLine2: string | null;
  billCity: string | null;
  billState: string | null;
  billPostalCode: string | null;
  billCountry: string | null;
  cardBrand: string;
  cardExpMonth: string;
  cardExpYear: string;
  onlyCheckoutOnce: boolean;
  matchNameOnCardAndAddress: boolean;
  /** Decrypted. */
  cardNumber: string;
  /** Decrypted. */
  cardCvv: string;
};

function address(parts: {
  name: string;
  email: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  postCode: string;
  country: string;
}): AycdAddress {
  return {
    name: parts.name,
    email: parts.email,
    phone: parts.phone,
    line1: parts.line1,
    line2: parts.line2,
    line3: "",
    postCode: parts.postCode,
    city: parts.city,
    country: countryName(parts.country),
    state: stateName(parts.state),
  };
}

/**
 * The phone field. NEVER "", and what goes in its place depends on the bot.
 *
 * Valor's profile importer rejects the WHOLE FILE -- "invalid profile list", naming no
 * row -- if any profile carries an empty phone. One member with a blank phone therefore
 * takes down the export for everybody in it, which is exactly what happened to the
 * Pokémon Center batch: two profiles, one blank phone, nothing imported.
 *
 * Established by bisecting the failing file against Valor's own store. Everything else
 * suspected first turned out to be fine and is deliberately NOT normalized here --
 * punctuated phones ("330-607-9000") and ZIP+4 ("15001-2908") both import, and 173 and
 * 2 live profiles respectively carry them.
 *
 * VALOR gets "0", which it reads as "generate one at checkout" -- the honest way to say
 * we don't have one. See BOT_SENTINEL_PHONE.
 *
 * EVERY OTHER BOT would take "0" as the number itself, so there a missing phone becomes a
 * generated one, drawn exactly as the form's die draws it: a real area code for the
 * shipping state and an exchange that can be assigned. A stored "0" counts as missing
 * too -- it is an instruction for a bot that will never read it. Which retailer is which
 * is declared in sites.ts; see botGeneratesPhone.
 *
 * Walmart gets a generated number as well, and it is a placeholder, not a fix: Walmart
 * calls or texts the number, so a made-up one reaches nobody. Only a profile saved before
 * `siteRequiresPhone` existed can arrive here without one, and the admin roster already
 * counts those as missing.
 *
 * Seeded by the profile id rather than drawn fresh, so the number holds still: a profile
 * exports with the same phone every time, and two exports of the same data are the same
 * file. Exported for the Shikari export, which must hand a profile the SAME number this
 * file does -- otherwise one profile's phone would depend on which export loaded it.
 */
export function exportPhone(
  profile: Pick<ExportableProfile, "id" | "siteKey" | "phone" | "shipState">,
): string {
  if (siteBotGeneratesPhone(profile.siteKey)) return profile.phone?.trim() || BOT_SENTINEL_PHONE;
  return dialablePhone(profile);
}

/**
 * The number itself, never Valor's "0": the stored one, or the generated one above. What
 * exportPhone gives off Valor -- and what a file for a bot that ISN'T Valor needs on every
 * retailer, Pokémon Center included. See shikari.ts.
 */
export function dialablePhone(
  profile: Pick<ExportableProfile, "id" | "phone" | "shipState">,
): string {
  const stored = profile.phone?.trim() ?? "";
  if (stored && stored !== BOT_SENTINEL_PHONE) return stored;
  return randomPhone(profile.shipState, seededRandom(profile.id));
}

/**
 * An address as every bot but AYCD takes one: first and last name apart, and the state and
 * country as their two-letter codes.
 */
export type CodedAddress = {
  firstName: string;
  lastName: string;
  line1: string;
  line2: string;
  postCode: string;
  city: string;
  country: string;
  state: string;
};

/** Where a profile ships and where it bills, the billing written out even when it's the same. */
export function codedAddresses(profile: ExportableProfile): {
  shipping: CodedAddress;
  billing: CodedAddress;
} {
  const shipping: CodedAddress = {
    firstName: profile.firstName,
    lastName: profile.lastName,
    line1: profile.shipLine1,
    line2: profile.shipLine2 ?? "",
    postCode: profile.shipPostalCode,
    city: profile.shipCity,
    country: countryCode(profile.shipCountry) || "US",
    state: stateCode(profile.shipState),
  };
  if (profile.sameBillingAndShipping) return { shipping, billing: shipping };
  return {
    shipping,
    billing: {
      firstName: profile.billFirstName ?? profile.firstName,
      lastName: profile.billLastName ?? profile.lastName,
      line1: profile.billLine1 ?? "",
      line2: profile.billLine2 ?? "",
      postCode: profile.billPostalCode ?? "",
      city: profile.billCity ?? "",
      country: countryCode(profile.billCountry ?? "") || "US",
      state: stateCode(profile.billState ?? ""),
    },
  };
}

export function toAycdProfile(profile: ExportableProfile): AycdProfile {
  const shippingName = `${profile.firstName} ${profile.lastName}`.trim();
  const phone = exportPhone(profile);

  const shippingAddress = address({
    name: shippingName,
    email: profile.email,
    phone,
    line1: profile.shipLine1,
    line2: profile.shipLine2 ?? "",
    city: profile.shipCity,
    state: profile.shipState,
    postCode: profile.shipPostalCode,
    country: profile.shipCountry,
  });

  // When billing matches shipping, AYCD writes the same object twice rather than
  // omitting one, so the export mirrors that rather than emitting nulls a bot would
  // have to interpret.
  const billingAddress = profile.sameBillingAndShipping
    ? shippingAddress
    : address({
        name: `${profile.billFirstName ?? profile.firstName} ${
          profile.billLastName ?? profile.lastName
        }`.trim(),
        email: profile.email,
        phone,
        line1: profile.billLine1 ?? "",
        line2: profile.billLine2 ?? "",
        city: profile.billCity ?? "",
        state: profile.billState ?? "",
        postCode: profile.billPostalCode ?? "",
        country: profile.billCountry ?? "US",
      });

  return {
    name: profile.name,
    notes: "",
    billingAddress,
    shippingAddress,
    paymentDetails: {
      // Verified equal to the shipping name on all 269 real profiles.
      nameOnCard: shippingName,
      cardType: toAycdCardType(profile.cardBrand as CardBrand),
      cardNumber: profile.cardNumber,
      cardExpMonth: profile.cardExpMonth,
      cardExpYear: profile.cardExpYear,
      cardCvv: profile.cardCvv,
    },
    sameBillingAndShippingAddress: profile.sameBillingAndShipping,
    onlyCheckoutOnce: profile.onlyCheckoutOnce,
    matchNameOnCardAndAddress: profile.matchNameOnCardAndAddress,
  };
}

/**
 * `<username>:<password>` per line, the format the bots take for accounts -- or with
 * whichever separator the bot loading the file reads instead, `:::` or `;`. See
 * account-format.ts.
 *
 * A THIRD FIELD IS APPENDED when the account carries a card security code, giving
 * `<username>:<password>:<cvv>`, with the same separator. Only a login-only retailer has
 * one -- Costco did, while its orders were placed by hand and the site prompted for the code
 * on an already-saved card -- and nothing loads that file into a bot, so the extra column
 * costs no compatibility.
 *
 * Every other retailer's file keeps exactly two fields. That matters: a bot splitting on
 * its separator and reading `parts[1]` as the password is unaffected, and a trailing empty
 * field (`email:password:`) would look like a credential that failed to decrypt -- which is
 * why an absent code omits the separator rather than emitting it bare.
 */
export function toAccountList(
  accounts: { email: string; password: string; cvv?: string | null }[],
  format: AccountFormat = DEFAULT_ACCOUNT_FORMAT,
): string {
  const separator = ACCOUNT_FORMATS[format];
  return accounts
    .map((a) => (a.cvv ? [a.email, a.password, a.cvv] : [a.email, a.password]).join(separator))
    .join("\n");
}
