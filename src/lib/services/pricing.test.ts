import { describe, expect, it } from "vitest";
import {
  BANDAI_PRICES,
  bandaiQuote,
  DEFAULT_PRICES,
  describeSpecial,
  quote,
  specialApplies,
  specialDiscount,
  type GenSelection,
  type GenSpecialRule,
} from "@/lib/services/pricing";

const all: GenSelection = { source: "HME", emailCount: 750, target: true, pkc: true };

function special(overrides: Partial<GenSpecialRule>): GenSpecialRule {
  return {
    id: "s1",
    name: "Max bundle",
    requiresHme: true,
    requiresTarget: true,
    requiresPkc: true,
    minEmails: 750,
    kind: "BUNDLE_PRICE",
    value: 70_000,
    active: true,
    ...overrides,
  };
}

describe("quote", () => {
  it("prices every service asked for, per email", () => {
    const q = quote(all, DEFAULT_PRICES);
    expect(q.lines.map((l) => [l.key, l.qty, l.cents])).toEqual([
      ["hme", 750, 37_500],
      ["target", 750, 37_500],
      ["pkc", 750, 18_750],
    ]);
    expect(q.subtotalCents).toBe(93_750);
    expect(q.totalCents).toBe(93_750);
    expect(q.special).toBeNull();
  });

  it("is HMEs alone when nothing else is picked", () => {
    const q = quote({ source: "HME", emailCount: 10, target: false, pkc: false }, DEFAULT_PRICES);
    expect(q.lines.map((l) => l.key)).toEqual(["hme"]);
    expect(q.totalCents).toBe(500);
  });

  it("never charges for HMEs on the member's own list", () => {
    const q = quote({ source: "OWN", emailCount: 40, target: true, pkc: true }, DEFAULT_PRICES);
    expect(q.lines.map((l) => l.key)).toEqual(["target", "pkc"]);
    expect(q.totalCents).toBe(40 * 50 + 40 * 25);
  });

  it("is nothing for nothing", () => {
    const q = quote({ source: "HME", emailCount: 0, target: true, pkc: true }, DEFAULT_PRICES);
    expect(q.lines).toEqual([]);
    expect(q.totalCents).toBe(0);
    expect(q.special).toBeNull();
  });

  it("applies a bundle price when every condition holds", () => {
    const q = quote(all, DEFAULT_PRICES, [special({})]);
    expect(q.special).toEqual({ id: "s1", name: "Max bundle", discountCents: 23_750 });
    expect(q.totalCents).toBe(70_000);
  });

  it("picks the cheapest special that applies", () => {
    const q = quote(all, DEFAULT_PRICES, [
      special({ id: "a", name: "Ten off", kind: "PERCENT_OFF", value: 10, minEmails: 100 }),
      special({ id: "b", name: "Max bundle" }),
      special({ id: "c", name: "Fifty off", kind: "AMOUNT_OFF", value: 5_000, minEmails: 1 }),
    ]);
    expect(q.special?.id).toBe("b");
    expect(q.totalCents).toBe(70_000);
  });

  it("never lets a special raise the price", () => {
    const q = quote(all, DEFAULT_PRICES, [special({ value: 100_000 })]);
    expect(q.special).toBeNull();
    expect(q.totalCents).toBe(93_750);
  });

  it("never takes a request below zero", () => {
    const q = quote(
      { source: "HME", emailCount: 2, target: false, pkc: false },
      DEFAULT_PRICES,
      [special({ requiresTarget: false, requiresPkc: false, minEmails: 1, kind: "AMOUNT_OFF", value: 5_000 })],
    );
    expect(q.totalCents).toBe(0);
    expect(q.special?.discountCents).toBe(100);
  });
});

describe("specialApplies", () => {
  it("needs every named service, the minimum, and to be switched on", () => {
    const rule = special({});
    expect(specialApplies(rule, all)).toBe(true);
    expect(specialApplies(rule, { ...all, pkc: false })).toBe(false);
    expect(specialApplies(rule, { ...all, target: false })).toBe(false);
    expect(specialApplies(rule, { ...all, source: "OWN" })).toBe(false);
    expect(specialApplies(rule, { ...all, emailCount: 749 })).toBe(false);
    expect(specialApplies({ ...rule, active: false }, all)).toBe(false);
  });

  it("asks nothing of a service it doesn't name", () => {
    const rule = special({ requiresHme: false, requiresPkc: false, minEmails: 100 });
    expect(specialApplies(rule, { source: "OWN", emailCount: 100, target: true, pkc: false })).toBe(true);
  });
});

describe("specialDiscount", () => {
  it("rounds a percent in the member's favour", () => {
    expect(specialDiscount(special({ kind: "PERCENT_OFF", value: 15 }), 1_005)).toBe(151);
  });
  it("caps a percent at the whole price", () => {
    expect(specialDiscount(special({ kind: "PERCENT_OFF", value: 140 }), 1_000)).toBe(1_000);
  });
});

describe("describeSpecial", () => {
  it("says what it takes and what it gives", () => {
    expect(describeSpecial(special({}))).toBe(
      "HMEs, Target accounts and Pokémon Center sign-ups, 750 or more emails: $700 in total",
    );
    expect(
      describeSpecial(special({ requiresHme: false, requiresPkc: false, minEmails: 1, kind: "PERCENT_OFF", value: 20 })),
    ).toBe("Target accounts: 20% off");
  });
});

describe("bandaiQuote", () => {
  it("charges $1 an account under 20", () => {
    expect(bandaiQuote(1)).toEqual({ count: 1, unitCents: 100, totalCents: 100, bulk: false });
    expect(bandaiQuote(19)).toEqual({ count: 19, unitCents: 100, totalCents: 1_900, bulk: false });
  });

  it("charges 85¢ for every account from 20 up, so 20 cost less than 19", () => {
    expect(bandaiQuote(20)).toEqual({ count: 20, unitCents: 85, totalCents: 1_700, bulk: true });
    expect(bandaiQuote(200)).toEqual({ count: 200, unitCents: 85, totalCents: 17_000, bulk: true });
    expect(bandaiQuote(20).totalCents).toBeLessThan(bandaiQuote(19).totalCents);
  });

  it("reads nothing sensible as none", () => {
    expect(bandaiQuote(0).totalCents).toBe(0);
    expect(bandaiQuote(-4).totalCents).toBe(0);
    expect(bandaiQuote(Number.NaN).totalCents).toBe(0);
    expect(bandaiQuote(2.9)).toMatchObject({ count: 2, totalCents: 200 });
  });

  it("keeps the numbers Carter gave", () => {
    expect(BANDAI_PRICES).toEqual({ unitCents: 100, bulkUnitCents: 85, bulkFrom: 20, maxAccounts: 200 });
  });
});
