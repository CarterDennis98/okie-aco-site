/**
 * Canadian billing addresses, for the retailers that take one (`canadianBilling` in sites.ts).
 *
 * Billing only: every order ships inside the US, so a shipping address is never checked here.
 *
 * Pure and dependency-free: the form, the save, the import and the exports all read it.
 */

/** Two-letter code to full name. None of the codes is also a US state's. */
export const PROVINCE_NAMES: Record<string, string> = {
  AB: "Alberta",
  BC: "British Columbia",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland and Labrador",
  NS: "Nova Scotia",
  NT: "Northwest Territories",
  NU: "Nunavut",
  ON: "Ontario",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
  YT: "Yukon",
};

export function isProvince(code: string): boolean {
  return Object.hasOwn(PROVINCE_NAMES, code);
}

/** Letter, digit, letter, digit, letter, digit, with or without the space. The form's rule too. */
export const CA_POSTAL_CODE_RE = /^[A-Za-z]\d[A-Za-z] ?\d[A-Za-z]\d$/;

/** A postal code as Canada Post writes it: "m5v2t6" is "M5V 2T6". Null when it isn't one. */
export function canadianPostalCode(raw: string | null | undefined): string | null {
  const code = String(raw ?? "").trim();
  if (!CA_POSTAL_CODE_RE.test(code)) return null;
  return `${code.slice(0, 3)} ${code.slice(-3)}`.toUpperCase();
}

/** Whether a stored address bills to Canada. Its billing columns count only when it has its own. */
export function billsToCanada(address: {
  sameBillingAndShipping: boolean;
  billCountry: string | null;
}): boolean {
  return !address.sameBillingAndShipping && address.billCountry === "CA";
}
