/**
 * "Add product" on Topps Products: a name is enough, because the page often isn't up until the
 * drop is. What's behind these: one product can't be posted twice whichever way its link was
 * copied, a link that isn't Topps's is refused, and a link is never invented where none was given.
 */
import { describe, expect, it } from "vitest";
import { EMPTY_SKU } from "@/lib/products/sku-input";
import { nameFromToppsLink, parseToppsProductInput, toppsLink } from "@/lib/products/topps-input";

const fields = (over: Partial<typeof EMPTY_SKU> = {}) => ({
  ...EMPTY_SKU,
  name: "2026 Topps Chrome Football Mega Box",
  ...over,
});

/** What it was saved under, or the error. */
const keptUnder = (over: Partial<typeof EMPTY_SKU>) => {
  const parsed = parseToppsProductInput(fields(over));
  return parsed.ok ? parsed.value.sku : parsed.error;
};

describe("toppsLink", () => {
  it("reads one product out of every way its link gets copied", () => {
    for (const link of [
      "https://shop.topps.com/products/2026-topps-chrome-football-mega-box",
      "https://www.topps.com/products/2026-topps-chrome-football-mega-box",
      "https://topps.com/products/2026-Topps-Chrome-Football-Mega-Box/",
      "http://www.topps.com/products/2026-topps-chrome-football-mega-box?variant=123&utm_source=x",
      "https://www.topps.com/collections/new/products/2026-topps-chrome-football-mega-box#top",
    ])
      expect(toppsLink(link)?.handle).toBe("2026-topps-chrome-football-mega-box");
  });

  it("keeps a product's link bare, and any other page of theirs as it was pasted", () => {
    expect(
      toppsLink("http://www.topps.com/collections/new/products/2026-chrome?utm_source=x#top"),
    ).toEqual({ url: "https://www.topps.com/products/2026-chrome", handle: "2026-chrome" });
    expect(toppsLink("https://www.topps.com/pages/release-calendar?month=12")).toEqual({
      url: "https://www.topps.com/pages/release-calendar?month=12",
      handle: null,
    });
  });

  it("keeps the odd ® in a handle, and another store's product apart from the US one's", () => {
    const encoded = "https://www.topps.com/products/topps-now%C2%AE-card-1";
    expect(toppsLink(encoded)).toEqual({ url: encoded, handle: "topps-now®-card-1" });
    expect(toppsLink("https://uk.topps.com/products/2026-chrome")?.handle).toBe("uk:2026-chrome");
    // A "%" that isn't an encoding is kept, not thrown on.
    expect(toppsLink("https://www.topps.com/products/100%-chrome")?.handle).toBe("100%-chrome");
  });

  it("refuses anything that isn't Topps's", () => {
    for (const raw of [
      "https://nottopps.com/products/2026-chrome",
      "https://topps.com.evil.example/products/2026-chrome",
      "https://www.target.com/p/x/-/A-12345678",
      "javascript:alert(1)",
      "2026-chrome",
      "",
    ])
      expect(toppsLink(raw)).toBeNull();
  });
});

describe("nameFromToppsLink", () => {
  it("offers the handle as words, and nothing for a page that isn't a product's", () => {
    expect(
      nameFromToppsLink("https://shop.topps.com/products/2026-topps-chrome-football-mega-box"),
    ).toBe("2026 Topps Chrome Football Mega Box");
    expect(nameFromToppsLink("https://uk.topps.com/products/2026-chrome")).toBe("2026 Chrome");
    expect(nameFromToppsLink("https://www.topps.com/pages/release-calendar")).toBeNull();
    expect(nameFromToppsLink("https://www.target.com/products/x")).toBeNull();
  });
});

describe("parseToppsProductInput", () => {
  it("takes a name alone, with no link, set, price, fee or image made up for it", () => {
    expect(parseToppsProductInput(fields({ name: "  2026  Chrome Mega " }))).toEqual({
      ok: true,
      value: {
        sku: "2026-chrome-mega",
        name: "2026 Chrome Mega",
        setName: "",
        url: null,
        priceCents: null,
        pasFeeCents: null,
        imageUrl: null,
      },
    });
  });

  it("keeps a linked product under its handle and any other under its set and name", () => {
    expect(keptUnder({ sku: "https://shop.topps.com/products/Chrome-Mega" })).toBe("chrome-mega");
    expect(keptUnder({ setName: "2026 Topps Chrome®", name: "Mega Box" })).toBe(
      "2026-topps-chrome-mega-box",
    );
    // The same box in two sets is two products.
    expect(keptUnder({ setName: "2026 Bowman", name: "Mega Box" })).toBe("2026-bowman-mega-box");
    // A page that isn't a product's still gives members something to open.
    const page = parseToppsProductInput(
      fields({ sku: "https://www.topps.com/pages/release", name: "Surprise drop" }),
    );
    expect(page).toMatchObject({
      ok: true,
      value: { sku: "surprise-drop", url: "https://www.topps.com/pages/release" },
    });
    // No letters or digits to make a handle from: kept under the name as it is.
    expect(keptUnder({ name: "東京" })).toBe("東京");
  });

  it("says what's wrong: no name, a link that isn't Topps's, a price that isn't one", () => {
    const error = (over: Partial<typeof EMPTY_SKU>) => {
      const parsed = parseToppsProductInput(fields(over));
      return parsed.ok ? null : parsed.error;
    };
    expect(error({ name: " " })).toBe("Give it a name.");
    expect(error({ sku: "https://www.target.com/p/x/-/A-12345678" })).toBe(
      "That isn't a link on topps.com. Paste the product's page, or leave it blank.",
    );
    expect(error({ price: "soon" })).toBe("That price isn't a number.");
    expect(error({ pasFee: "a tenner" })).toBe("That PAS fee isn't a number.");
    expect(error({ imageUrl: "http://example.com/x.png" })).toBe(
      "The image needs an https:// link.",
    );
  });
});
