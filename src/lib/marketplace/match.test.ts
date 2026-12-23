import { describe, expect, it } from "vitest";
import { matchOrderEmails, type FinishedClaim, type MatchableClaim } from "@/lib/marketplace/match";
import type { OrderEmail } from "@/lib/marketplace/order-emails";

const DAY = 86_400_000;
const T0 = new Date("2026-12-03T12:00:00Z");

let n = 0;
function claim(over: Partial<MatchableClaim> = {}): MatchableClaim {
  n++;
  return {
    id: `claim-${n}`,
    buyerId: "buyer-1",
    siteKey: "target",
    listingName: "Prismatic ETB",
    status: "CLAIMED",
    createdAt: new Date(T0.getTime() + n * 1000),
    orderNumber: null,
    trackingNumber: null,
    accountEmail: null,
    lastName: "Buyer",
    shipLine1: "1 Main St",
    shipPostalCode: "74103-1234",
    ...over,
  };
}

function email(over: Partial<OrderEmail> = {}): OrderEmail {
  return {
    messageId: `<m${Math.random()}@x>`,
    at: new Date(T0.getTime() + DAY),
    siteKey: "target",
    kind: "ordered",
    subject: "Thanks for your order!",
    orderNumbers: ["912000000000001"],
    tracking: [],
    preorder: false,
    estimate: null,
    recipients: [],
    totalCents: null,
    haystack: "order #912000000000001 shipping to bea buyer 1 main st tulsa, ok 74103",
    ...over,
  };
}

describe("matchOrderEmails", () => {
  it("follows an order by its number once a claim has one", () => {
    const a = claim({ orderNumber: "912-000-000-000-001", status: "ORDERED" });
    const b = claim();
    const result = matchOrderEmails([email({ kind: "shipped" })], [a, b]);
    expect(result.matches).toMatchObject([{ claimId: a.id, by: "order", orderNumber: null }]);
  });

  it("follows a package by its tracking number when the email has no order number on a claim", () => {
    const a = claim({ orderNumber: "1", trackingNumber: "1Z 999AA1 0123456784", status: "SHIPPED" });
    const result = matchOrderEmails(
      [email({ kind: "delivered", orderNumbers: ["912000000000009"], tracking: [{ number: "1Z999AA10123456784", carrier: "UPS", url: null }] })],
      [a],
    );
    expect(result.matches).toMatchObject([{ claimId: a.id, by: "tracking" }]);
  });

  it("gives a confirmation to the claim whose winning account it was sent to", () => {
    const a = claim({ accountEmail: "Win1@icloud.com" });
    const b = claim({ accountEmail: "win2@icloud.com" });
    const result = matchOrderEmails([email({ recipients: ["win2@icloud.com", "seller@gmail.com"] })], [a, b]);
    expect(result.matches).toMatchObject([{ claimId: b.id, by: "account", orderNumber: "912000000000001" }]);
  });

  it("leaves a confirmation alone when it went to a winning account whose claim already has an order", () => {
    const done = claim({ accountEmail: "win1@icloud.com", orderNumber: "912000000000777", status: "ORDERED" });
    const waiting = claim();
    const result = matchOrderEmails([email({ recipients: ["win1@icloud.com"] })], [done, waiting]);
    expect(result.matches).toEqual([]);
  });

  it("matches by ship-to, giving identical claims their orders oldest first", () => {
    const a = claim();
    const b = claim();
    const first = email({ orderNumbers: ["912000000000001"], at: new Date(T0.getTime() + DAY) });
    const second = email({
      orderNumbers: ["912000000000002"],
      at: new Date(T0.getTime() + DAY + 60_000),
      haystack: "order #912000000000002 shipping to bea buyer 1 main st tulsa, ok 74103",
    });
    // Out of order on purpose: they're read by date.
    const result = matchOrderEmails([second, first], [b, a]);
    expect(result.matches.map((m) => [m.claimId, m.orderNumber])).toEqual([
      [a.id, "912000000000001"],
      [b.id, "912000000000002"],
    ]);
    // And the shipping notice for the second order, in the same read, follows it.
    const later = matchOrderEmails([first, second, email({ kind: "shipped", orderNumbers: ["912000000000002"], at: new Date(T0.getTime() + 2 * DAY) })], [a, b]);
    expect(later.matches.at(-1)).toMatchObject({ claimId: b.id, by: "order" });
  });

  it("won't guess between claims that aren't the same order, and says why on both", () => {
    const etb = claim();
    const bundle = claim({ listingName: "Booster Bundle" });
    const result = matchOrderEmails([email()], [etb, bundle]);
    expect(result.matches).toEqual([]);
    expect(result.notes.get(etb.id)).toContain("could be this claim or another one");
    expect(result.notes.get(bundle.id)).toContain("could be this claim or another one");
  });

  it("needs the name, ZIP and house number to fit", () => {
    expect(matchOrderEmails([email()], [claim({ lastName: "Someone" })]).matches).toEqual([]);
    expect(matchOrderEmails([email()], [claim({ shipPostalCode: "74104" })]).matches).toEqual([]);
    expect(matchOrderEmails([email()], [claim({ shipLine1: "12 Main St" })]).matches).toEqual([]);
    expect(matchOrderEmails([email()], [claim({ shipLine1: "PO Box 5" })]).matches).toHaveLength(1);
  });

  it("finds the house number in a jigged first line, letters touching it, but not inside a longer number", () => {
    const jigged = "order number: p0040000001 shipping address: bea buyer kgu 4410m elm street tulsa, ok 74103-1234 us";
    expect(matchOrderEmails([email({ haystack: jigged })], [claim({ shipLine1: "Kgu 4410m Elm Street" })]).matches).toHaveLength(1);
    const lettered = "delivers to: bea buyer, 4410b elm st apt 2, tulsa, ok, 74103-1234";
    expect(matchOrderEmails([email({ haystack: lettered })], [claim({ shipLine1: "4410B Elm St Apt 2" })]).matches).toHaveLength(1);
    expect(matchOrderEmails([email({ haystack: jigged })], [claim({ shipLine1: "441 Elm Street" })]).matches).toEqual([]);
    expect(matchOrderEmails([email({ haystack: jigged })], [claim({ shipPostalCode: "41031" })]).matches).toEqual([]);
  });

  it("ignores orders placed before the claim, other retailers, and emails naming two orders", () => {
    const a = claim();
    expect(matchOrderEmails([email({ at: new Date(T0.getTime() - DAY) })], [a]).matches).toEqual([]);
    expect(matchOrderEmails([email({ siteKey: "pokemon-center" })], [a]).matches).toEqual([]);
    expect(matchOrderEmails([email({ orderNumbers: ["912000000000001", "912000000000002"] })], [a]).matches).toEqual([]);
  });

  it("flags two claims carrying the same order number", () => {
    const a = claim({ orderNumber: "912000000000001", status: "ORDERED" });
    const b = claim({ orderNumber: "912000000000001", status: "ORDERED" });
    const result = matchOrderEmails([email({ kind: "shipped" })], [a, b]);
    expect(result.matches).toEqual([]);
    expect(result.notes.get(a.id)).toContain("same order number");
  });
});

