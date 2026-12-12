import { carrierName, trackingHref } from "@/lib/orders/progress";

/**
 * A followed order's status as the dashboard says it: a word, a tone, when it's due, and where
 * to follow the package. Pure. The words and tones are the Marketplace claims' (claim-status.tsx)
 * -- ordered and shipped in Okie red, delivered green -- plus amber for a delay.
 */

/** components/ui/styles.ts Tone. */
export type OrderTone = "good" | "warn" | "risk" | "brand" | "neutral";

export type OrderStatusInput = {
  step: "ORDERED" | "SHIPPED" | "DELIVERED" | "CANCELLED";
  stepAt: Date;
  latestKind: string;
  preorder: boolean;
  estimate: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
};

export type OrderStatus = {
  tone: OrderTone;
  label: string;
  /** "Arrives Thu, Dec 18", "Releases Fri, Jan 9" -- or, delivered, the day it came: "Dec 14". */
  detail: string | null;
  /** "UPS ···6784", its whole number for a tooltip, and the carrier's page for it. */
  tracking: { text: string; title: string | null; href: string | null } | null;
};

const DAY = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "America/Chicago",
});

function trackingOf(order: OrderStatusInput): OrderStatus["tracking"] {
  const href = trackingHref(order);
  const number = order.trackingNumber?.replace(/\s+/g, "") || null;
  if (!href && !number) return null;
  const carrier = carrierName(order);
  const text =
    [carrier, number ? `···${number.slice(-4)}` : null].filter(Boolean).join(" ") ||
    "Track package";
  return { text, title: number ? [carrier, number].filter(Boolean).join(" ") : null, href };
}

export function orderStatus(order: OrderStatusInput): OrderStatus {
  switch (order.step) {
    case "CANCELLED":
      return { tone: "neutral", label: "Cancelled", detail: null, tracking: null };
    case "DELIVERED":
      return {
        tone: "good",
        label: "Delivered",
        detail: DAY.format(order.stepAt),
        tracking: trackingOf(order),
      };
    case "SHIPPED":
      return {
        tone: "brand",
        label: order.latestKind === "out_for_delivery" ? "Out for delivery" : "Shipped",
        detail: order.estimate,
        tracking: trackingOf(order),
      };
    default:
      if (order.latestKind === "delayed")
        return { tone: "warn", label: "Delayed", detail: order.estimate, tracking: null };
      if (order.latestKind === "release_moved") {
        return { tone: "warn", label: "New release date", detail: order.estimate, tracking: null };
      }
      return {
        tone: "brand",
        label: order.preorder ? "Preordered" : "Ordered",
        detail: order.estimate,
        tracking: null,
      };
  }
}
