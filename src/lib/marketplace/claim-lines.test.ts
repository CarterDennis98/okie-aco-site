import { describe, expect, it } from "vitest";
import {
  arrival,
  claimSummary,
  ordersTotal,
  retailPrice,
  sourceName,
  winsLine,
} from "@/lib/marketplace/claim-lines";

const AT = new Date("2026-12-15T18:00:00Z");
type Win = Parameters<typeof claimSummary>[0][number];
const win = (patch: Partial<Win> = {}): Win => ({
  status: "CLAIMED",
  feeCents: 3500,
  feePaidAt: null,
  buyerPaidAt: null,
  ...patch,
});

describe("wins claimed together", () => {
  it("counts what's left once cancelled wins are set aside", () => {
    expect(claimSummary([win(), win(), win({ status: "CANCELLED" })])).toMatchObject({
      wins: 2,
      cancelled: 1,
      owedCents: 7000,
      feeCents: 7000,
    });
  });

  it("is only as far along as the win furthest behind", () => {
    const status = (...of: Win["status"][]) =>
      claimSummary(of.map((s) => win({ status: s }))).status;
    expect(status("DELIVERED", "CLAIMED")).toBe("CLAIMED");
    expect(status("DELIVERED", "SHIPPED")).toBe("SHIPPED");
    expect(status("DELIVERED", "CANCELLED")).toBe("DELIVERED");
    expect(status("CANCELLED", "CANCELLED")).toBe("CANCELLED");
  });

  it("reads the fee as sent only once every unpaid win was marked paid", () => {
    const fee = (...wins: Win[]) => claimSummary(wins).fee;
    expect(fee(win({ feePaidAt: AT }))).toBe("paid");
    expect(fee(win({ feePaidAt: AT }), win({ buyerPaidAt: AT }))).toBe("sent");
    expect(fee(win(), win({ buyerPaidAt: AT }))).toBe("unpaid");
    // A cancelled win's fee isn't owed.
    expect(fee(win({ status: "CANCELLED" }), win({ feePaidAt: AT }))).toBe("paid");
    expect(fee(win({ status: "CANCELLED" }))).toBeNull();
  });

  it("says what's still owed, not what was", () => {
    expect(claimSummary([win({ feePaidAt: AT }), win()])).toMatchObject({
      owedCents: 3500,
      feeCents: 7000,
    });
  });
});

describe("what the orders came to together", () => {
  const order = (orderTotalCents: number | null, status: Win["status"] = "ORDERED") => ({
    status,
    orderTotalCents,
  });

  it("adds up every order, cancelled ones aside", () => {
    expect(ordersTotal([order(10523), order(5262, "DELIVERED"), order(9999, "CANCELLED")])).toBe(
      15785,
    );
  });

  it("says nothing for one order, or until each one's total is known", () => {
    expect(ordersTotal([order(10523)])).toBeNull();
    expect(ordersTotal([order(10523), order(5262, "CANCELLED")])).toBeNull();
    expect(ordersTotal([order(10523), order(null, "CLAIMED")])).toBeNull();
  });
});

describe("a claim's lines", () => {
  it.each([
    [1, 1, ""],
    [1, 2, "2 units"],
    [2, 1, "2 wins"],
    [2, 2, "2 wins, 2 units each"],
  ])("%i win(s) of %i unit(s) read %j", (wins, qty, line) => {
    expect(winsLine(wins, qty)).toBe(line);
  });

  it("says the retail price is for one unit only where there are more", () => {
    expect(retailPrice(4999, 1)).toBe("$49.99");
    expect(retailPrice(4999, 2)).toBe("$49.99 per unit");
  });

  it("leaves the retailer off a profile's label where it's the listing's own", () => {
    expect(sourceName("Target · jint4ma - 2", "Target")).toBe("jint4ma - 2");
    // Another retailer's profile keeps it: that's worth saying.
    expect(sourceName("Pokémon Center · ash - 1", "Target")).toBe("Pokémon Center, ash - 1");
    // An address and card aren't a profile, and keep their whole label.
    expect(sourceName("Home · Visa 4242", "Target")).toBe("Home, Visa 4242");
  });

  it.each([
    ["Arrives Thu, Dec 24", "Thu, Dec 24"],
    ["Arrives Mon, Dec 14 – Thu, Dec 17", "Mon, Dec 14 – Thu, Dec 17"],
    [" Arrives Tue, Dec 8 ", "Tue, Dec 8"],
    ["Releases Fri, Dec 11", "Releases Fri, Dec 11"],
    ["Dec 24", "Dec 24"],
  ])("shortens %j to %j under its heading", (estimate, date) => {
    expect(arrival(estimate)).toBe(date);
  });
});
