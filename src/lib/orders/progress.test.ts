/**
 * How one more retailer email moves a member's order (progress.ts), what the dashboard calls it
 * (status.ts), and which mail-server answers mean "slow down" rather than "wrong password"
 * (imap-read.ts). Pure.
 */
import { describe, expect, it } from "vitest";
import { askedToWait } from "@/lib/marketplace/imap-read";
import {
  applyOrderEmail,
  trackingHref,
  type OrderEmailFacts,
  type OrderState,
} from "@/lib/orders/progress";
import { orderStatus } from "@/lib/orders/status";

const day = (n: number) => new Date(Date.UTC(2026, 11, n, 15));
const email = (
  over: Partial<OrderEmailFacts> & Pick<OrderEmailFacts, "kind" | "at">,
): OrderEmailFacts => ({
  preorder: false,
  estimate: null,
  tracking: null,
  ...over,
});

/** Each email in turn, from nothing; the last result, and every piece of news on the way. */
function run(...emails: OrderEmailFacts[]) {
  let state: OrderState | null = null;
  const news: (string | null)[] = [];
  for (const next of emails) {
    const result = applyOrderEmail(state, next);
    state = result.next;
    news.push(result.news);
  }
  return { state: state!, news };
}

describe("applyOrderEmail", () => {
  it("moves an order forward and says what's news", () => {
    const { state, news } = run(
      email({ kind: "ordered", at: day(1), estimate: "Arrives Tue, Dec 8" }),
      email({
        kind: "shipped",
        at: day(3),
        tracking: { carrier: "FedEx", number: "770000000101", url: null },
      }),
      email({ kind: "out_for_delivery", at: day(7) }),
      email({ kind: "delivered", at: day(8) }),
    );
    expect(news).toEqual([null, "shipped", null, "delivered"]);
    expect(state).toMatchObject({
      step: "DELIVERED",
      stepAt: day(8),
      latestKind: "delivered",
      estimate: "Arrives Tue, Dec 8",
      carrier: "FedEx",
      trackingNumber: "770000000101",
    });
  });

  it("never moves back for an email read late, and keeps the newest email's date", () => {
    const { state, news } = run(
      email({
        kind: "shipped",
        at: day(3),
        tracking: { carrier: "UPS", number: "1Z999AA10123456784", url: null },
      }),
      // The confirmation, from a spam folder read after the inbox.
      email({ kind: "ordered", at: day(1), estimate: "Arrives Tue, Dec 8" }),
    );
    expect(news).toEqual(["shipped", null]);
    expect(state).toMatchObject({
      step: "SHIPPED",
      stepAt: day(3),
      latestKind: "shipped",
      latestAt: day(3),
    });
    // An estimate only an older email had is still better than none.
    expect(state.estimate).toBe("Arrives Tue, Dec 8");
  });

  it("cancels only what hasn't shipped, and lets a shipment win over a cancellation", () => {
    expect(
      run(email({ kind: "ordered", at: day(1) }), email({ kind: "cancelled", at: day(2) })).state
        .step,
    ).toBe("CANCELLED");
    // Part of a split order cancelled after the rest shipped: it's still coming.
    expect(
      run(email({ kind: "shipped", at: day(2) }), email({ kind: "cancelled", at: day(3) })).state
        .step,
    ).toBe("SHIPPED");
    const { state, news } = run(
      email({ kind: "cancelled", at: day(2) }),
      email({ kind: "shipped", at: day(4) }),
    );
    expect(state.step).toBe("SHIPPED");
    expect(news).toEqual([null, "shipped"]);
  });

  it("tells of a delay or a new release date only before it ships, from the newest email", () => {
    expect(
      run(
        email({ kind: "ordered", at: day(1) }),
        email({ kind: "delayed", at: day(2), estimate: "Arrives Thu, Dec 17" }),
      ).news,
    ).toEqual([null, "delayed"]);
    expect(
      run(
        email({ kind: "ordered", at: day(1), preorder: true }),
        email({ kind: "release_moved", at: day(5), estimate: "Releases Fri, Jan 9" }),
      ).state,
    ).toMatchObject({
      step: "ORDERED",
      preorder: true,
      latestKind: "release_moved",
      estimate: "Releases Fri, Jan 9",
    });
    // Shipped already: an old delay notice is no news.
    expect(
      run(email({ kind: "shipped", at: day(5) }), email({ kind: "delayed", at: day(6) })).news,
    ).toEqual(["shipped", null]);
    // Read late: older than what's known, so not news either.
    expect(
      run(email({ kind: "ordered", at: day(4) }), email({ kind: "delayed", at: day(2) })).news,
    ).toEqual([null, null]);
  });

  it("keeps a preorder one, and the first package's tracking", () => {
    const { state } = run(
      email({ kind: "ordered", at: day(1), preorder: true }),
      email({
        kind: "shipped",
        at: day(3),
        tracking: { carrier: "UPS", number: "1Z999AA10123456784", url: null },
      }),
      email({
        kind: "shipped",
        at: day(4),
        tracking: { carrier: "FedEx", number: "770000000101", url: null },
      }),
    );
    expect(state).toMatchObject({
      preorder: true,
      carrier: "UPS",
      trackingNumber: "1Z999AA10123456784",
    });
  });
});

