import { codedAddresses, dialablePhone, type ExportableProfile } from "@/lib/vault/aycd";
import { normalizeExpiry, normalizePan } from "@/lib/vault/card";
import { csvCell, hiddenPhone } from "@/lib/vault/hidden";

/**
 * Shikari's profile CSV, for a Marketplace seller who runs Shikari. (The operator's Shikari
 * export is another thing: it edits a whole instance's backup, in lib/shikari.)
 *
 * The columns are the ones Shikari exported when the vault was first filled
 * (scripts/import-vault.ts), and the way each is written was read off six more files in the
 * same layout on 2026-12-15:
 *
 *   - 23 columns, comma-separated; "\r\n" after every line, the last included; no BOM.
 *   - The two-letter state, country "US", and the phone as ten bare digits.
 *   - The expiry month with NO leading zero -- "9", "11" -- and the year in full.
 *   - First and last names in columns of their own.
 *   - Billing always written out, even when it is the shipping address: none of the six leaves
 *     it blank. Shikari's own export does then; written out, it can't be taken for missing.
 *
 * WHAT THOSE FILES COULDN'T SAY. None of their values held a comma, so quoting one follows
 * Python's csv module, which is what Shikari is written in. And there is no column for "check
 * out once": AYCD's file and Valor's both say it, and this one can't.
 *
 * A missing phone, or Valor's "0", goes out as a generated number on EVERY retailer: Shikari
 * would take "0" as the number itself. See dialablePhone.
 *
 * Pure, like aycd.ts: it takes already-decrypted values and returns text.
 */

export const SHIKARI_HEADER = [
  "profile_name",
  "first_name",
  "last_name",
  "email",
  "phone_num",
  "cc_number",
  "cc_exp_month",
  "cc_exp_year",
  "cc_cvv",
  "shipping_street",
  "shipping_street_2",
  "shipping_city",
  "shipping_state",
  "shipping_zip_code",
  "shipping_country",
  "billing_first_name",
  "billing_last_name",
  "billing_street",
  "billing_street_2",
  "billing_city",
  "billing_state",
  "billing_zip_code",
  "billing_country",
] as const;

export type ShikariColumn = (typeof SHIKARI_HEADER)[number];

/** One profile as Shikari's columns. */
export function toShikariRow(profile: ExportableProfile): Record<ShikariColumn, string> {
  const { shipping, billing } = codedAddresses(profile);
  const expiry = normalizeExpiry(profile.cardExpMonth, profile.cardExpYear);
  return {
    profile_name: profile.name,
    first_name: shipping.firstName,
    last_name: shipping.lastName,
    email: profile.email,
    phone_num: hiddenPhone(dialablePhone(profile)),
    cc_number: normalizePan(profile.cardNumber),
    cc_exp_month: expiry.month.replace(/^0/, ""),
    cc_exp_year: expiry.year,
    cc_cvv: profile.cardCvv,
    shipping_street: shipping.line1,
    shipping_street_2: shipping.line2,
    shipping_city: shipping.city,
    shipping_state: shipping.state,
    shipping_zip_code: shipping.postCode,
    shipping_country: shipping.country,
    billing_first_name: billing.firstName,
    billing_last_name: billing.lastName,
    billing_street: billing.line1,
    billing_street_2: billing.line2,
    billing_city: billing.city,
    billing_state: billing.state,
    billing_zip_code: billing.postCode,
    billing_country: billing.country,
  };
}

/**
 * A value as the file holds it, never starting with a character a spreadsheet takes for a
 * formula: one member typed it, and another may well open this in Excel. No name, street or
 * email starts with one.
 */
function cell(value: string): string {
  return csvCell(value.replace(/^[=+\-@\s]+/, ""));
}

/** The whole file: Shikari's header, then one line per profile. */
export function toShikariCsv(profiles: ExportableProfile[]): string {
  const lines = profiles.map((profile) => {
    const row = toShikariRow(profile);
    return SHIKARI_HEADER.map((column) => cell(row[column])).join(",");
  });
  return [SHIKARI_HEADER.join(","), ...lines].map((line) => `${line}\r\n`).join("");
}
