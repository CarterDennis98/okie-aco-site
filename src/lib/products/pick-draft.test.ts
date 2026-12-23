import { describe, expect, it } from "vitest";
import { draftOf, pickFrom, qtyIn, sharedQty } from "@/lib/products/pick-draft";
import type { Choice } from "@/lib/products/selection";

const LISTED = ["a", "b", "c"];
const choice = (over: Partial<Choice> = {}): Choice => ({
  all: true,
  profileIds: [],
  qty: null,
  profileQty: {},
  ...over,
});
/** Opened and saved untouched. */
const untouched = (before: Choice, maxQty: number | null = null) =>
  pickFrom(draftOf(before, LISTED, maxQty), before, LISTED, maxQty);

describe("a pick's draft", () => {
  it("starts with nothing ticked on a product that's off, and saves that as off", () => {
    const draft = draftOf(undefined, LISTED);
    expect(draft).toMatchObject({ all: false, picked: [] });
    expect(pickFrom(draft, undefined, LISTED)).toBeNull();
  });

  it("comes back as it went in when nothing is changed", () => {
    for (const before of [
      choice(),
      choice({ qty: 4 }),
      choice({ all: false, profileIds: ["a", "c"] }),
      choice({ profileQty: { b: 5 } }),
      choice({ qty: 3, profileQty: { b: 5 } }),
    ]) {
      expect(untouched(before)).toEqual(before);
    }
    expect(untouched(choice({ qty: 2 }), 1)).toEqual(choice({ qty: 2 }));
  });

  it("ticks every listed profile for a pick of all, and keeps the ones added later", () => {
    const draft = draftOf(choice(), LISTED);
    expect(draft.picked).toEqual(LISTED);
    expect(pickFrom({ ...draft, all: false }, choice(), LISTED)).toEqual(
      choice({ all: false, profileIds: LISTED }),
    );
  });

  it("keeps a switched-off profile's tick and qty, though it isn't listed", () => {
    const before = choice({ all: false, profileIds: ["a", "off"], profileQty: { off: 5 } });
    const draft = draftOf(before, LISTED);
    expect(draft.picked).toEqual(["a"]);
    expect(
      pickFrom({ ...draft, picked: ["a", "b"], own: { ...draft.own, b: 3 } }, before, LISTED),
    ).toEqual(choice({ all: false, profileIds: ["a", "b", "off"], profileQty: { off: 5, b: 3 } }));
    // Unticking every one that's listed is still off.
    expect(pickFrom({ ...draft, picked: [] }, before, LISTED)).toBeNull();
  });

  it("holds one qty for all, or a number of its own for each that differs", () => {
    const draft = draftOf(choice({ qty: 4, profileQty: { b: 1 } }), LISTED);
    expect(LISTED.map((id) => qtyIn(draft, id))).toEqual([4, 1, 4]);
    expect(sharedQty(draft)).toBeNull();
    // Every ticked profile at one number again is the pick's number, not one each.
    const agreed = { ...draft, own: { a: 1, b: 1, c: 1 } };
    expect(sharedQty(agreed)).toBe(1);
    expect(pickFrom(agreed, choice(), LISTED)).toEqual(choice({ qty: 1 }));
    // One that's no longer ticked doesn't count, and its number goes.
    expect(pickFrom({ ...draft, all: false, picked: ["a", "c"] }, choice(), LISTED)).toEqual(
      choice({ all: false, profileIds: ["a", "c"], qty: 4 }),
    );
  });

  it("starts at the product's limit where that's lower, and saves the default as none picked", () => {
    expect(draftOf(undefined, LISTED, 1).qty).toBe(1);
    expect(draftOf(undefined, LISTED, 5).qty).toBe(2);
    const draft = draftOf(choice(), LISTED, 1);
    expect(pickFrom({ ...draft, qty: 1 }, choice(), LISTED, 1)?.qty).toBeNull();
    expect(pickFrom({ ...draft, qty: 2 }, choice(), LISTED, 1)?.qty).toBe(2);
  });
});
