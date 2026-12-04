import "server-only";

import { z } from "zod";
import { prisma } from "@/db/client";
import { siteStyle } from "@/lib/sites";
import { addressTitle } from "@/lib/vault/address-book";
import { isExpired, maskedLabel } from "@/lib/vault/card";
import { moveCard, type CardEnvelopes } from "@/lib/vault/card-secrets";

/**
 * What a buyer checks out with, copied onto their claim.
 *
 * Either one of their profiles, whole, or an address and a card from their address book. Read
 * with both predicates -- the id they sent AND their own id from the guard -- so nobody can
 * hand a seller someone else's card by guessing an id. The card is decrypted from where it
 * lives and re-encrypted for the claim (card-secrets.ts) on the server; the number never
 * passes through the page.
 */

export const checkoutSourceInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("profile"), profileId: z.uuid() }).strict(),
  z.object({ kind: z.literal("address_book"), addressId: z.uuid(), cardId: z.uuid() }).strict(),
]);

export type CheckoutSource = z.infer<typeof checkoutSourceInput>;

/** The columns a claim copies, card envelopes re-encrypted for the claim. */
export type CheckoutSnapshot = {
  sourceKind: "profile" | "address_book";
  sourceLabel: string;
  email: string | null;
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
  cardLast4: string;
  cardExpMonth: string;
  cardExpYear: string;
  cardNumberEnc: string;
  cardCvvEnc: string;
};

const ADDRESS_FIELDS = {
  firstName: true,
  lastName: true,
  phone: true,
  shipLine1: true,
  shipLine2: true,
  shipCity: true,
  shipState: true,
  shipPostalCode: true,
  shipCountry: true,
  sameBillingAndShipping: true,
  billFirstName: true,
  billLastName: true,
  billLine1: true,
  billLine2: true,
  billCity: true,
  billState: true,
  billPostalCode: true,
  billCountry: true,
} as const;

const CARD_FIELDS = {
  cardBrand: true,
  cardLast4: true,
  cardExpMonth: true,
  cardExpYear: true,
  cardNumberEnc: true,
  cardCvvEnc: true,
} as const;

export type SnapshotResult = { ok: true; snapshot: CheckoutSnapshot } | { ok: false; error: string };

export async function checkoutSnapshot(discordUserId: string, source: CheckoutSource): Promise<SnapshotResult> {
  if (source.kind === "profile") {
    const profile = await prisma.vaultProfile.findFirst({
      where: { id: source.profileId, discordUserId },
      select: {
        siteKey: true,
        name: true,
        ...ADDRESS_FIELDS,
        ...CARD_FIELDS,
        account: { select: { email: true } },
      },
    });
    if (!profile) return { ok: false, error: "That profile isn't yours, or was deleted. Reload the page." };
    if (isExpired(profile.cardExpMonth, profile.cardExpYear)) {
      return { ok: false, error: `The card on ${profile.name} has expired. Update it, or pick another.` };
    }
    const card = reseal(profile, "vault_profile");
    if (!card) return { ok: false, error: "That profile's card couldn't be read. Re-enter it on the profile, or pick another." };
    return {
      ok: true,
      snapshot: {
        ...addressColumns(profile),
        cardBrand: profile.cardBrand,
        cardLast4: profile.cardLast4,
        cardExpMonth: profile.cardExpMonth,
        cardExpYear: profile.cardExpYear,
        ...card,
        sourceKind: "profile",
        sourceLabel: `${siteStyle(profile.siteKey).label} · ${profile.name}`,
        email: profile.account.email,
      },
    };
  }

  const [address, card] = await Promise.all([
    prisma.savedAddress.findFirst({
      where: { id: source.addressId, discordUserId },
      select: { label: true, ...ADDRESS_FIELDS },
    }),
    prisma.savedCard.findFirst({
      where: { id: source.cardId, discordUserId },
      select: { label: true, ...CARD_FIELDS },
    }),
  ]);
  if (!address || !card) {
    return { ok: false, error: "That address or card isn't in your address book any more. Reload the page." };
  }
  if (isExpired(card.cardExpMonth, card.cardExpYear)) {
    return { ok: false, error: "That card has expired. Update it in your address book, or pick another." };
  }
  const sealed = reseal(card, "saved_card");
  if (!sealed) return { ok: false, error: "That card couldn't be read. Re-enter it in your address book." };
  return {
    ok: true,
    snapshot: {
      ...addressColumns(address),
      cardBrand: card.cardBrand,
      cardLast4: card.cardLast4,
      cardExpMonth: card.cardExpMonth,
      cardExpYear: card.cardExpYear,
      ...sealed,
      sourceKind: "address_book",
      sourceLabel: `${addressTitle(address)} · ${card.label ?? maskedLabel(card.cardBrand, card.cardLast4)}`,
      email: null,
    },
  };
}

type AddressColumns = Pick<
  CheckoutSnapshot,
  | "firstName"
  | "lastName"
  | "phone"
  | "shipLine1"
  | "shipLine2"
  | "shipCity"
  | "shipState"
  | "shipPostalCode"
  | "shipCountry"
  | "sameBillingAndShipping"
  | "billFirstName"
  | "billLastName"
  | "billLine1"
  | "billLine2"
  | "billCity"
  | "billState"
  | "billPostalCode"
  | "billCountry"
>;

/** The name, phone and addresses off a profile or a saved address, and nothing else. */
function addressColumns(row: AddressColumns): AddressColumns {
  return {
    firstName: row.firstName,
    lastName: row.lastName,
    phone: row.phone,
    shipLine1: row.shipLine1,
    shipLine2: row.shipLine2,
    shipCity: row.shipCity,
    shipState: row.shipState,
    shipPostalCode: row.shipPostalCode,
    shipCountry: row.shipCountry,
    sameBillingAndShipping: row.sameBillingAndShipping,
    billFirstName: row.billFirstName,
    billLastName: row.billLastName,
    billLine1: row.billLine1,
    billLine2: row.billLine2,
    billCity: row.billCity,
    billState: row.billState,
    billPostalCode: row.billPostalCode,
    billCountry: row.billCountry,
  };
}

function reseal(card: CardEnvelopes, from: "vault_profile" | "saved_card"): CardEnvelopes | null {
  try {
    return moveCard(card, from, "market_claim");
  } catch {
    return null;
  }
}
