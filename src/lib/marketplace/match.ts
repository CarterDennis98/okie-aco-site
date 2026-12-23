import { normalizeOrderNumber, type OrderEmail } from "@/lib/marketplace/order-emails";

/**
 * Which claim each order email is about.
 *
 * A claim with an order number is easy: its emails carry the number. The hard one is the first
 * email -- the confirmation that tells us the number -- and it is matched, most certain first:
 *
 *   1. ACCOUNT. The listing names the account that won (`accountEmail`), and the email was
 *      sent to it. Exact, and the only way to tell apart two wins going to the same buyer.
 *   2. ADDRESS. The email shows the buyer's last name and ZIP code -- confirmations print the
 *      ship-to. Claims that share a buyer, product and address are interchangeable (it makes no
 *      difference to anyone which of two identical orders is "the first one"), so an email
 *      that fits only such a group goes to its oldest claim still waiting for one. An email
 *      that fits claims that are NOT interchangeable is left alone, and both are told why.
 *
 * An order on a FINISHED claim, delivered or cancelled, is never a new order: a late email about
 * one is left alone, rather than given to the same buyer's next win or, when the win was
 * relisted, to its next buyer.
 *
 * Nothing here moves a claim backwards or replaces an order number someone typed -- that's for
 * the caller (tracking.ts), which also writes the result. Pure, so every rule above has a test.
 */

export type MatchableClaim = {
  id: string;
  buyerId: string;
  siteKey: string;
  listingName: string;
  status: "CLAIMED" | "ORDERED" | "SHIPPED" | "DELIVERED";
  createdAt: Date;
  orderNumber: string | null;
  trackingNumber: string | null;
  accountEmail: string | null;
  lastName: string;
  shipLine1: string;
  shipPostalCode: string;
};

/** What's known of the order on a delivered or cancelled claim, to know its late emails by. */
export type FinishedClaim = Pick<
  MatchableClaim,
  "siteKey" | "orderNumber" | "trackingNumber" | "accountEmail"
>;

export type EmailMatch = {
  claimId: string;
  email: OrderEmail;
  by: "order" | "tracking" | "account" | "address";
  /** The order number this match gives a claim that had none. */
  orderNumber: string | null;
};

export type MatchResult = {
  matches: EmailMatch[];
  /** Why a claim couldn't be settled from its email, for the claim page. */
  notes: Map<string, string>;
};

/** An order placed a little before the claim was recorded is still this claim's. */
const CLOCK_SLACK_MS = 10 * 60_000;

function zip5(value: string): string {
  return value.replace(/\D/g, "").slice(0, 5);
}

/**
 * The house number, from a first line as typed or jigged: "10621 NW 40th Ter", "10621B Northwest
 * 40 Terr" and "Kgu 10621m Northwest 40th Terrace" all give 10621.
 */
function houseNumber(line1: string): string | null {
  return /^\s*(?:[a-z]{1,4}\.?\s+)?(\d+)/i.exec(line1)?.[1] ?? null;
}

/** The number on its own, not part of a longer one -- letters may touch it: "10621b", "73099-3398". */
function hasNumber(haystack: string, digits: string): boolean {
  return new RegExp(`(?<!\\d)${digits}(?!\\d)`).test(haystack);
}

/** The ship-to printed in the email: last name and ZIP, and the house number when there is one. */
function addressFits(claim: MatchableClaim, email: OrderEmail): boolean {
  const last = claim.lastName.trim().toLowerCase();
  const zip = zip5(claim.shipPostalCode);
  if (last.length < 2 || zip.length !== 5) return false;
  if (!email.haystack.includes(last) || !hasNumber(email.haystack, zip)) return false;
  const house = houseNumber(claim.shipLine1);
  return house === null || hasNumber(email.haystack, house);
}

/** Claims that are the same order in every way that matters: whose is it, what, and where to. */
function sameOrderKey(claim: MatchableClaim): string {
  return [
    claim.buyerId,
    claim.siteKey,
    claim.listingName.trim().toLowerCase(),
    claim.lastName.trim().toLowerCase(),
    zip5(claim.shipPostalCode),
    claim.shipLine1.trim().toLowerCase().replace(/\s+/g, " "),
  ].join("|");
}

const byAge = (a: MatchableClaim, b: MatchableClaim) =>
  a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);

