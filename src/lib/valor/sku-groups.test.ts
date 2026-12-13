/**
 * The "ACO - <SKUs>" groups: one per combination of SKUs signed up for, named for its SKUs in
 * page order, and found again by that name however Valor or the operator spaced it.
 */
import { describe, expect, it } from "vitest";
import { groupKey } from "@/lib/valor/format";
import {
  comboKey,
  groupBySkus,
  isSkuGroupName,
  skuGroupKey,
  skuGroupName,
} from "@/lib/valor/sku-groups";

describe("skuGroupName and skuGroupKey", () => {
  it("names a group for its SKUs and finds it again however it's spaced or cased", () => {
    const name = skuGroupName(["10-10425-120", "10-10451-115"]);
    expect(name).toBe("ACO - 10-10425-120, 10-10451-115");
    expect(skuGroupKey(name)).toBe("10-10425-120,10-10451-115");
    expect(skuGroupKey("aco-10-10425-120 ,10-10451-115 ")).toBe("10-10425-120,10-10451-115");
    expect(skuGroupKey(name)).toBe(comboKey(["10-10425-120", "10-10451-115"]));
  });

  it("keeps apart combinations a looser match would make one", () => {
    expect(groupKey("ACO - AB1, C22")).toBe(groupKey("ACO - A, B1C22"));
    expect(skuGroupKey("ACO - AB1, C22")).not.toBe(skuGroupKey("ACO - A, B1C22"));
  });

  it("is only for names starting with “ACO -” and something after", () => {
    for (const name of ["PKC ACO - Resi", "PKC Personal - ISP", "ACO -", "ACO Main", "test"]) {
      expect(isSkuGroupName(name)).toBe(false);
      expect(skuGroupKey(name)).toBeNull();
    }
    expect(isSkuGroupName("  aco -10-10425-120")).toBe(true);
  });
});

describe("groupBySkus", () => {
  it("groups by combination in page order, a shorter one first, and sets aside who signed up for nothing", () => {
    const { groups, idle } = groupBySkus(
      [
        { item: 1, skus: ["C", "A"] },
        { item: 2, skus: ["B"] },
        { item: 3, skus: [] },
        { item: 4, skus: ["A"] },
        { item: 5, skus: ["A", "C", "A"] },
        { item: 6, skus: ["A", "B"] },
      ],
      ["A", "B", "C"],
    );
    expect(groups).toEqual([
      { skus: ["A"], members: [4] },
      { skus: ["A", "B"], members: [6] },
      { skus: ["A", "C"], members: [1, 5] },
      { skus: ["B"], members: [2] },
    ]);
    expect(idle).toEqual([3]);
  });

  it("follows the page's order, not the SKUs' own, and puts one no longer posted last", () => {
    const { groups } = groupBySkus(
      [
        { item: "x", skus: ["10-1", "10-9"] },
        { item: "y", skus: ["99-0"] },
        { item: "z", skus: ["10-9"] },
      ],
      ["10-9", "10-1"],
    );
    expect(groups.map((g) => g.skus)).toEqual([["10-9"], ["10-9", "10-1"], ["99-0"]]);
  });
});
