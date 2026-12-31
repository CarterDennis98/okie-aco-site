import "server-only";

import { z } from "zod";
import { prisma } from "@/db/client";
import { siteBillsToCanada, siteStyle } from "@/lib/sites";
import { addressTitle } from "@/lib/vault/address-book";
import { billsToCanada } from "@/lib/vault/canada";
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
 *
 * The copy records where it came from (sourceProfileId, or sourceAddressId and sourceCardId), so
 * the buyer's later edits to it can follow it onto the claim -- see claim-refresh.ts.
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
  /** Where it came from: the profile, or the address and the card. Null for the other kind. */
  sourceProfileId: string | null;
  sourceAddressId: string | null;
  sourceCardId: string | null;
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

type CardKey = "cardBrand" | "cardLast4" | "cardExpMonth" | "cardExpYear" | "cardNumberEnc" | "cardCvvEnc";

/** The card as a claim copies it, re-encrypted for the claim. */
export type CheckoutCard = Pick<CheckoutSnapshot, CardKey>;

/** Everything a claim copies but the card: who, where, which source, and the label. */
export type CheckoutDetails = Omit<CheckoutSnapshot, CardKey>;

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

type CardRow = { cardBrand: string; cardLast4: string; cardExpMonth: string; cardExpYear: string } & CardEnvelopes;

/** A source as it stands: its details, and its card still sealed for where it lives. */
type Found = {
  details: CheckoutDetails;
  card: CardRow;
  from: "vault_profile" | "saved_card";
  /** Said when its card can't go on a claim. */
  expired: string;
  unreadable: string;
};

async function findSource(discordUserId: string, source: CheckoutSource): Promise<Found | { error: string }> {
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
    if (!profile) return { error: "That profile isn't yours, or was deleted. Reload the page." };
    return {
      details: {
        ...addressColumns(profile),
        sourceKind: "profile",
        sourceLabel: `${siteStyle(profile.siteKey).label} · ${profile.name}`,
        sourceProfileId: source.profileId,
        sourceAddressId: null,
        sourceCardId: null,
        email: profile.account.email,
      },
      card: profile,
      from: "vault_profile",
      expired: `The card on ${profile.name} has expired. Update it, or pick another.`,
      unreadable: "That profile's card couldn't be read. Re-enter it on the profile, or pick another.",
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
    return { error: "That address or card isn't in your address book any more. Reload the page." };
  }
  return {
    details: {
      ...addressColumns(address),
      sourceKind: "address_book",
      sourceLabel: `${addressTitle(address)} · ${card.label ?? maskedLabel(card.cardBrand, card.cardLast4)}`,
      sourceProfileId: null,
      sourceAddressId: source.addressId,
      sourceCardId: source.cardId,
      email: null,
    },
    card,
    from: "saved_card",
    expired: "That card has expired. Update it in your address book, or pick another.",
    unreadable: "That card couldn't be read. Re-enter it in your address book.",
  };
}

/**
 * Whether a win on this retailer can be checked out with these details. Not where the card bills
 * to Canada and the retailer takes only US billing: a Topps profile, picked for a win elsewhere.
 */
export function retailerTakes(
  siteKey: string,
  details: Pick<CheckoutDetails, "sameBillingAndShipping" | "billCountry">,
): boolean {
  return !billsToCanada(details) || siteBillsToCanada(siteKey);
}

/** What the buyer is told where it doesn't. */
export function billingRefusal(siteKey: string): string {
  return `The card on that profile bills to Canada, and ${siteStyle(siteKey).label} needs a US billing address. Pick another.`;
}

export type SnapshotResult = { ok: true; snapshot: CheckoutSnapshot } | { ok: false; error: string };

/** Everything a claim copies, for claiming or changing what it checks out with. */
export async function checkoutSnapshot(discordUserId: string, source: CheckoutSource): Promise<SnapshotResult> {
  const found = await findSource(discordUserId, source);
  if ("error" in found) return { ok: false, error: found.error };
  if (isExpired(found.card.cardExpMonth, found.card.cardExpYear)) return { ok: false, error: found.expired };
  const sealed = reseal(found.card, found.from);
  if (!sealed) return { ok: false, error: found.unreadable };
  return {
    ok: true,
    snapshot: {
      ...found.details,
      cardBrand: found.card.cardBrand,
      cardLast4: found.card.cardLast4,
      cardExpMonth: found.card.cardExpMonth,
      cardExpYear: found.card.cardExpYear,
      ...sealed,
    },
  };
}

export type DetailsResult = { ok: true; details: CheckoutDetails } | { ok: false; error: string };

/**
 * Everything but the card, for a claim whose card is already erased or can't be replaced: an
 * edit carried over still brings its new name, phone and addresses. Nothing is decrypted.
 */
export async function checkoutDetails(discordUserId: string, source: CheckoutSource): Promise<DetailsResult> {
  const found = await findSource(discordUserId, source);
  if ("error" in found) return { ok: false, error: found.error };
  return { ok: true, details: found.details };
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