/** The numbers as emails have them, to compare with. */
const keysOf = (claim: Pick<MatchableClaim, "orderNumber" | "trackingNumber">) => ({
  orderKey: claim.orderNumber ? normalizeOrderNumber(claim.orderNumber) : null,
  trackingKey: claim.trackingNumber ? claim.trackingNumber.replace(/\s+/g, "").toUpperCase() : null,
});

export function matchOrderEmails(
  emails: OrderEmail[],
  claims: MatchableClaim[],
  finished: FinishedClaim[] = [],
): MatchResult {
  // Copies, so a number learned from one email matches the next one in the same pass.
  const state = claims.map((claim) => ({ ...claim, ...keysOf(claim) }));
  const past = finished.map((claim) => ({ ...claim, ...keysOf(claim) }));
  const accounts = new Set(state.map((c) => c.accountEmail?.toLowerCase()).filter(Boolean));
  const matches: EmailMatch[] = [];
  const notes = new Map<string, string>();
  const matched = new Set<string>();

  const sorted = [...emails].sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const email of sorted) {
    const sameSite = state.filter((c) => c.siteKey === email.siteKey);

    // 1. Its order number, or its tracking number, is already on a claim.
    const byOrder = sameSite.filter((c) => c.orderKey && email.orderNumbers.includes(c.orderKey));
    const byTracking =
      byOrder.length === 0
        ? sameSite.filter((c) => c.trackingKey && email.tracking.some((t) => t.number === c.trackingKey))
        : [];
    const known = byOrder.length ? byOrder : byTracking;
    if (known.length === 1) {
      matches.push({ claimId: known[0].id, email, by: byOrder.length ? "order" : "tracking", orderNumber: null });
      matched.add(known[0].id);
      continue;
    }
    if (known.length > 1) {
      for (const claim of known) {
        notes.set(claim.id, `Another claim has the same ${byOrder.length ? "order" : "tracking"} number — fix the one that's wrong.`);
      }
      continue;
    }

    // A finished claim's order, by either number.
    const samePast = past.filter((c) => c.siteKey === email.siteKey);
    const isPast = samePast.some(
      (c) =>
        (c.orderKey && email.orderNumbers.includes(c.orderKey)) ||
        (c.trackingKey && email.tracking.some((t) => t.number === c.trackingKey)),
    );
    if (isPast) continue;

    // 2. A new order: only an email naming exactly one order can give a claim its number.
    if (email.orderNumbers.length !== 1) continue;
    const [orderNumber] = email.orderNumbers;
    const waiting = sameSite
      .filter((c) => !c.orderKey && c.status !== "DELIVERED")
      .filter((c) => email.at.getTime() >= c.createdAt.getTime() - CLOCK_SLACK_MS);

    const recipients = new Set(email.recipients);
    const byAccount = waiting.filter((c) => c.accountEmail && recipients.has(c.accountEmail.toLowerCase()));
    let chosen: (typeof state)[number] | null = null;
    let by: EmailMatch["by"] = "account";
    if (byAccount.length === 1) {
      chosen = byAccount[0];
    } else if (byAccount.length > 1) {
      for (const claim of byAccount) notes.set(claim.id, "Two claims list the same winning account — check which order is whose.");
      continue;
    } else if (email.recipients.some((address) => accounts.has(address))) {
      // Sent to a winning account that's on some claim, just not one waiting for an order:
      // it's that claim's business, and no other's.
      continue;
    } else if (samePast.some((c) => !c.orderKey && c.accountEmail && recipients.has(c.accountEmail.toLowerCase()))) {
      // The same for a finished claim whose order number was never known. One whose number is
      // known has been told apart by it above: this is another order on that account.
      continue;
    } else {
      const byAddress = waiting.filter((c) => addressFits(c, email));
      if (byAddress.length === 0) continue;
      const groups = new Set(byAddress.map(sameOrderKey));
      if (groups.size > 1) {
        for (const claim of byAddress) {
          notes.set(
            claim.id,
            `An order email (order ${orderNumber}) could be this claim or another one — add the order number by hand.`,
          );
        }
        continue;
      }
      chosen = [...byAddress].sort(byAge)[0];
      by = "address";
    }

    chosen.orderKey = orderNumber;
    matches.push({ claimId: chosen.id, email, by, orderNumber });
    matched.add(chosen.id);
  }

  for (const id of matched) notes.delete(id);
  return { matches, notes };
}