describe("trackingHref", () => {
  it("links the carrier's own page for a number it knows", () => {
    expect(
      trackingHref({
        carrier: "FEDEX GROUND",
        trackingNumber: "770000000101",
        trackingUrl: "https://evil.example/x",
      }),
    ).toBe("https://www.fedex.com/fedextrack/?trknbr=770000000101");
    expect(
      trackingHref({ carrier: null, trackingNumber: "1Z999AA10123456784", trackingUrl: null }),
    ).toBe("https://www.ups.com/track?tracknum=1Z999AA10123456784");
  });

  it("passes on an email's own link only when it's the carrier's, the retailer's or Narvar's", () => {
    const link = (trackingUrl: string) =>
      trackingHref({ carrier: null, trackingNumber: null, trackingUrl });
    expect(link("https://pokemoncenter.narvar.com/tracking/x?n=1")).toBe(
      "https://pokemoncenter.narvar.com/tracking/x?n=1",
    );
    expect(link("https://click.oe.target.com/?qs=abc")).toBe("https://click.oe.target.com/?qs=abc");
    expect(link("https://target.com.evil.example/track")).toBeNull();
    expect(link("https://eviltarget.com/track")).toBeNull();
    expect(link("http://www.ups.com/track")).toBeNull();
    expect(link("javascript:alert(1)")).toBeNull();
    expect(link("not a url")).toBeNull();
  });
});

describe("orderStatus", () => {
  const base = {
    stepAt: day(8),
    latestKind: "ordered",
    preorder: false,
    estimate: null,
    carrier: null,
    trackingNumber: null,
    trackingUrl: null,
  };

  const text = (over: Partial<Parameters<typeof orderStatus>[0]>) =>
    orderStatus({ ...base, step: "ORDERED", ...over }).text;

  it("says when it arrives, or the day it was ordered", () => {
    expect(text({ estimate: "Arrives Tue, Dec 8" })).toBe("Arrives Dec 8");
    expect(text({ estimate: "Arrives Mon, Dec 7 - Thu, Dec 10" })).toBe("Arrives Dec 7 - Dec 10");
    expect(text({ preorder: true, estimate: "Releases Fri, Dec 11" })).toBe("Releases Dec 11");
    expect(text({})).toMatch(/^Ordered /);
    expect(text({ preorder: true })).toMatch(/^Preordered /);
  });

  it("marks one that's later than it was", () => {
    const late = (latestKind: string, estimate: string | null) => {
      const status = orderStatus({ ...base, step: "ORDERED", latestKind, estimate });
      expect(status.late).toBe(true);
      return status.text;
    };
    expect(late("delayed", "Arrives Thu, Dec 17")).toBe("Delayed to Dec 17");
    expect(late("delayed", null)).toBe("Delayed");
    expect(late("release_moved", "Releases Fri, Jan 9")).toBe("Release moved to Jan 9");
    // The only date is the old arrival one.
    expect(late("release_moved", "Arrives Thu, Dec 17")).toBe("Release date moved");
    expect(orderStatus({ ...base, step: "SHIPPED", latestKind: "delayed" }).late).toBe(false);
  });

  it("has no link or number until it ships, nor once it's cancelled", () => {
    const tracked = { trackingNumber: "1Z999AA10123456784", carrier: "UPS" };
    for (const step of ["ORDERED", "CANCELLED"] as const) {
      expect(orderStatus({ ...base, ...tracked, step })).toMatchObject({ href: null, title: null });
    }
    expect(text({ step: "CANCELLED" })).toBe("Cancelled");
  });

  it("links a shipped order to its carrier, and gives a delivered one its day", () => {
    expect(
      orderStatus({
        ...base,
        step: "SHIPPED",
        latestKind: "out_for_delivery",
        carrier: "UPS",
        trackingNumber: "1Z999AA10123456784",
      }),
    ).toEqual({
      text: "Out for delivery",
      late: false,
      title: "UPS 1Z999AA10123456784",
      href: "https://www.ups.com/track?tracknum=1Z999AA10123456784",
    });
    // A Pokémon Center package followed on Narvar's page, with no number in the email.
    expect(
      orderStatus({
        ...base,
        step: "SHIPPED",
        latestKind: "shipped",
        trackingUrl: "https://pokemoncenter.narvar.com/t/1",
      }),
    ).toEqual({
      text: "Shipped",
      late: false,
      title: null,
      href: "https://pokemoncenter.narvar.com/t/1",
    });
    // Dated in Oklahoma: 3 a.m. UTC on the 9th is still the 8th there.
    expect(text({ step: "DELIVERED", stepAt: new Date(Date.UTC(2026, 11, 9, 3)) })).toMatch(
      /^Delivered Dec 8/,
    );
  });
});

describe("askedToWait", () => {
  it("hears a server asking us to slow down", () => {
    for (const detail of [
      "[ALERT] Too many simultaneous connections. (Failure)",
      "[UNAVAILABLE] Temporary authentication failure",
      "[LIMIT] Account exceeded command or bandwidth limits. (Failure)",
      "* BYE [UNAVAILABLE] Server busy, try again later",
      "[THROTTLED] Request is throttled.",
      "Rate limit hit",
    ]) {
      expect(askedToWait(detail), detail).toBe(true);
    }
  });

  it("doesn't mistake a wrong password, or a dead server, for one", () => {
    for (const detail of [
      "[AUTHENTICATIONFAILED] Invalid credentials (Failure)",
      "Application-specific password required",
      "LOGIN failed.",
      "connect ECONNREFUSED 142.250.0.1:993",
      "timed out",
      "",
      null,
    ]) {
      expect(askedToWait(detail), String(detail)).toBe(false);
    }
  });
});
