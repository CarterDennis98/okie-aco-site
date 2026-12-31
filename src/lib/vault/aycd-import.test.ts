import { describe, expect, it, vi } from "vitest";
import {
  checkProfiles,
  parseAccountList,
  parseAycdExport,
  planImport,
  type ExistingAccount,
  type ParsedProfile,
} from "@/lib/vault/aycd-import";
import { ACCOUNT_FORMAT_KEYS } from "@/lib/vault/account-format";
import { toAccountList, toAycdProfile } from "@/lib/vault/aycd";
import { cardSignature } from "@/lib/vault/card";

/**
 * The round trip is the property that matters: whatever the admin export writes, the
 * member import must read back to the same values. These build a profile, run it through
 * `toAycdProfile`, and parse the result.
 */

const profile = {
  id: "cm0a1b2c3d4e5f6g7h8i9j0k",
  siteKey: "target",
  name: "carter - 3",
  email: "buyer@example.com",
  firstName: "Jane",
  lastName: "Q Public",
  phone: "4055550123",
  shipLine1: "123 Main St",
  shipLine2: "Apt 5",
  shipCity: "Norman",
  shipState: "OK",
  shipPostalCode: "73069",
  shipCountry: "US",
  sameBillingAndShipping: true,
  billFirstName: null as string | null,
  billLastName: null as string | null,
  billLine1: null as string | null,
  billLine2: null as string | null,
  billCity: null as string | null,
  billState: null as string | null,
  billPostalCode: null as string | null,
  billCountry: null as string | null,
  onlyCheckoutOnce: false,
  matchNameOnCardAndAddress: true,
  cardBrand: "Visa",
  cardExpMonth: "07",
  cardExpYear: "2030",
  cardNumber: "4111111111111111",
  cardCvv: "123",
};

function exported(overrides: Partial<typeof profile> = {}) {
  return JSON.stringify([toAycdProfile({ ...profile, ...overrides })]);
}

