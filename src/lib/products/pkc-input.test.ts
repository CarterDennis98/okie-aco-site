/**
 * "Add product" on Pokémon Center Products: the item number typed or read out of a pasted link,
 * and the same rules as a Target product for the rest. The link members follow is built from
 * the number, so it can't disagree with it.
 */
import { describe, expect, it } from "vitest";
import { parsePkcProductInput, pkcProductUrl, pkcSku } from "@/lib/products/pkc-input";
import { EMPTY_SKU } from "@/lib/products/sku-input";

const fields = (over: Partial<typeof EMPTY_SKU> = {}) => ({
  ...EMPTY_SKU,
  sku: "10-10425-120",
  name: "Test Elite Trainer Box",
  setName: "Test Set",
  ...over,
});

describe("pkcSku", () => {
  it("takes an item number as typed, or reads it out of a product link", () => {
    expect(pkcSku(" 10-10425-120 ")).toBe("10-10425-120");
    expect(pkcSku("290-80545")).toBe("290-80545");
    for (const link of [
      "https://www.pokemoncenter.com/product/10-10425-120/pokemon-tcg-test-box",
      "https://pokemoncenter.com/product/10-10425-120",
      "https://www.pokemoncenter.com/en-us/product/10-10425-120/test?ref=home",
      "http://www.pokemoncenter.com/product/10-10425-120#reviews",
    ])
      expect(pkcSku(link)).toBe("10-10425-120");
  });

  it("refuses anything else: another site's link, a search, spaces, commas", () => {
    for (const raw of [
      "https://www.target.com/p/test/-/A-12345678",
      "https://www.pokemoncenter.com/search/elite",
      "https://evil.example/pokemoncenter.com/product/10-10425-120",
      "10 10425 120",
      "10-10425-120, 10-10451-115",
      "-10425",
      "ab",
    ])
      expect(pkcSku(raw)).toBeNull();
  });
});

describe("parsePkcProductInput", () => {
  it("builds the product page link from the number, and keeps a blank price, fee and image blank", () => {
    expect(
      parsePkcProductInput(
        fields({ sku: "https://www.pokemoncenter.com/product/10-10425-120/x", name: "  A   B " }),
      ),
    ).toEqual({
      ok: true,
      value: {
        sku: "10-10425-120",
        name: "A B",
        setName: "Test Set",
        url: pkcProductUrl("10-10425-120"),
        priceCents: null,
        pasFeeCents: null,
        imageUrl: null,
      },
    });
    expect(pkcProductUrl("10-10425-120")).toBe(
      "https://www.pokemoncenter.com/product/10-10425-120",
    );
  });

  it("reads the price, a PAS fee of $0, and an https image", () => {
    const parsed = parsePkcProductInput(
      fields({ price: "$49.99", pasFee: "0", imageUrl: "https://example.com/box.png" }),
    );
    expect(parsed).toMatchObject({
      ok: true,
      value: { priceCents: 4999, pasFeeCents: 0, imageUrl: "https://example.com/box.png" },
    });
  });

  it("says the first thing wrong", () => {
    const cases: [Partial<typeof EMPTY_SKU>, string][] = [
      [{ sku: " " }, "What's the SKU?"],
      [
        { sku: "https://www.target.com/p/x/-/A-1" },
        "That isn't a Pokémon Center SKU. Type one like 10-10425-120, or paste the product link.",
      ],
      [{ name: " " }, "Give it a name."],
      [{ name: "x".repeat(121) }, "That name is too long."],
      [{ setName: "" }, "Which set is it in?"],
      [{ price: "0" }, "That price isn't a number."],
      [{ price: "forty" }, "That price isn't a number."],
      [{ pasFee: "-1" }, "That PAS fee isn't a number."],
      [{ imageUrl: "http://example.com/box.png" }, "The image needs an https:// link."],
      [{ imageUrl: "javascript:alert(1)" }, "The image needs an https:// link."],
    ];
    for (const [over, error] of cases)
      expect(parsePkcProductInput(fields(over))).toEqual({ ok: false, error });
  });
});
