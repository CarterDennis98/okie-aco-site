import { describe, expect, it } from "vitest";
import { dialablePhone, toAycdProfile, type ExportableProfile } from "@/lib/vault/aycd";
import { normalizePhone } from "@/lib/vault/profile-input";
import { SHIKARI_HEADER, toShikariCsv, toShikariRow } from "@/lib/vault/shikari";

/**
 * Shikari's profile CSV, held to the header its files carry and to how they spell each value.
 * Every value here is made up, the card a published test number.
 */

/** The header of every Shikari profile file seen, verbatim. */
const HEADER_LINE =
  "profile_name,first_name,last_name,email,phone_num,cc_number,cc_exp_month,cc_exp_year,cc_cvv,shipping_street,shipping_street_2,shipping_city,shipping_state,shipping_zip_code,shipping_country,billing_first_name,billing_last_name,billing_street,billing_street_2,billing_city,billing_state,billing_zip_code,billing_country";

const base: ExportableProfile = {
  id: "0f8fad5b-d9cb-469f-a165-70867728950e",
  siteKey: "target",
  name: "MP juniper 1",
  email: "win@example.com",
  firstName: "Mary Ann",
  lastName: "Public",
  phone: "4055550123",
  shipLine1: "1 Main St",
  shipLine2: null,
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

const row = (over: Partial<ExportableProfile> = {}) => toShikariRow({ ...base, ...over });
const line = (over: Partial<ExportableProfile> = {}) =>
  toShikariCsv([{ ...base, ...over }]).split("\r\n")[1];

describe("toShikariCsv", () => {
  it("writes the file as Shikari's are: its header, a line each, and CRLF after every one", () => {
    expect(SHIKARI_HEADER.join(",")).toBe(HEADER_LINE);
    expect(toShikariCsv([base, { ...base, name: "MP rook 1", shipLine2: "Apt 2" }])).toBe(
      [
        HEADER_LINE,
        "MP juniper 1,Mary Ann,Public,win@example.com,4055550123,4111111111111111,9,2030,012,1 Main St,,Norman,OK,73069,US,Mary Ann,Public,1 Main St,,Norman,OK,73069,US",
        "MP rook 1,Mary Ann,Public,win@example.com,4055550123,4111111111111111,9,2030,012,1 Main St,Apt 2,Norman,OK,73069,US,Mary Ann,Public,1 Main St,Apt 2,Norman,OK,73069,US",
        "",
      ].join("\r\n"),
    );
  });

  it("keeps a billing address of its own apart from the shipping one", () => {
    expect(
      row({
        sameBillingAndShipping: false,
        billFirstName: "Pat",
        billLastName: "Payer",
        billLine1: "9 Other St",
        billCity: "Dallas",
        billState: "TX",
        billPostalCode: "75201",
        billCountry: "US",
      }),
    ).toMatchObject({
      first_name: "Mary Ann",
      shipping_street: "1 Main St",
      shipping_state: "OK",
      billing_first_name: "Pat",
      billing_last_name: "Payer",
      billing_street: "9 Other St",
      billing_street_2: "",
      billing_city: "Dallas",
      billing_state: "TX",
      billing_zip_code: "75201",
      billing_country: "US",
    });
  });

  it("writes the month with no leading zero, and only that zero", () => {
    expect(["01", "09", "10", "12"].map((m) => row({ cardExpMonth: m }).cc_exp_month)).toEqual([
      "1",
      "9",
      "10",
      "12",
    ]);
  });

  it("gives ten bare digits for a phone, whatever it was saved as", () => {
    expect(row({ phone: "(405) 555-0123" }).phone_num).toBe("4055550123");
    expect(row({ phone: "+1 405 555 0123" }).phone_num).toBe("4055550123");
  });

  it('never sends Valor\'s "0", on Pokémon Center either: Shikari would dial it', () => {
    for (const siteKey of ["pokemon-center", "target", "premium-bandai"]) {
      for (const phone of [null, "", "0"]) {
        const sent = row({ siteKey, phone }).phone_num;
        expect(normalizePhone(sent), `${siteKey} with ${JSON.stringify(phone)}`).toBe(sent);
        expect(sent).toHaveLength(10);
      }
    }
    // The same one every time, and the one the AYCD file gives off Valor.
    const missing = { ...base, phone: null };
    expect(row({ phone: null }).phone_num).toBe(toAycdProfile(missing).shippingAddress.phone);
    expect(dialablePhone(missing)).toBe(dialablePhone(missing));
  });

  it("quotes a value only when it holds a comma or a quote", () => {
    expect(line({ shipLine1: "1 Main St, Apt 2" })).toContain(',"1 Main St, Apt 2",');
    expect(line({ shipLine1: 'The "Annex"' })).toContain(',"The ""Annex""",');
    expect(line()).not.toContain('"');
  });

  it("never starts a value with what a spreadsheet would run as a formula", () => {
    const cells = line({
      firstName: '=HYPERLINK("http://example.com")',
      lastName: "@SUM(A1)",
      shipLine1: "\t+1 Main St",
      shipCity: "-Norman",
    });
    expect(cells).not.toMatch(/(^|,)"?[=+\-@\t]/);
    expect(cells).toContain(",SUM(A1),");
    expect(cells).toContain(",1 Main St,");
  });
});