describe("parseAycdExport", () => {
  it("round-trips what the exporter writes", () => {
    const { profiles, issues } = parseAycdExport(exported());
    expect(issues).toEqual([]);
    expect(profiles).toHaveLength(1);

    const p = profiles[0];
    expect(p.email).toBe("buyer@example.com");
    expect(p.firstName).toBe("Jane");
    // Multi-word surnames survive: split on the FIRST space only.
    expect(p.lastName).toBe("Q Public");
    expect(p.shipLine2).toBe("Apt 5");
    expect(p.shipState).toBe("OK");
    expect(p.sameBillingAndShipping).toBe(true);
    expect(p.matchNameOnCardAndAddress).toBe(true);
    expect(p.cardNumber).toBe("4111111111111111");
    expect(p.cardLast4).toBe("1111");
    expect(p.cardExpMonth).toBe("07");
    expect(p.cardExpYear).toBe("2030");
    // The export writes "Oklahoma" / "United States"; storage holds codes, and every
    // one of the 269 existing rows holds a code. A round trip must not fork that.
    expect(p.shipCountry).toBe("US");
  });

  it("turns the export's spelled-out state and country back into codes", () => {
    const raw = JSON.parse(exported());
    expect(raw[0].shippingAddress.state).toBe("Oklahoma");
    expect(raw[0].shippingAddress.country).toBe("United States");

    const { profiles } = parseAycdExport(JSON.stringify(raw));
    expect(profiles[0].shipState).toBe("OK");
    expect(profiles[0].shipCountry).toBe("US");
  });

  it("leaves an already-coded state alone", () => {
    const raw = JSON.parse(exported());
    raw[0].shippingAddress.state = "OK";
    const { profiles } = parseAycdExport(JSON.stringify(raw));
    expect(profiles[0].shipState).toBe("OK");
  });

  it("keeps a separate billing address", () => {
    const { profiles } = parseAycdExport(
      exported({
        sameBillingAndShipping: false,
        billFirstName: "Jane",
        billLastName: "Q Public",
        billLine1: "9 Other Ave",
        billLine2: "Unit 2",
        billCity: "Tulsa",
        billState: "OK",
        billPostalCode: "74103",
        billCountry: "US",
      }),
    );
    expect(profiles[0].billLine1).toBe("9 Other Ave");
    expect(profiles[0].billLine2).toBe("Unit 2");
    expect(profiles[0].billCity).toBe("Tulsa");
  });

  it("rejects a profile whose ZIP isn't a US ZIP, and imports the rest of the file", () => {
    // THIS is the path that put "100128" and "1374" into live Pokémon Center profiles:
    // it checked that a ZIP was PRESENT and never that it was usable.
    const good = JSON.parse(exported())[0];
    const bad = JSON.parse(exported())[0];
    bad.name = "carter - 4";
    bad.shippingAddress.email = "other@example.com";
    bad.billingAddress.email = "other@example.com";
    bad.shippingAddress.postCode = "100128";

    const { profiles, issues } = parseAycdExport(JSON.stringify([good, bad]));

    // One bad row does not cost the member the other forty-nine.
    expect(profiles).toHaveLength(1);
    expect(profiles[0].shipPostalCode).toBe("73069");
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("error");
    expect(issues[0].problem).toMatch(/100128/);
    expect(issues[0].problem).toMatch(/ZIP/i);
  });

  it("rejects a bad billing ZIP only when billing is a real second address", () => {
    const withBilling = (postCode: string) =>
      parseAycdExport(
        exported({
          sameBillingAndShipping: false,
          billLine1: "9 Other Ave",
          billCity: "Tulsa",
          billState: "OK",
          billPostalCode: postCode,
          billCountry: "US",
        }),
      );

    expect(withBilling("1374").profiles).toHaveLength(0);
    expect(withBilling("1374").issues[0].problem).toMatch(/Billing ZIP/i);
    expect(withBilling("74103-2201").profiles).toHaveLength(1);

    // Flagged same-as-shipping: the billing columns are never stored, so a junk value
    // the file happens to carry there is not ours to refuse.
    const raw = JSON.parse(exported());
    raw[0].billingAddress.postCode = "1374";
    expect(parseAycdExport(JSON.stringify(raw)).profiles).toHaveLength(1);
  });

  it("takes a Canadian billing address back only where the retailer does", () => {
    const file = (over: Partial<typeof profile> = {}) =>
      exported({
        sameBillingAndShipping: false,
        billLine1: "100 Queen St W",
        billCity: "Toronto",
        billState: "ON",
        billPostalCode: "M5H 2N2",
        billCountry: "CA",
        ...over,
      });
    const topps = { canadianBilling: true };

    const { profiles, issues } = parseAycdExport(file(), topps);
    expect(issues).toEqual([]);
    expect(profiles[0]).toMatchObject({
      billState: "ON",
      billPostalCode: "M5H 2N2",
      billCountry: "CA",
      shipCountry: "US",
    });

    const problem = (text: string, options = {}) =>
      parseAycdExport(text, options).issues[0].problem;
    expect(problem(file())).toMatch(/isn't a US ZIP/);
    expect(problem(file({ billState: "OK" }), topps)).toMatch(/province/);
    expect(problem(file({ billPostalCode: "M5H" }), topps)).toMatch(/postal code/);

    // Shipping stays in the US, whatever billing may be.
    const abroad = JSON.parse(file());
    abroad[0].shippingAddress = { ...abroad[0].billingAddress, email: "buyer@example.com" };
    expect(problem(JSON.stringify(abroad), topps)).toMatch(/Shipping ZIP/);
  });

  it("keeps ZIP+4 exactly as written", () => {
    const raw = JSON.parse(exported());
    raw[0].shippingAddress.postCode = "73069-1234";
    const { profiles, issues } = parseAycdExport(JSON.stringify(raw));
    expect(issues).toEqual([]);
    expect(profiles[0].shipPostalCode).toBe("73069-1234");
  });

  it("rejects a file that isn't JSON", () => {
    const { profiles, issues } = parseAycdExport("not json at all");
    expect(profiles).toEqual([]);
    expect(issues[0].problem).toMatch(/valid JSON/);
  });

  it("rejects JSON that isn't a profile list", () => {
    const { issues } = parseAycdExport('{"something":"else"}');
    expect(issues[0].problem).toMatch(/AYCD profile export/);
    // A file holding just `null` used to throw here, and the upload failed with no message.
    expect(parseAycdExport("null").issues[0].problem).toMatch(/AYCD profile export/);
  });

  it("accepts a { profiles: [...] } wrapper", () => {
    const { profiles } = parseAycdExport(`{"profiles":${exported()}}`);
    expect(profiles).toHaveLength(1);
  });

  it("skips a row with no email and keeps going", () => {
    const good = JSON.parse(exported())[0];
    const bad = JSON.parse(exported())[0];
    bad.name = "broken";
    bad.shippingAddress = { ...bad.shippingAddress, email: "" };
    bad.billingAddress = { ...bad.billingAddress, email: "" };

    const { profiles, issues } = parseAycdExport(JSON.stringify([bad, good]));
    expect(profiles).toHaveLength(1);
    expect(issues).toHaveLength(1);
    expect(issues[0].name).toBe("broken");
    expect(issues[0].severity).toBe("error");
  });

  it("refuses the same email twice — one address, one profile", () => {
    const one = JSON.parse(exported())[0];
    const { profiles, issues } = parseAycdExport(JSON.stringify([one, one]));
    expect(profiles).toHaveLength(1);
    expect(issues[0].problem).toMatch(/more than once/);
  });

  it("takes the same email again with another card, where profiles share a login", () => {
    const [one] = JSON.parse(exported());
    const [another] = JSON.parse(exported({ cardNumber: "4242424242424242" }));
    const { profiles, issues } = parseAycdExport(JSON.stringify([one, another, one]), {
      sharedLogins: true,
    });
    expect(profiles.map((p) => p.cardLast4)).toEqual(["1111", "4242"]);
    // The same card on it twice is still the same profile twice -- and is named by nothing of it.
    expect(issues.map((issue) => [issue.position, issue.problem])).toEqual([
      [3, "That email and card appear together more than once in this file."],
    ]);
  });

  it("warns rather than rejects on a card that fails Luhn", () => {
    const { profiles, issues } = parseAycdExport(exported({ cardNumber: "4111111111111112" }));
    expect(profiles).toHaveLength(1);
    expect(issues.some((i) => i.severity === "warning" && /Luhn/.test(i.problem))).toBe(true);
  });

  it("never puts a card number, CVV, or email in an issue message", () => {
    const { issues } = parseAycdExport(
      JSON.stringify([
        {
          name: "leaky",
          shippingAddress: { name: "Jane Public", email: "buyer@example.com" },
          billingAddress: {},
          paymentDetails: { cardNumber: "4111111111111111", cardCvv: "999" },
          sameBillingAndShippingAddress: true,
        },
      ]),
    );
    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      expect(issue.problem).not.toContain("4111");
      expect(issue.problem).not.toContain("999");
      expect(issue.problem).not.toContain("buyer@example.com");
    }
  });

  it("caps how many profiles one upload may carry", () => {
    const one = JSON.parse(exported())[0];
    const many = Array.from({ length: 251 }, () => one);
    const { profiles, issues } = parseAycdExport(JSON.stringify(many));
    expect(profiles).toEqual([]);
    expect(issues[0].problem).toMatch(/limit is 250/);
  });
});

