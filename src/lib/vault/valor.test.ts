import { describe, expect, it } from "vitest";
import type { ExportableProfile } from "@/lib/vault/aycd";
import { toValorFile, toValorFileProfile } from "@/lib/vault/valor";
import { isValorExport, parseValorExport } from "@/lib/vault/valor-import";

/**
 * Valor's profile file, held to the keys, their order and the spelling of the ones Valor exports
 * -- and read back by the reader members' own Valor files go through, which is the closest thing
 * here to Valor's importer. Every value is made up, the card a published test number.
 */

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

const base: ExportableProfile = {
  id: ID,
  siteKey: "pokemon-center",
  name: "MP juniper 1",
  email: "win@example.com",
  firstName: "Mary Ann",
  lastName: "Public",
  phone: "4055550123",
  shipLine1: "1 Main St",
  shipLine2: "Apt 2",
  shipCity: "Norman",
  shipState: "OK",
  shipPostalCode: "73069",
  shipCountry: "US",
  sameBillingAndShipping: true,
  billFirstName: null,
  billLastName: null,
  billLine1: null,
  billLine2: null,
  billCity: null,
  billState: null,
  billPostalCode: null,
  billCountry: null,
  cardBrand: "Visa",
  cardExpMonth: "09",
  cardExpYear: "2030",
  onlyCheckoutOnce: true,
  matchNameOnCardAndAddress: true,
  cardNumber: "4111111111111111",
  cardCvv: "012",
};

const ownBilling: Partial<ExportableProfile> = {
  sameBillingAndShipping: false,
  billFirstName: "Pat",
  billLastName: "Payer",
  billLine1: "9 Other St",
  billCity: "Tulsa",
  billState: "TX",
  billPostalCode: "74103",
  billCountry: "US",
};

const profile = (over: Partial<ExportableProfile> = {}) => toValorFileProfile({ ...base, ...over });

describe("toValorFile", () => {
  it("writes the file exactly as Valor does: one object by id, on one line", () => {
    const address =
      '{"firstName":"Mary Ann","lastName":"Public","addressLine1":"1 Main St","addressLine2":"Apt 2","city":"Norman","countryName":"United States","countryCode":"US","state":"Oklahoma","zipCode":"73069"}';
    expect(toValorFile([base])).toBe(
      `{"${ID}":{"name":"MP juniper 1","email":"win@example.com","phoneNumber":"405-555-0123",` +
        `"billingSameAsShipping":true,"oneCheckout":true,"quickTask":false,` +
        `"card":{"holder":"Mary Ann Public","number":"4111 1111 1111 1111","expiration":"09/30","cvv":"012","type":"visa"},` +
        `"shipping":${address},"billing":${address},"id":"${ID}","totalSpent":0,"selected":false}}`,
    );
  });

  it("reads back as the same profiles, in the same order", () => {
    const other = {
      ...base,
      ...ownBilling,
      id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
      name: "MP rook 1",
      email: "win2@example.com",
    };
    const text = toValorFile([base, other]);
    expect(isValorExport(text)).toBe(true);
    const { profiles, issues } = parseValorExport(text);
    expect(issues).toEqual([]);
    expect(profiles).toMatchObject([
      {
        sourceName: "MP juniper 1",
        email: "win@example.com",
        firstName: "Mary Ann",
        lastName: "Public",
        phone: "4055550123",
        shipLine1: "1 Main St",
        shipLine2: "Apt 2",
        shipCity: "Norman",
        shipState: "OK",
        shipPostalCode: "73069",
        sameBillingAndShipping: true,
        cardNumber: "4111111111111111",
        cardExpMonth: "09",
        cardExpYear: "2030",
        cardCvv: "012",
        onlyCheckoutOnce: true,
      },
      {
        sourceName: "MP rook 1",
        email: "win2@example.com",
        sameBillingAndShipping: false,
        billFirstName: "Pat",
        billLastName: "Payer",
        billLine1: "9 Other St",
        billCity: "Tulsa",
        billState: "TX",
        billPostalCode: "74103",
      },
    ]);
  });

  it("puts the billing name on the card, and its own billing address beside it", () => {
    const { card, billing, shipping, billingSameAsShipping } = profile(ownBilling);
    expect(card.holder).toBe("Pat Payer");
    expect(billingSameAsShipping).toBe(false);
    expect(billing).toMatchObject({ addressLine1: "9 Other St", state: "Texas" });
    expect(shipping).toMatchObject({ addressLine1: "1 Main St", state: "Oklahoma" });
  });

  it("never leaves the phone blank, which Valor refuses the whole file over", () => {
    // Pokémon Center's "make one up at checkout"; elsewhere the number the AYCD file gives.
    expect(profile({ phone: null }).phoneNumber).toBe("0");
    expect(profile({ phone: " " }).phoneNumber).toBe("0");
    expect(profile({ siteKey: "target", phone: null }).phoneNumber).toMatch(/^\d{3}-\d{3}-\d{4}$/);
  });

  it("spaces an Amex as Valor does", () => {
    expect(profile({ cardNumber: "378282246310005", cardCvv: "1234" }).card).toMatchObject({
      number: "3782 822463 10005",
      type: "amex",
      cvv: "1234",
    });
  });
});
