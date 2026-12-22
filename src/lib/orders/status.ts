import { shortDate } from "@/lib/format";
import { carrierName, trackingHref } from "@/lib/orders/progress";

/**
 * A tracked order's status as the dashboard says it: one short phrase, whether it's a problem,
 * and where to follow the package. Pure.
 */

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
  /** "Arrives Dec 24", "Out for delivery", "Delivered Dec 9". */
  text: string;
  /** Later than it was: a delay, or a release date that moved. */
  late: boolean;
  /** The carrier's page for the package. */
  href: string | null;
  /** "UPS 1Z999AA10123456784", for a tooltip. */
  title: string | null;
};

/** "Arrives Thu, Dec 24" as "Arrives Dec 24": the date is what's asked for. */
function withoutWeekday(estimate: string): string {
  return estimate.replace(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,\s*/g, "");
}

/** The date alone, off an estimate that starts with this verb: "Jan 6". */
function dateAfter(verb: "Arrives" | "Releases", estimate: string | null): string | null {
  return estimate?.startsWith(`${verb} `) ? withoutWeekday(estimate.slice(verb.length + 1)) : null;
}

function textOf(order: OrderStatusInput): string {
  switch (order.step) {
    case "CANCELLED":
      return "Cancelled";
    case "DELIVERED":
      return `Delivered ${shortDate(order.stepAt)}`;
    case "SHIPPED":
      if (order.latestKind === "out_for_delivery") return "Out for delivery";
      return order.estimate ? withoutWeekday(order.estimate) : "Shipped";
    default: {
      if (order.latestKind === "delayed") {
        const date = dateAfter("Arrives", order.estimate);
        return date ? `Delayed to ${date}` : "Delayed";
      }
      if (order.latestKind === "release_moved") {
        const date = dateAfter("Releases", order.estimate);
        return date ? `Release moved to ${date}` : "Release date moved";
      }
      if (order.estimate) return withoutWeekday(order.estimate);
      return `${order.preorder ? "Preordered" : "Ordered"} ${shortDate(order.stepAt)}`;
    }
  }
}

export function orderStatus(order: OrderStatusInput): OrderStatus {
  const followed = order.step === "SHIPPED" || order.step === "DELIVERED";
  const number = order.trackingNumber?.replace(/\s+/g, "") || null;
  return {
    text: textOf(order),
    late:
      order.step === "ORDERED" &&
      (order.latestKind === "delayed" || order.latestKind === "release_moved"),
    href: followed ? trackingHref(order) : null,
    title: followed && number ? [carrierName(order), number].filter(Boolean).join(" ") : null,
  };
}
