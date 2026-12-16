import { describe, expect, it } from "vitest";
import type { ExportableProfile } from "@/lib/vault/aycd";
import {
  MAKEBOT_HEADER,
  toMakebotCsv,
  toMakebotMailboxes,
  toMakebotRow,
} from "@/lib/vault/makebot";

/**
 * The file Makebot exported (2026-12-15): a test profile on the 4242 test card. As it came, but
 * for the email's domain, since this repo is public.
 */
const MAKEBOTS_OWN_FILE =
  "profileName,firstName,lastName,email,address1,address2,city,state,zipcode,country,phoneNumber,ccNumber,ccMonth,ccYear,cvv\n" +
  "uncle1,Taro,Yamada,taroyamada12@example.com,100 Main St,,Tokyo,東京都,150-0001,JP,09099887766,4242424242424242,10,30,004\n";

const profile = (over: Partial<ExportableProfile> = {}): ExportableProfile => ({
  id: "0b6f0f0c-6b7c-4a53-9a53-000000000001",
  siteKey: "topps",
  name: "okie1",
  email: "okie@example.com",
  firstName: "Test",
  lastName: "Member",
  phone: "(405) 555-0101",
  shipLine1: "1 Main St",
  shipLine2: "Apt 2",
  shipCity: "Tulsa",
  shipState: "OK",
  shipPostalCode: "74103",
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
  cardExpMonth: "4",
  cardExpYear: "2030",
  onlyCheckoutOnce: false,
  matchNameOnCardAndAddress: true,
  cardNumber: "4242 4242 4242 4242",
  cardCvv: "004",
  ...over,
});

describe("toMakebotCsv", () => {
  it("writes the file Makebot itself exported, byte for byte, from the same profile", () => {
    expect(
      toMakebotCsv([
        profile({
          name: "uncle1",
          firstName: "Taro",
          lastName: "Yamada",
          email: "taroyamada12@example.com",
          phone: "09099887766",
          shipLine1: "100 Main St",
          shipLine2: null,
          shipCity: "Tokyo",
          shipState: "東京都",
          shipPostalCode: "150-0001",
          shipCountry: "JP",
          cardExpMonth: "10",
        }),
      ]),
    ).toBe(MAKEBOTS_OWN_FILE);
  });

  it("writes a US profile with two-letter codes, digits for a phone, and a two-digit expiry", () => {
    expect(toMakebotRow(profile({ shipState: "Oklahoma", shipCountry: "United States" }))).toEqual({
      profileName: "okie1",
      firstName: "Test",
      lastName: "Member",
      email: "okie@example.com",
      address1: "1 Main St",
      address2: "Apt 2",
      city: "Tulsa",
      state: "OK",
      zipcode: "74103",
      country: "US",
      phoneNumber: "4055550101",
      ccNumber: "4242424242424242",
      ccMonth: "04",
      ccYear: "30",
      cvv: "004",
    });
  });

  it("gives a profile with no phone a number, the same one every time, never Valor's 0", () => {
    const first = toMakebotRow(profile({ phone: null })).phoneNumber;
    expect(first).toMatch(/^\d{10}$/);
    expect(toMakebotRow(profile({ phone: "0" })).phoneNumber).toBe(first);
  });

  it("keeps every row to its columns: no value brings a comma, a quote or a line of its own", () => {
    const csv = toMakebotCsv([
      profile({ shipLine1: '1 Main St, "Rear"\r\nUnit 4', shipCity: " Tulsa,  OK " }),
      profile({ name: "okie2" }),
    ]);
    const lines = csv.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    for (const line of lines) expect(line.split(",")).toHaveLength(MAKEBOT_HEADER.length);
    expect(lines[1].split(",")[4]).toBe("1 Main St Rear Unit 4");
    expect(lines[1].split(",")[6]).toBe("Tulsa OK");
  });

  it("is the header alone for nobody", () => {
    expect(toMakebotCsv([])).toBe(`${MAKEBOT_HEADER.join(",")}\n`);
  });
});

describe("toMakebotMailboxes", () => {
  it("writes host:port:email:password, one a line, as CrispHeinz gave the two", () => {
    expect(
      toMakebotMailboxes([
        { host: "imap.gmail.com", port: 993, email: "a@gmail.com", password: "abcdefghijklmnop" },
        { host: "imap.mail.me.com", port: 993, email: "b@me.com", password: "abcd-efgh-ijkl-mnop" },
      ]),
    ).toBe(
      "imap.gmail.com:993:a@gmail.com:abcdefghijklmnop\n" +
        "imap.mail.me.com:993:b@me.com:abcd-efgh-ijkl-mnop\n",
    );
  });

  it("drops the spaces a provider shows an app password with, and keeps ones a member chose", () => {
    const [google, own] = toMakebotMailboxes([
      { host: "imap.gmail.com", port: 993, email: "a@x.com", password: "abcd efgh ijkl mnop" },
      { host: "imap.example.com", port: 1993, email: "b@x.com", password: "my own phrase" },
    ]).split("\n");
    expect(google).toBe("imap.gmail.com:993:a@x.com:abcdefghijklmnop");
    expect(own).toBe("imap.example.com:1993:b@x.com:my own phrase");
  });

  it("is empty for nobody", () => {
    expect(toMakebotMailboxes([])).toBe("");
  });
});
