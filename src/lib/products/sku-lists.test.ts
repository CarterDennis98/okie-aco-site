/**
 * Who posts on each retailer's SKU page. The rule with money behind it: Pokémon Center's SKUs
 * decide the operator's own Valor export, so only a full admin posts them; Topps's are its
 * runner's to say, and nobody else's runner's.
 */
import { describe, expect, it } from "vitest";
import { SKU_LISTS, mayPostSkus, skuListFor } from "@/lib/products/sku-lists";

const admin = { isAdmin: true, adminSites: "all" as const };
const runner = (...sites: string[]) => ({ isAdmin: false, adminSites: sites });

describe("mayPostSkus", () => {
  it("lets a full admin post on every list", () => {
    for (const list of Object.values(SKU_LISTS)) expect(mayPostSkus(admin, list)).toBe(true);
  });

  it("lets Topps's runner post on Topps, and no runner on Pokémon Center", () => {
    const { topps, "pokemon-center": pkc } = SKU_LISTS;
    expect(mayPostSkus(runner("topps"), topps)).toBe(true);
    expect(mayPostSkus(runner("walmart", "pokemon-center"), topps)).toBe(false);
    expect(mayPostSkus(runner("pokemon-center", "topps"), pkc)).toBe(false);
  });

  it("lets no member post anywhere", () => {
    for (const list of Object.values(SKU_LISTS)) expect(mayPostSkus(runner(), list)).toBe(false);
  });
});

describe("skuListFor", () => {
  it("finds a retailer's list, and none for one without", () => {
    expect(skuListFor("topps")?.path).toBe("/dashboard/products/topps");
    for (const site of ["target", "walmart", "", "constructor"])
      expect(skuListFor(site)).toBeNull();
  });
});
