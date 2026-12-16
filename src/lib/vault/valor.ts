import { newValorProfile, type ValorProfile, type VaultAddress } from "@/lib/valor/format";
import {
  codedAddresses,
  exportPhone,
  type CodedAddress,
  type ExportableProfile,
} from "@/lib/vault/aycd";
import { normalizeExpiry, normalizePan } from "@/lib/vault/card";

/**
 * Valor's own PROFILE file: what it writes when profiles are exported from it. valor-import.ts
 * reads one that a member uploads; this writes one, for a Marketplace seller who runs Valor.
 * (The operator's Valor export is another thing: it edits a whole instance's backup, in
 * lib/valor.)
 *
 * Read off 81 profiles the operator exported from Valor (2026-12-05):
 *
 *   - ONE OBJECT, keyed by each profile's id -- a v4 UUID, which the profile repeats. Not a list.
 *   - Each profile as Valor's backups hold it (newValorProfile), and `selected` after it: whether
 *     its row is ticked in Valor.
 *   - On one line, with no newline at the end.
 *
 * Members' files carry an `emailPassword` besides. It is the mailbox's, which is never read in
 * (see valor-import.ts) and never written here; the operator's newer file has no such field.
 *
 * Pure, like aycd.ts: it takes already-decrypted values and returns text.
 */

export type ValorFileProfile = ValorProfile & { selected: boolean };

const valorSide = (address: CodedAddress): VaultAddress => ({
  firstName: address.firstName,
  lastName: address.lastName,
  street: address.line1,
  street2: address.line2,
  city: address.city,
  state: address.state,
  zip: address.postCode,
  country: address.country,
});

/**
 * One profile as Valor's file holds it, under its own id, which is a v4 UUID here too.
 *
 * The phone is the one the AYCD file gives it, so a missing one is "0" on Pokémon Center --
 * Valor's "make one up at checkout" -- and a generated number elsewhere. Never blank: Valor
 * refuses the whole file over one profile without a phone (exportPhone).
 */
export function toValorFileProfile(profile: ExportableProfile): ValorFileProfile {
  const { shipping, billing } = codedAddresses(profile);
  const expiry = normalizeExpiry(profile.cardExpMonth, profile.cardExpYear);
  return {
    ...newValorProfile(
      {
        name: profile.name,
        email: profile.email,
        phone: exportPhone(profile),
        shipping: valorSide(shipping),
        billing: profile.sameBillingAndShipping ? null : valorSide(billing),
        card: {
          number: normalizePan(profile.cardNumber),
          expMonth: expiry.month,
          expYear: expiry.year,
          cvv: profile.cardCvv,
        },
        onlyCheckoutOnce: profile.onlyCheckoutOnce,
      },
      profile.id,
    ),
    selected: false,
  };
}

/** The whole file. */
export function toValorFile(profiles: ExportableProfile[]): string {
  return JSON.stringify(
    Object.fromEntries(profiles.map((profile) => [profile.id, toValorFileProfile(profile)])),
  );
}