describe("checkProfiles", () => {
  /**
   * The limit bounds the work one upload can cause, so it has to hold before any row is
   * built: four megabytes of `{},` is a million of them. Pinned on the shared checker, since
   * every format's reader goes through it.
   */
  it("refuses an oversized file before reading a single row", () => {
    const read = vi.fn();
    const { issues } = checkProfiles(
      Array.from({ length: 251 }, () => ({})),
      read,
    );
    expect(issues[0].problem).toMatch(/limit is 250/);
    expect(read).not.toHaveBeenCalled();
  });
});

describe("parseAccountList", () => {
  it("reads the shape the accounts export writes", () => {
    const map = parseAccountList("a@example.com:hunter2\nb@example.com:pw\n");
    expect(map.get("a@example.com")).toBe("hunter2");
    expect(map.size).toBe(2);
  });

  it("splits on the first colon only, so passwords may contain colons", () => {
    const map = parseAccountList("a@example.com:pa:ss:word");
    expect(map.get("a@example.com")).toBe("pa:ss:word");
  });

  it("lowercases the address so it matches the profile's", () => {
    const map = parseAccountList("MixedCase@Example.com:pw");
    expect(map.get("mixedcase@example.com")).toBe("pw");
  });

  it("ignores blanks, comments, and malformed lines", () => {
    const map = parseAccountList("\n# a comment\nnot-an-email\nnocolon@example.com\n");
    expect(map.size).toBe(0);
  });

  it("reads the other shapes the accounts export can write", () => {
    const map = parseAccountList("a@example.com:::hunter2\nb@example.com;pw\n");
    expect(map.get("a@example.com")).toBe("hunter2");
    expect(map.get("b@example.com")).toBe("pw");
  });

  /**
   * The failure this guards against is silent: an `email:::password` line read on its first
   * colon stores "::password", which signs in nowhere and looks like the member's typo. The
   * cost is the one line both shapes could have written -- an `email:password` whose password
   * starts with "::" -- which is read the way a bot's file means it.
   */
  it("takes ':::' as one separator, not a password starting '::'", () => {
    expect(parseAccountList("a@example.com:::pw").get("a@example.com")).toBe("pw");
  });

  it("keeps the other shapes' separators inside a password", () => {
    const map = parseAccountList(
      [
        "a@example.com:pa;ss",
        "b@example.com;pa:ss",
        "c@example.com:::pa:::ss",
        // Two colons: a colon, and a password starting with one.
        "d@example.com::pw",
      ].join("\n"),
    );
    expect(map.get("a@example.com")).toBe("pa;ss");
    expect(map.get("b@example.com")).toBe("pa:ss");
    expect(map.get("c@example.com")).toBe("pa:::ss");
    expect(map.get("d@example.com")).toBe(":pw");
  });

  it("reads back every shape the export writes, whatever the passwords hold", () => {
    const accounts = [
      { email: "a@example.com", password: "hunter2" },
      { email: "b@example.com", password: "pa:ss;word" },
      { email: "c@example.com", password: ":leading" },
      { email: "d@example.com", password: "correct horse" },
    ];
    const expected = Object.fromEntries(accounts.map((a) => [a.email, a.password]));
    for (const format of ACCOUNT_FORMAT_KEYS) {
      const map = parseAccountList(toAccountList(accounts, format));
      expect(Object.fromEntries(map), format).toEqual(expected);
    }
  });
});

