import { describe, expect, it } from "vitest";
import {
  MARKET_SITES,
  TRACKED_SITES,
  parseListingInput,
  parseListingTerms,
  productTitle,
  tracksOrderEmails,
  unitsPerCheckout,
  type ListingFields,
} from "@/lib/marketplace/listing-input";
import { toZonedInput } from "@/lib/raffles/time";

const NOW = new Date("2026-12-03T18:00:00Z");
const hours = (n: number) => toZonedInput(new Date(NOW.getTime() + n * 3_600_000));

function fields(patch: Partial<ListingFields> = {}): ListingFields {
  return {
    site: "target",
    name: "  Pokémon TCG: Prismatic   Evolutions Elite Trainer Box ",
    setName: "",
    sku: "",
    url: "https://www.target.com/p/pokemon-prismatic-etb/-/A-93954435",
    imageUrl: "",
    qty: "2",
    price: "$49.99",
    fee: "25",
    deadline: hours(24),
    note: "",
    count: "3",
    accounts: "",
    ...patch,
  };
}

describe("parseListingInput", () => {
  it("reads a listing, taking the SKU from a Target link", () => {
    const result = parseListingInput(fields(), NOW);
    expect(result).toMatchObject({
      ok: true,
      value: {
        siteKey: "target",
        name: "Pokémon TCG: Prismatic Evolutions Elite Trainer Box",
        sku: "93954435",
        qty: 2,
        priceCents: 4999,
        feeCents: 2500,
        accounts: [null, null, null],
      },
    });
  });

  it("makes one listing per winning account, each once", () => {
    const result = parseListingInput(
      fields({ accounts: "Win1@icloud.com\nwin2@icloud.com\nwin1@icloud.com", count: "9" }),
      NOW,
    );
    expect(result.ok && result.value.accounts).toEqual(["win1@icloud.com", "win2@icloud.com"]);
    expect(parseListingInput(fields({ accounts: "win1@icloud.com\nnot-an-email" }), NOW)).toMatchObject({ ok: false });
  });

  it("keeps the link to the retailer the win is on", () => {
    expect(parseListingTerms(fields({ url: "https://evil.example.com/p/x" }), NOW)).toMatchObject({ ok: false });
    expect(parseListingTerms(fields({ url: "http://www.target.com/p/x/-/A-1234567" }), NOW)).toMatchObject({ ok: false });
    expect(
      parseListingTerms(
        fields({ site: "pokemon-center", url: "https://www.pokemoncenter.com/product/10-10425-120", sku: "10-10425-120" }),
        NOW,
      ),
    ).toMatchObject({ ok: true, value: { siteKey: "pokemon-center", sku: "10-10425-120" } });
    expect(parseListingTerms(fields({ site: "walmart" }), NOW)).toMatchObject({ ok: false });
  });

  it("takes a link pasted into the name -- Target's Share copies both -- out of it, as the product's page", () => {
    const shared =
      "One Piece Card Game: Heroines - Gift Collection https://www.target.com/p/one-piece-heroines/-/A-1012363468#lnk=sametab";
    expect(parseListingTerms(fields({ name: shared, url: "" }), NOW)).toMatchObject({
      ok: true,
      value: {
        name: "One Piece Card Game: Heroines - Gift Collection",
        url: "https://www.target.com/p/one-piece-heroines/-/A-1012363468",
        sku: "1012363468",
      },
    });
    // A link typed in is the page; the pasted one still leaves the name.
    expect(parseListingTerms(fields({ name: "ETB https://www.target.com/p/a/-/A-111111" }), NOW)).toMatchObject({
      ok: true,
      value: { name: "ETB", url: "https://www.target.com/p/pokemon-prismatic-etb/-/A-93954435" },
    });
    // Another site's link leaves the name too, without becoming the page; so does what wrapped it.
    expect(parseListingTerms(fields({ name: "ETB (https://example.com/etb).", url: "" }), NOW)).toMatchObject({
      ok: true,
      value: { name: "ETB", url: null },
    });
    expect(
      parseListingTerms(fields({ name: "ETB", setName: "151 | https://www.target.com/p/b/-/A-222222", url: "" }), NOW),
    ).toMatchObject({ ok: true, value: { setName: "151", url: "https://www.target.com/p/b/-/A-222222" } });
    // A link alone isn't a name.
    expect(parseListingTerms(fields({ name: "https://www.target.com/p/a/-/A-111111" }), NOW)).toEqual({
      ok: false,
      error: "Name the product.",
    });
    // A name with no link in it is left as typed, dashes and all.
    expect(parseListingTerms(fields({ name: "Booster Box -" }), NOW)).toMatchObject({
      ok: true,
      value: { name: "Booster Box -" },
    });
    // And a typed link loses the share's "#lnk=sametab" too.
    expect(parseListingTerms(fields({ url: "https://www.target.com/p/x/-/A-93954435#lnk=sametab" }), NOW)).toMatchObject({
      ok: true,
      value: { url: "https://www.target.com/p/x/-/A-93954435" },
    });
  });

  it("takes Premium Bandai lottery wins, by its own links and item codes", () => {
    const bandai = (patch: Partial<ListingFields>) =>
      parseListingTerms(fields({ site: "premium-bandai", name: "MG 1/100 Gundam Aerial", url: "", ...patch }), NOW);
    expect(bandai({ url: "https://p-bandai.com/us/item/N2753591001", sku: "N2753591001" })).toMatchObject({
      ok: true,
      value: { siteKey: "premium-bandai", sku: "N2753591001", url: "https://p-bandai.com/us/item/N2753591001" },
    });
    // No link and no code is fine: the name is enough.
    expect(bandai({})).toMatchObject({ ok: true, value: { siteKey: "premium-bandai", sku: null, url: null } });
    expect(bandai({ url: "https://www.target.com/p/x/-/A-1234567" })).toEqual({
      ok: false,
      error: "The link should be the product's page on Premium Bandai.",
    });
    expect(bandai({ sku: "N 275" })).toEqual({ ok: false, error: "That doesn't look like a Premium Bandai item number." });
  });

  it("knows whose order emails are read", () => {
    expect(tracksOrderEmails("target")).toBe(true);
    expect(tracksOrderEmails("pokemon-center")).toBe(true);
    expect(tracksOrderEmails("premium-bandai")).toBe(false);
    // Every retailer the reader knows is one listings can be on.
    expect(TRACKED_SITES.every((site) => MARKET_SITES.some((s) => s.key === site))).toBe(true);
  });

  it("wants a real price, fee and deadline", () => {
    expect(parseListingTerms(fields({ price: "" }), NOW)).toMatchObject({ ok: false });
    expect(parseListingTerms(fields({ fee: "0" }), NOW)).toMatchObject({ ok: false });
    expect(parseListingTerms(fields({ qty: "11" }), NOW)).toMatchObject({ ok: false });
    expect(parseListingTerms(fields({ deadline: hours(0.1) }), NOW)).toMatchObject({ ok: false });
    expect(parseListingTerms(fields({ deadline: hours(24 * 31) }), NOW)).toMatchObject({ ok: false });
    expect(parseListingTerms(fields({ deadline: "tomorrow" }), NOW)).toMatchObject({ ok: false });
  });

  it("caps a bulk post", () => {
    expect(parseListingInput(fields({ count: "51" }), NOW)).toMatchObject({ ok: false });
    expect(parseListingInput(fields({ count: "50" }), NOW)).toMatchObject({ ok: true });
    expect(parseListingInput(fields({ count: "" }), NOW)).toMatchObject({ ok: true, value: { accounts: [null] } });
  });

  it("keeps the product's set, when there is one", () => {
    expect(parseListingTerms(fields({ name: "ETB", setName: "  30th   Celebration " }), NOW)).toMatchObject({
      ok: true,
      value: { name: "ETB", setName: "30th Celebration" },
    });
    expect(parseListingTerms(fields({ setName: "  " }), NOW)).toMatchObject({ ok: true, value: { setName: null } });
    expect(parseListingTerms(fields({ setName: "x".repeat(81) }), NOW)).toMatchObject({ ok: false });
  });
});

describe("unitsPerCheckout", () => {
  it("says what one win buys", () => {
    expect(unitsPerCheckout(1)).toBe("1 unit per checkout");
    expect(unitsPerCheckout(2)).toBe("2 units per checkout");
  });
});

describe("productTitle", () => {
  it("puts the set before the name", () => {
    expect(productTitle({ name: "ETB", setName: "30th Celebration" })).toBe("30th Celebration ETB");
    expect(productTitle({ name: "ETB", setName: null })).toBe("ETB");
    expect(productTitle({ name: "ETB" })).toBe("ETB");
  });

  it("doesn't say the set twice", () => {
    expect(productTitle({ name: "Prismatic Evolutions ETB", setName: "prismatic evolutions" })).toBe(
      "Prismatic Evolutions ETB",
    );
    expect(productTitle({ name: "Pokemon TCG: Pokémon 151 Booster Bundle", setName: "Pokémon 151" })).toBe(
      "Pokemon TCG: Pokémon 151 Booster Bundle",
    );
  });
});
