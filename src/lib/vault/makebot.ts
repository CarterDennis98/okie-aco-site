import { countryCode, exportPhone, stateCode, type ExportableProfile } from "@/lib/vault/aycd";
import { normalizeExpiry, normalizePan } from "@/lib/vault/card";
import { isKnownImapHost } from "@/lib/vault/email-providers";
import { hiddenPhone } from "@/lib/vault/hidden";

/**
 * Makebot's files -- what Topps's bot loads: a profile CSV, and its mailboxes one line each.
 *
 * Read off a profile file CrispHeinz's Makebot exported (2026-12-15), so the column names are
 * its own:
 *
 *   - 15 columns, comma-separated; "\n" after every line, the last included; no BOM.
 *   - ONE address. There are no billing columns, so a profile that bills elsewhere goes out with
 *     its shipping address alone.
 *   - The country as its two-letter code, the phone as digits only, and the expiry as two digits
 *     each way: "10" and "30".
 *   - Nothing quoted.
 *
 * WHAT THAT FILE COULDN'T SAY. Its one profile was in Japan, so how Makebot writes a US state
 * is a guess: the two-letter code, to go with the country's. Nor did any value hold a comma, so
 * whether a quoted one is read is unknown too, and every value is kept clear of needing quotes
 * instead: "1 Main St, Apt 2" goes out as "1 Main St Apt 2".
 *
 * Makebot reports an order by its profile's name, which is how a checkout is matched back to a
 * member, so `profileName` has to be the site's own name for it.
 *
 * Pure, like aycd.ts: it takes already-decrypted values and returns text.
 */

export const MAKEBOT_HEADER = [
  "profileName",
  "firstName",
  "lastName",
  "email",
  "address1",
  "address2",
  "city",
  "state",
  "zipcode",
  "country",
  "phoneNumber",
  "ccNumber",
  "ccMonth",
  "ccYear",
  "cvv",
] as const;

export type MakebotColumn = (typeof MAKEBOT_HEADER)[number];

/** One profile as Makebot's columns. */
export function toMakebotRow(profile: ExportableProfile): Record<MakebotColumn, string> {
  const expiry = normalizeExpiry(profile.cardExpMonth, profile.cardExpYear);
  return {
    profileName: profile.name,
    firstName: profile.firstName,
    lastName: profile.lastName,
    // The login's own address: Topps wants the order's email to be the account's.
    email: profile.email,
    address1: profile.shipLine1,
    address2: profile.shipLine2 ?? "",
    city: profile.shipCity,
    state: stateCode(profile.shipState),
    zipcode: profile.shipPostalCode,
    country: countryCode(profile.shipCountry) || "US",
    // The same number the AYCD file gives this profile -- generated, where it has none.
    phoneNumber: hiddenPhone(exportPhone(profile)),
    ccNumber: normalizePan(profile.cardNumber),
    ccMonth: expiry.month,
    ccYear: expiry.year.slice(-2),
    cvv: profile.cardCvv,
  };
}

/** A value with nothing in it that a CSV would have to quote: commas, quotes and line breaks are spaces. */
function cell(value: string): string {
  return value
    .replace(/[",\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The whole profile file: Makebot's header, then one line per profile. */
export function toMakebotCsv(profiles: ExportableProfile[]): string {
  const lines = profiles.map((profile) => {
    const row = toMakebotRow(profile);
    return MAKEBOT_HEADER.map((column) => cell(row[column])).join(",");
  });
  return [MAKEBOT_HEADER.join(","), ...lines].map((line) => `${line}\n`).join("");
}

export type MakebotMailbox = { host: string; port: number; email: string; password: string };

/**
 * The mailboxes, as Makebot takes each one: "imap.gmail.com:993:someone@gmail.com:password".
 *
 * Google, Yahoo and AOL show an app password in spaced groups of four that are no part of it,
 * and members save it as it was shown, so those spaces are dropped. A password on a member's own
 * mail server is theirs to choose, and is left alone.
 */
export function toMakebotMailboxes(mailboxes: MakebotMailbox[]): string {
  return mailboxes
    .map(({ host, port, email, password }) => {
      const secret = isKnownImapHost(host) ? password.replace(/\s+/g, "") : password;
      return `${[host, port, email, secret].join(":")}\n`;
    })
    .join("");
}
