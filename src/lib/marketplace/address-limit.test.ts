import { describe, expect, it } from "vitest";
import {
  ADDRESS_LIMIT_RISK,
  crowdedAddresses,
  crowdedEvent,
  crowdedSentence,
  mostOnOneAddress,
  sameRaffle,
  shipTo,
  type ShipAddress,
} from "@/lib/marketplace/address-limit";

const at = (patch: Partial<ShipAddress> = {}): ShipAddress => ({
  shipLine1: "1 Main St",
  shipLine2: null,
  shipCity: "Tulsa",
  shipState: "OK",
  shipPostalCode: "74103",
  ...patch,
});

describe("one address, however it's typed", () => {
  it("reads street words, unit words and a ZIP+4 the same", () => {
    const key = shipTo(at({ shipLine2: "Apt 4" })).key;
    for (const same of [
      at({ shipLine1: "1 Main Street", shipLine2: "Apt 4" }),
      at({ shipLine1: "1 MAIN ST.", shipLine2: "#4" }),
      at({ shipLine1: "1 Main St Unit 4" }),
      at({ shipLine1: "1 Main St", shipLine2: "Suite 4", shipPostalCode: "74103-4410" }),
      at({ shipLine1: "  1 main   st ", shipLine2: "apartment 4", shipCity: "TULSA" }),
    ]) {
      expect(shipTo(same).key).toBe(key);
    }
    expect(shipTo(at({ shipLine1: "12 North Elm Avenue" })).key).toBe(shipTo(at({ shipLine1: "12 N Elm Ave" })).key);
  });

  it("keeps another house, unit or ZIP apart", () => {
    const key = shipTo(at({ shipLine2: "Apt 4" })).key;
    expect(shipTo(at({ shipLine2: "Apt 5" })).key).not.toBe(key);
    expect(shipTo(at({ shipLine1: "11 Main St", shipLine2: "Apt 4" })).key).not.toBe(key);
    expect(shipTo(at({ shipLine2: "Apt 4", shipPostalCode: "74104" })).key).not.toBe(key);
    expect(shipTo(at()).key).not.toBe(key);
  });

  it("names the address as the buyer typed it", () => {
    expect(shipTo(at({ shipLine1: "1 Main Street ", shipLine2: "Apt 4" })).line).toBe("1 Main Street Apt 4, Tulsa, OK");
    expect(shipTo(at()).line).toBe("1 Main St, Tulsa, OK");
  });
});

describe("one raffle's wins", () => {
  const deadline = new Date("2026-12-05T05:59:00Z");
  const raffle = { siteKey: "target", sku: "93954435", name: "Prismatic ETB", deadline };
  const days = (n: number) => new Date(deadline.getTime() + n * 86_400_000);

  it("is one product on one retailer, deadlines within three days", () => {
    expect(sameRaffle(raffle, { ...raffle, deadline: days(2) })).toBe(true);
    expect(sameRaffle(raffle, { ...raffle, deadline: days(-3) })).toBe(true);
    expect(sameRaffle(raffle, { ...raffle, deadline: days(4) })).toBe(false);
    expect(sameRaffle(raffle, { ...raffle, siteKey: "walmart" })).toBe(false);
  });

  it("goes by SKU when both have one, and by name otherwise", () => {
    expect(sameRaffle(raffle, { ...raffle, sku: "93954436" })).toBe(false);
    expect(sameRaffle(raffle, { ...raffle, name: "Prismatic Booster Bundle" })).toBe(true);
    expect(sameRaffle(raffle, { ...raffle, sku: null, name: " prismatic etb" })).toBe(true);
    expect(sameRaffle({ ...raffle, sku: null }, { ...raffle, name: "Prismatic Booster Bundle" })).toBe(false);
  });
});

describe("wins per address", () => {
  const home = shipTo(at());
  const work = shipTo(at({ shipLine1: "9 Elm St", shipCity: "Norman", shipPostalCode: "73069" }));

  it("lets two through to one address, and warns at the third", () => {
    expect(crowdedAddresses([home, home], [])).toEqual([]);
    expect(crowdedAddresses([home, home, home], [])).toEqual([{ ...home, wins: 3, earlier: 0 }]);
    // Spread out, five is fine.
    expect(crowdedAddresses([home, home, work, work], [])).toEqual([]);
  });

  it("counts earlier claims at the addresses this one uses, and no others", () => {
    expect(crowdedAddresses([home], [home, home])).toEqual([{ ...home, wins: 1, earlier: 2 }]);
    expect(crowdedAddresses([home], [work, work, work])).toEqual([]);
    expect(crowdedAddresses([home, work], [home, work, work])).toEqual([{ ...work, wins: 1, earlier: 2 }]);
  });

  it("says how many, where, and what it risks", () => {
    expect(crowdedSentence({ ...home, wins: 3, earlier: 0 })).toBe("3 wins would ship to 1 Main St, Tulsa, OK.");
    expect(crowdedSentence({ ...home, wins: 1, earlier: 2 })).toBe(
      "3 wins would ship to 1 Main St, Tulsa, OK, counting 2 you already claimed.",
    );
    expect(crowdedEvent({ ...home, wins: 2, earlier: 2 })).toBe(
      "4 wins to 1 Main St, Tulsa, OK, past 2 per address. The buyer was told the extra ones are likely to be cancelled.",
    );
    expect(ADDRESS_LIMIT_RISK).toContain("up to the seller");
    expect(mostOnOneAddress([])).toBeNull();
    expect(mostOnOneAddress([{ ...home, wins: 3, earlier: 0 }, { ...work, wins: 1, earlier: 3 }])).toBe(4);
  });
});
