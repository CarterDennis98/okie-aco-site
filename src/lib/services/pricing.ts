/**
 * What a generation request costs: three services priced per email, and the team's specials.
 *
 *   iCloud HMEs                 per address made (the team makes them on the member's iCloud)
 *   Target accounts             per account, on the HMEs or on the member's own list
 *   Pokémon Center sign-ups     per address signed up to the newsletter
 *
 * One email count drives every line: a request is N addresses, and each service asked for is
 * done to all N. With the team making HMEs, N is how many to make; with the member's own list,
 * it's how many addresses the list holds.
 *
 * SPECIALS are the team's deals (GenSpecial): when a request includes every service a special
 * names and at least its minimum emails, its price comes down -- to a bundle price, by a
 * percent, or by an amount. The cheapest one that applies is used, and one that would raise
 * the price never applies. The request keeps the quote it was submitted with.
 *
 * Pure, and free of server code: the form shows the running total with exactly the arithmetic
 * the action stores.
 */

export type GenSource = "HME" | "OWN";

export type GenPrices = {
  hmeCents: number;
  targetCents: number;
  pkcCents: number;
  /** Most emails one request can ask for. */
  maxEmails: number;
};

/** Carter's prices, 2026-12-03: 50¢, 50¢ and 25¢, up to 750 emails (iCloud's cap per account). */
export const DEFAULT_PRICES: GenPrices = {
  hmeCents: 50,
  targetCents: 50,
  pkcCents: 25,
  maxEmails: 750,
};

/** A typo guard on the pricing form, not a business rule: $100 per unit. */
export const MAX_UNIT_CENTS = 10_000;
/** Likewise for the email cap. */
export const MAX_EMAILS_CEILING = 5_000;

export type GenSelection = {
  source: GenSource;
  emailCount: number;
  target: boolean;
  pkc: boolean;
};

export type SpecialKind = "BUNDLE_PRICE" | "PERCENT_OFF" | "AMOUNT_OFF";

export type GenSpecialRule = {
  id: string;
  name: string;
  requiresHme: boolean;
  requiresTarget: boolean;
  requiresPkc: boolean;
  minEmails: number;
  kind: SpecialKind;
  /** Cents for BUNDLE_PRICE and AMOUNT_OFF; a whole percent for PERCENT_OFF. */
  value: number;
  active: boolean;
};

export type ServiceKey = "hme" | "target" | "pkc";

export const SERVICE_LABELS: Record<ServiceKey, string> = {
  hme: "iCloud HMEs",
  target: "Target accounts",
  pkc: "Pokémon Center sign-ups",
};

/** The singular, for "per ___". */
export const SERVICE_UNITS: Record<ServiceKey, string> = {
  hme: "email",
  target: "account",
  pkc: "sign-up",
};

export type QuoteLine = {
  key: ServiceKey;
  label: string;
  qty: number;
  unitCents: number;
  cents: number;
};

export type Quote = {
  lines: QuoteLine[];
  subtotalCents: number;
  special: { id: string; name: string; discountCents: number } | null;
  totalCents: number;
};

/** The services a selection asks for, in the order every list shows them. */
export function servicesOf(selection: Pick<GenSelection, "source" | "target" | "pkc">): ServiceKey[] {
  const keys: ServiceKey[] = [];
  if (selection.source === "HME") keys.push("hme");
  if (selection.target) keys.push("target");
  if (selection.pkc) keys.push("pkc");
  return keys;
}

/** Whether a special's conditions hold for this selection. Inactive ones never do. */
export function specialApplies(rule: GenSpecialRule, selection: GenSelection): boolean {
  if (!rule.active) return false;
  if (selection.emailCount < Math.max(1, rule.minEmails)) return false;
  if (rule.requiresHme && selection.source !== "HME") return false;
  if (rule.requiresTarget && !selection.target) return false;
  if (rule.requiresPkc && !selection.pkc) return false;
  return true;
}

/** What a special takes off this subtotal: never negative, never more than the subtotal. */
export function specialDiscount(rule: GenSpecialRule, subtotalCents: number): number {
  let off: number;
  switch (rule.kind) {
    case "BUNDLE_PRICE":
      off = subtotalCents - rule.value;
      break;
    case "PERCENT_OFF":
      // Rounded in the member's favour, like the OG discount.
      off = Math.round((subtotalCents * Math.min(100, Math.max(0, rule.value))) / 100);
      break;
    case "AMOUNT_OFF":
      off = rule.value;
      break;
  }
  return Math.min(subtotalCents, Math.max(0, off));
}

