import { carrierOf, guessCarrier } from "@/lib/marketplace/carriers";
import type { FoundTracking, OrderEmailKind } from "@/lib/marketplace/order-emails";

/**
 * What one more retailer email makes of a member's order. Pure: tracking.ts brings the emails,
 * in date order, and stores what this returns.
 *
 * An order moves forward only -- ordered, shipped, delivered -- so an email read late (a copy
 * in a second mailbox, a spam folder read after the inbox) never takes it back. A cancellation
 * stops an order that hasn't shipped; one after it shipped is a partial one, and the order goes
 * on. A shipping or delivery email after a cancellation wins the same way: some of it is coming.
 */

export type OrderStepName = "ORDERED" | "SHIPPED" | "DELIVERED" | "CANCELLED";

export type OrderState = {
  step: OrderStepName;
  stepAt: Date;
  /** The newest email's kind and date. */
  latestKind: OrderEmailKind;
  latestAt: Date;
  preorder: boolean;
  estimate: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
};

/** What the email says, as order-emails.ts read it. */
export type OrderEmailFacts = {
  kind: OrderEmailKind;
  at: Date;
  preorder: boolean;
  estimate: string | null;
  tracking: FoundTracking | null;
};

/** What the member may hear about: never an order placed, a cancellation, or a card about to be charged. */
export type OrderNewsKind = "shipped" | "delivered" | "delayed" | "release_moved";

const STEP_OF: Record<OrderEmailKind, OrderStepName> = {
  ordered: "ORDERED",
  delayed: "ORDERED",
  release_moved: "ORDERED",
  payment_soon: "ORDERED",
  shipped: "SHIPPED",
  out_for_delivery: "SHIPPED",
  delivered: "DELIVERED",
  cancelled: "CANCELLED",
};

const RANK: Record<Exclude<OrderStepName, "CANCELLED">, number> = {
  ORDERED: 1,
  SHIPPED: 2,
  DELIVERED: 3,
};

function nextStep(current: OrderStepName | null, target: OrderStepName): OrderStepName {
  if (current === null) return target;
  if (target === "CANCELLED") return current === "ORDERED" ? "CANCELLED" : current;
  if (current === "CANCELLED") return target === "ORDERED" ? "CANCELLED" : target;
  return RANK[target] > RANK[current] ? target : current;
}

export function applyOrderEmail(
  current: OrderState | null,
  email: OrderEmailFacts,
): { next: OrderState; moved: boolean; news: OrderNewsKind | null } {
  const step = nextStep(current?.step ?? null, STEP_OF[email.kind]);
  const moved = step !== current?.step;
  // The newest email speaks for when it's due; one read late doesn't.
  const newest = !current || email.at.getTime() >= current.latestAt.getTime();
  const tracking = email.tracking?.number ? email.tracking : null;
  const keepsTracking = Boolean(current?.trackingNumber);

  const next: OrderState = {
    step,
    stepAt: moved ? email.at : (current?.stepAt ?? email.at),
    latestKind: newest ? email.kind : (current?.latestKind ?? email.kind),
    latestAt: newest ? email.at : (current?.latestAt ?? email.at),
    preorder: Boolean(current?.preorder) || email.preorder,
    // The newest email's date wins; one read late only fills a gap.
    estimate:
      newest && email.estimate ? email.estimate : (current?.estimate ?? email.estimate ?? null),
    // The first package's tracking stays; an order split across boxes keeps its first.
    carrier: keepsTracking
      ? (current?.carrier ?? null)
      : (tracking?.carrier ?? current?.carrier ?? null),
    trackingNumber: keepsTracking ? (current?.trackingNumber ?? null) : (tracking?.number ?? null),
    trackingUrl: keepsTracking
      ? (current?.trackingUrl ?? null)
      : (tracking?.url ?? current?.trackingUrl ?? null),
  };

  let news: OrderNewsKind | null = null;
  if (moved && step === "SHIPPED") news = "shipped";
  else if (moved && step === "DELIVERED") news = "delivered";
  // A delay or a new release date is news while it hasn't shipped, from the newest email only.
  else if (
    step === "ORDERED" &&
    newest &&
    (email.kind === "delayed" || email.kind === "release_moved")
  )
    news = email.kind;
  return { next, moved, news };
}

/**
 * Where to follow a package, for a link the member is sent to: the carrier's own page for the
 * number when the carrier's known, else the email's link only when it's the carrier's, the
 * retailer's, or Narvar's (Pokémon Center's tracking pages). An email that only claims to be
 * from Target could carry any link, and the bot's DMs must not pass a stranger's on.
 */
const LINK_HOSTS = [
  "ups.com",
  "usps.com",
  "fedex.com",
  "ontrac.com",
  "dhl.com",
  "target.com",
  "pokemoncenter.com",
  "narvar.com",
];

export function trackingHref(order: {
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
}): string | null {
  if (order.trackingNumber) {
    const carrier = carrierOf(order.carrier) ?? guessCarrier(order.trackingNumber);
    if (carrier) return carrier.url(order.trackingNumber.replace(/\s+/g, ""));
  }
  if (!order.trackingUrl) return null;
  let url: URL;
  try {
    url = new URL(order.trackingUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  return LINK_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
    ? url.toString()
    : null;
}

/** The carrier's name as a member reads it: "UPS", or the email's own wording when it's not one we list. */
export function carrierName(order: {
  carrier: string | null;
  trackingNumber: string | null;
}): string | null {
  const known =
    carrierOf(order.carrier) ?? (order.trackingNumber ? guessCarrier(order.trackingNumber) : null);
  return known?.label ?? (order.carrier?.trim() || null);
}
