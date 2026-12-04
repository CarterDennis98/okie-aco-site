/**
 * Carriers and their tracking pages, for a tracking number typed by a seller or read from an
 * order email. Pure: the claim page links with it, and the email reader names carriers with it.
 */

export type Carrier = { key: string; label: string; url: (tracking: string) => string };

export const CARRIERS: Carrier[] = [
  { key: "ups", label: "UPS", url: (t) => `https://www.ups.com/track?tracknum=${encodeURIComponent(t)}` },
  {
    key: "usps",
    label: "USPS",
    url: (t) => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${encodeURIComponent(t)}`,
  },
  { key: "fedex", label: "FedEx", url: (t) => `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(t)}` },
  { key: "ontrac", label: "OnTrac", url: (t) => `https://www.ontrac.com/tracking/?number=${encodeURIComponent(t)}` },
  {
    key: "dhl",
    label: "DHL",
    url: (t) => `https://www.dhl.com/us-en/home/tracking/tracking-ecommerce.html?tracking-id=${encodeURIComponent(t)}`,
  },
  { key: "lasership", label: "LaserShip", url: (t) => `https://www.ontrac.com/tracking/?number=${encodeURIComponent(t)}` },
];

/** "UPS", "usps", "FedEx Ground" -> the carrier; null for one we don't know. */
export function carrierOf(name: string | null | undefined): Carrier | null {
  const folded = String(name ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (!folded) return null;
  return CARRIERS.find((c) => folded.startsWith(c.key) || folded.includes(c.key)) ?? null;
}

/**
 * The carrier a bare tracking number most likely belongs to, from its shape. Only the shapes
 * that are close to unambiguous; anything else is left unnamed rather than guessed.
 */
export function guessCarrier(tracking: string): Carrier | null {
  const t = tracking.replace(/\s+/g, "").toUpperCase();
  if (/^1Z[0-9A-Z]{16}$/.test(t)) return carrierOf("ups");
  if (/^(94|93|92|95)\d{20}$/.test(t) || /^[A-Z]{2}\d{9}US$/.test(t)) return carrierOf("usps");
  if (/^\d{12}$/.test(t) || /^\d{15}$/.test(t)) return carrierOf("fedex");
  if (/^(C|D)\d{14}$/.test(t)) return carrierOf("ontrac");
  return null;
}

/** Where to follow a package: the stored link, else the carrier's page for the number. */
export function trackingLink(
  claim: { carrier: string | null; trackingNumber: string | null; trackingUrl: string | null },
): string | null {
  if (claim.trackingUrl?.startsWith("https://")) return claim.trackingUrl;
  if (!claim.trackingNumber) return null;
  const carrier = carrierOf(claim.carrier) ?? guessCarrier(claim.trackingNumber);
  return carrier ? carrier.url(claim.trackingNumber.replace(/\s+/g, "")) : null;
}