describe("matchOrderEmails: orders on claims that are finished", () => {
  /** A delivered or cancelled claim, as tracking.ts passes it in. */
  const finished = (over: Partial<FinishedClaim> = {}): FinishedClaim => ({
    siteKey: "target",
    orderNumber: null,
    trackingNumber: null,
    accountEmail: null,
    ...over,
  });

  it("leaves an email about one alone, though the next win fits its address or its account", () => {
    const old = finished({ orderNumber: "912-000-000-000-001", accountEmail: "win1@icloud.com" });
    for (const kind of ["delivered", "cancelled", "shipped"] as const) {
      const late = email({ kind, recipients: ["win1@icloud.com"] });
      // The same buyer's next win, to the same address.
      const next = matchOrderEmails([late], [claim({ accountEmail: "win2@icloud.com" })], [old]);
      expect(next).toEqual({ matches: [], notes: new Map() });
      // The same win, relisted and claimed again: the same account.
      const relisted = matchOrderEmails([late], [claim({ accountEmail: "win1@icloud.com" })], [old]);
      expect(relisted).toEqual({ matches: [], notes: new Map() });
    }
  });

  it("knows one with no order number by its tracking number, or its account", () => {
    const tracked = email({ kind: "delivered", tracking: [{ number: "1Z999AA10123456784", carrier: "UPS", url: null }] });
    expect(matchOrderEmails([tracked], [claim()], [finished({ trackingNumber: "1Z 999AA1 0123456784" })]).matches).toEqual([]);
    const sent = email({ kind: "delivered", recipients: ["win1@icloud.com"] });
    expect(matchOrderEmails([sent], [claim()], [finished({ accountEmail: "Win1@icloud.com" })]).matches).toEqual([]);
  });

  it("still gives the next win its own order", () => {
    const old = finished({ orderNumber: "912000000000777", trackingNumber: "1Z999AA10123456784", accountEmail: "win1@icloud.com" });
    const next = claim();
    // To the same address, and even on the same account: another order number is another order.
    expect(matchOrderEmails([email()], [next], [old]).matches).toMatchObject([{ claimId: next.id, by: "address" }]);
    expect(matchOrderEmails([email({ recipients: ["win1@icloud.com"] })], [next], [old]).matches).toMatchObject([
      { claimId: next.id, by: "address", orderNumber: "912000000000001" },
    ]);
    // Relisted after a claim that never got an order: the account's order is the new claim's.
    const relisted = claim({ accountEmail: "win1@icloud.com" });
    expect(
      matchOrderEmails([email({ recipients: ["win1@icloud.com"] })], [relisted], [finished({ accountEmail: "win1@icloud.com" })]).matches,
    ).toMatchObject([{ claimId: relisted.id, by: "account" }]);
  });

  it("follows an order the seller moved from one to an open claim, and minds only its own retailer's", () => {
    const moved = claim({ orderNumber: "912000000000001", status: "ORDERED" });
    expect(matchOrderEmails([email({ kind: "shipped" })], [moved], [finished({ orderNumber: "912000000000001" })]).matches).toMatchObject([
      { claimId: moved.id, by: "order" },
    ]);
    const waiting = claim();
    const elsewhere = finished({ siteKey: "pokemon-center", orderNumber: "912000000000001" });
    expect(matchOrderEmails([email()], [waiting], [elsewhere]).matches).toHaveLength(1);
  });
});