export function quote(
  selection: GenSelection,
  prices: GenPrices,
  specials: readonly GenSpecialRule[] = [],
): Quote {
  const qty = Math.max(0, Math.floor(selection.emailCount));
  const unit: Record<ServiceKey, number> = {
    hme: prices.hmeCents,
    target: prices.targetCents,
    pkc: prices.pkcCents,
  };
  const lines: QuoteLine[] =
    qty === 0
      ? []
      : servicesOf(selection).map((key) => ({
          key,
          label: SERVICE_LABELS[key],
          qty,
          unitCents: unit[key],
          cents: qty * unit[key],
        }));
  const subtotalCents = lines.reduce((sum, line) => sum + line.cents, 0);

  let special: Quote["special"] = null;
  if (subtotalCents > 0) {
    for (const rule of specials) {
      if (!specialApplies(rule, { ...selection, emailCount: qty })) continue;
      const discountCents = specialDiscount(rule, subtotalCents);
      if (discountCents <= 0) continue;
      // The cheapest wins; on a tie, the first listed.
      if (!special || discountCents > special.discountCents) {
        special = { id: rule.id, name: rule.name, discountCents };
      }
    }
  }

  return {
    lines,
    subtotalCents,
    special,
    totalCents: subtotalCents - (special?.discountCents ?? 0),
  };
}

// ---------------------------------------------------------------------------------------------
// Premium Bandai accounts

/**
 * Premium Bandai accounts, which peacemaker makes on email accounts he provides (auth/staff.ts
 * BANDAI_GEN_ID): $1 an account, or 85¢ an account for the whole request from 20 up -- so 19
 * cost $19.00 and 20 cost $17.00. Carter, 2026-12-18.
 *
 * Fixed here rather than on the pricing form, which is the Services team's: a change is a
 * deploy. Specials don't apply. The cap is a typo guard, not a business rule.
 */
export const BANDAI_PRICES = {
  unitCents: 100,
  bulkUnitCents: 85,
  bulkFrom: 20,
  maxAccounts: 200,
} as const;

export const BANDAI_LABEL = "Premium Bandai accounts";

export type BandaiQuote = {
  count: number;
  /** BANDAI_PRICES.unitCents, or bulkUnitCents from bulkFrom up. */
  unitCents: number;
  totalCents: number;
  bulk: boolean;
};

export function bandaiQuote(count: number): BandaiQuote {
  const qty = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  const bulk = qty >= BANDAI_PRICES.bulkFrom;
  const unitCents = bulk ? BANDAI_PRICES.bulkUnitCents : BANDAI_PRICES.unitCents;
  return { count: qty, unitCents, totalCents: qty * unitCents, bulk };
}

/** "HMEs + Target accounts + PKC sign-ups" -- what a special asks for. */
export function specialServicesLabel(
  rule: Pick<GenSpecialRule, "requiresHme" | "requiresTarget" | "requiresPkc">,
): string {
  const parts: string[] = [];
  if (rule.requiresHme) parts.push("HMEs");
  if (rule.requiresTarget) parts.push("Target accounts");
  if (rule.requiresPkc) parts.push("PKC sign-ups");
  return parts.length ? parts.join(" + ") : "Any services";
}

/** "$700 for the lot", "20% off", "$50 off". */
export function specialRewardLabel(rule: Pick<GenSpecialRule, "kind" | "value">): string {
  const dollars = (cents: number) =>
    cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
  switch (rule.kind) {
    case "BUNDLE_PRICE":
      return `${dollars(rule.value)} for the lot`;
    case "PERCENT_OFF":
      return `${rule.value}% off`;
    case "AMOUNT_OFF":
      return `${dollars(rule.value)} off`;
  }
}

/** "HMEs + Target accounts + PKC sign-ups, 750+ emails: $700 for the lot" */
export function describeSpecial(rule: GenSpecialRule): string {
  const min = Math.max(1, rule.minEmails);
  return `${specialServicesLabel(rule)}, ${min}+ email${min === 1 ? "" : "s"}: ${specialRewardLabel(rule)}`;
}