describe("planImport", () => {
  function parsedFor(email: string, position = 1): ParsedProfile {
    const { profiles } = parseAycdExport(exported({ email }));
    return { ...profiles[0], position };
  }

  /** A profile already on an account, paying with some other card unless told which. */
  const on = (id: string, card: string | null = "visa|0000|01|2030") => ({ id, card });

  const plan = (over: Partial<Parameters<typeof planImport>[0]> = {}) =>
    planImport({
      profiles: [parsedFor("new@example.com")],
      accounts: [],
      takenNames: [],
      myNames: [],
      passwords: new Map([["new@example.com", "pw"]]),
      viewerDiscordId: "111",
      viewerUsername: "shockereyes",
      ...over,
    });

  it("assigns the member's own name, never the one in the file", () => {
    const result = plan();
    expect(result.creates).toHaveLength(1);
    // The file said "carter - 3"; this member is shockereyes with no profiles yet.
    expect(result.creates[0].name).toBe("shockereyes");
    expect(result.creates[0].parsed.sourceName).toBe("carter - 3");
  });

  it("continues the member's existing sequence, filling gaps", () => {
    // They hold 1 and 3, so the next free slot is 2 -- not 4.
    const result = plan({
      myNames: ["shockereyes", "shockereyes - 3"],
      takenNames: ["shockereyes", "shockereyes - 3"],
    });
    expect(result.creates[0].name).toBe("shockereyes - 2");
  });

  it("skips a name another member already holds on that site", () => {
    const result = plan({
      myNames: ["shockereyes"],
      takenNames: ["shockereyes", "shockereyes - 2"],
    });
    expect(result.creates[0].name).toBe("shockereyes - 3");
  });

  it("names several new profiles in one file without colliding", () => {
    const result = plan({
      profiles: [parsedFor("a@example.com", 1), parsedFor("b@example.com", 2)],
      passwords: new Map([
        ["a@example.com", "pw"],
        ["b@example.com", "pw"],
      ]),
    });
    expect(result.creates.map((c) => c.name)).toEqual(["shockereyes", "shockereyes - 2"]);
  });

  it("carries on the member's own numbering, whatever it is", () => {
    // "pkc - 3" beside "PKC 1" and "PKC 2" would sort ahead of both, onto the main bot.
    const result = plan({
      profiles: [parsedFor("a@example.com", 1), parsedFor("b@example.com", 2)],
      passwords: new Map([
        ["a@example.com", "pw"],
        ["b@example.com", "pw"],
      ]),
      myNames: ["PKC 1", "PKC 2"],
      takenNames: ["PKC 1", "PKC 2"],
    });
    expect(result.creates.map((c) => c.name)).toEqual(["PKC 3", "PKC 4"]);
  });

  it("updates in place when the address is already theirs", () => {
    const accounts: ExistingAccount[] = [
      { id: "acc1", email: "new@example.com", discordUserId: "111", profiles: [on("prof1")] },
    ];
    const result = plan({ accounts });
    expect(result.creates).toHaveLength(0);
    expect(result.updates).toEqual([
      { parsed: expect.anything(), profileId: "prof1", accountId: "acc1", password: "pw" },
    ]);
  });

  it("refuses an address registered to somebody else", () => {
    const accounts: ExistingAccount[] = [
      { id: "acc1", email: "new@example.com", discordUserId: "999", profiles: [on("prof1")] },
    ];
    const result = plan({ accounts });
    expect(result.creates).toHaveLength(0);
    expect(result.updates).toHaveLength(0);
    expect(result.issues[0].problem).toMatch(/another member/);
  });

  it("will not invent an account without a login", () => {
    const result = plan({ passwords: new Map() });
    expect(result.creates).toHaveLength(0);
    expect(result.needPassword).toEqual(["new@example.com"]);
  });

  it("reuses an account that exists without a profile, no login needed", () => {
    const accounts: ExistingAccount[] = [
      { id: "acc1", email: "new@example.com", discordUserId: "111", profiles: [] },
    ];
    const result = plan({ accounts, passwords: new Map() });
    expect(result.needPassword).toEqual([]);
    expect(result.creates[0].accountId).toBe("acc1");
    expect(result.creates[0].password).toBeNull();
  });

  /**
   * Mattel keeps its logins as emails only, and guest checkout has no login at all. The
   * import used to demand a password for every new account regardless -- which blocked
   * those profiles outright, or stored a credential nothing reads.
   */
  it("creates without a login where the retailer keeps no password", () => {
    const result = plan({ passwords: new Map(), storesPassword: false });
    expect(result.needPassword).toEqual([]);
    expect(result.creates).toHaveLength(1);
    expect(result.creates[0].password).toBeNull();
  });

  it("drops a password supplied anyway where none is kept", () => {
    const accounts: ExistingAccount[] = [
      { id: "acc1", email: "new@example.com", discordUserId: "111", profiles: [on("prof1")] },
    ];
    expect(plan({ storesPassword: false }).creates[0].password).toBeNull();
    expect(plan({ accounts, storesPassword: false }).updates[0].password).toBeNull();
  });

  /** Topps: up to five cards on one account. See profilesPerAccount in sites.ts. */
  describe("where profiles share a login", () => {
    const EMAIL = "one@example.com";
    const VISA = "4242424242424242";
    const DEBIT = "4000056655665556";
    const OTHER = "4111111111111111";

    const row = (position: number, cardNumber: string): ParsedProfile => {
      const { profiles } = parseAycdExport(exported({ email: EMAIL, cardNumber }));
      return { ...profiles[0], position };
    };
    const card = (parsed: ParsedProfile) => cardSignature(parsed);
    const account = (...profiles: ExistingAccount["profiles"]): ExistingAccount[] => [
      { id: "acc1", email: EMAIL, discordUserId: "111", profiles },
    ];
    const shared = (over: Partial<Parameters<typeof planImport>[0]>) =>
      plan({ login: { limit: 5, full: "full" }, passwords: new Map([[EMAIL, "pw"]]), ...over });

    it("puts every card for a new email on one account, its password written once", () => {
      const result = shared({ profiles: [row(1, VISA), row(2, DEBIT)] });
      expect(result.creates.map((c) => [c.accountId, c.password, c.name])).toEqual([
        [null, "pw", "shockereyes"],
        [null, null, "shockereyes - 2"],
      ]);
    });

    it("matches rows to the profiles on file by card, in whatever order they come", () => {
      const result = shared({
        accounts: account(on("visa", card(row(0, VISA))), on("debit", card(row(0, DEBIT)))),
        profiles: [row(1, OTHER), row(2, DEBIT), row(3, VISA)],
      });
      expect(result.updates.map((u) => [u.parsed.position, u.profileId])).toEqual([
        [2, "debit"],
        [3, "visa"],
      ]);
      expect(result.creates.map((c) => [c.parsed.position, c.accountId])).toEqual([[1, "acc1"]]);
    });

    it("reads a changed card as the same profile when nothing else could be missing", () => {
      // Two on file and two in the file, one of them matched: the other is the other.
      const result = shared({
        accounts: account(on("visa", card(row(0, VISA))), on("debit", card(row(0, DEBIT)))),
        profiles: [row(1, OTHER), row(2, VISA)],
      });
      expect(result.creates).toEqual([]);
      expect(result.updates.map((u) => [u.parsed.position, u.profileId])).toEqual([
        [1, "debit"],
        [2, "visa"],
      ]);
    });

    it("adds a card it can't place rather than writing over one it might not mean", () => {
      const result = shared({
        accounts: account(on("visa", card(row(0, VISA))), on("debit", card(row(0, DEBIT)))),
        profiles: [row(1, OTHER)],
      });
      expect(result.updates).toEqual([]);
      expect(result.creates.map((c) => c.accountId)).toEqual(["acc1"]);
    });

    it("stops at the limit, counting the ones already there", () => {
      const four = ["a", "b", "c", "d"].map((id) => on(id));
      const result = shared({
        accounts: account(...four),
        profiles: [row(1, VISA), row(2, DEBIT)],
      });
      expect(result.creates.map((c) => c.parsed.position)).toEqual([1]);
      expect(result.issues).toEqual([
        { position: 2, name: "carter - 3", problem: "full", severity: "error" },
      ]);
    });
  });
});
