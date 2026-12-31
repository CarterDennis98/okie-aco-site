/**
 * Profile form parsing and validation.
 *
 * This is where a bad save actually comes from: a card that passes a typo, an expiry
 * that loses its leading zero, a billing address left behind after the member ticked
 * "same as shipping", or a profile key that doesn't match the one the checkout pipeline
 * records. Card numbers below are Luhn-valid but not real.
 */
import { describe, expect, it } from "vitest";
import { profilesForBot } from "@/lib/vault/bot-split";
import {
  BOT_SENTINEL_PHONE,
  nextProfileName,
  normalizePhone,
  profileBaseFor,
  profileFieldsFromForm,
  profileIdentity,
  renumberedNames,
  validateAddressForm,
  validateProfileForm,
} from "@/lib/vault/profile-input";

function formOf(overrides: Record<string, string> = {}): FormData {
  const base: Record<string, string> = {
    firstName: "Carter",
    lastName: "Dennis",
    phone: "4055551234",
    email: "someone@example.com",
    shipLine1: "10621 NW 40th Ter",
    shipCity: "Yukon",
    shipState: "ok",
    shipPostalCode: "73099",
    cardNumber: "4147098930053384",
    cardCvv: "525",
    cardExpMonth: "9",
    cardExpYear: "2029",
    sameBillingAndShipping: "on",
  };
  const form = new FormData();
  for (const [key, value] of Object.entries({ ...base, ...overrides })) {
    if (value !== "") form.set(key, value);
  }
  return form;
}

describe("validateProfileForm", () => {
  it("accepts a complete form", () => {
    expect(validateProfileForm(formOf(), true)).toBeNull();
  });

  it("requires the basics", () => {
    expect(validateProfileForm(formOf({ lastName: "" }), true)).toMatch(/last name/i);
    expect(validateProfileForm(formOf({ shipLine1: "" }), true)).toMatch(/shipping address/i);
  });

  it("insists on a two-letter state and a real ZIP", () => {
    expect(validateProfileForm(formOf({ shipState: "Oklahoma" }), true)).toMatch(/two-letter/i);
    expect(validateProfileForm(formOf({ shipPostalCode: "730" }), true)).toMatch(/ZIP/i);
    expect(validateProfileForm(formOf({ shipPostalCode: "73099-1234" }), true)).toBeNull();
  });

  it("refuses every shape of unusable ZIP, on create AND on edit", () => {
    // The real junk found in live profiles was a 6-digit and a 4-digit code, so those
    // two lead. An edit must be refused as well: a profile that predates this rule is
    // exactly the one being opened to fix, and letting the save through leaves it broken.
    for (const bad of ["100128", "1374", "730", "7309a", "73099-12", "73099 1234", "  "]) {
      expect(validateProfileForm(formOf({ shipPostalCode: bad }), true)).toMatch(/ZIP/i);
      expect(validateProfileForm(formOf({ shipPostalCode: bad }), false)).toMatch(/ZIP/i);
    }
  });

  it("validates the BILLING ZIP too, but only when billing is a real second address", () => {
    const billing = (over: Record<string, string>) =>
      formOf({
        sameBillingAndShipping: "",
        billLine1: "9 Other St",
        billCity: "Tulsa",
        billState: "OK",
        billPostalCode: "74103",
        ...over,
      });

    expect(validateProfileForm(billing({}), true)).toBeNull();
    expect(validateProfileForm(billing({ billPostalCode: "741" }), true)).toMatch(/billing ZIP/i);
    expect(validateProfileForm(billing({ billPostalCode: "" }), true)).toMatch(/billing ZIP/i);
    expect(validateProfileForm(billing({ billPostalCode: "74103-2201" }), true)).toBeNull();

    // With the box ticked the billing columns are never stored, so whatever is sitting in
    // the hidden fields must not be able to block a save.
    expect(validateProfileForm(formOf({ billPostalCode: "1374" }), true)).toBeNull();
  });

  it("catches a mistyped card before it reaches a drop", () => {
    // Transposed digits -- the exact failure Luhn exists for.
    expect(validateProfileForm(formOf({ cardNumber: "4147098930053834" }), true)).toMatch(/typo/i);
  });

  it("requires a card on create but not on edit", () => {
    expect(validateProfileForm(formOf({ cardNumber: "", cardCvv: "" }), true)).toMatch(
      /card number/i,
    );
    // Blank on edit means "keep the current card", which must be allowed.
    expect(validateProfileForm(formOf({ cardNumber: "", cardCvv: "" }), false)).toBeNull();
  });

  it("requires a security code whenever a new card is entered", () => {
    expect(validateProfileForm(formOf({ cardCvv: "" }), false)).toMatch(/security code/i);
  });

  it("matches the security code length to the card type", () => {
    // 3 digits on an Amex.
    expect(
      validateProfileForm(formOf({ cardNumber: "372658867781002", cardCvv: "123" }), true),
    ).toMatch(/security code/i);
    expect(
      validateProfileForm(formOf({ cardNumber: "372658867781002", cardCvv: "1234" }), true),
    ).toBeNull();
  });

  it("rejects an impossible expiry", () => {
    expect(validateProfileForm(formOf({ cardExpMonth: "13" }), true)).toMatch(/01–12/);
    expect(validateProfileForm(formOf({ cardExpMonth: "0" }), true)).toMatch(/01–12/);
    expect(validateProfileForm(formOf({ cardExpYear: "29" }), true)).toBeNull(); // expanded to 2029
  });

  it("requires a phone on Walmart, on create AND on edit", () => {
    // Walmart checkout does not complete without one, so a profile saved without a phone
    // was exported cleanly and then failed every order. Edit is checked too: the profiles
    // that predate this rule are exactly the broken ones.
    expect(validateProfileForm(formOf({ phone: "" }), true, "walmart")).toMatch(/phone number/i);
    expect(validateProfileForm(formOf({ phone: "" }), false, "walmart")).toMatch(/phone number/i);
    expect(validateProfileForm(formOf(), true, "walmart")).toBeNull();
  });

  it("leaves the phone optional on every other retailer", () => {
    expect(validateProfileForm(formOf({ phone: "" }), true, "target")).toBeNull();
    expect(validateProfileForm(formOf({ phone: "" }), true)).toBeNull();
  });

  it("rejects an unusable phone only where one is required", () => {
    expect(validateProfileForm(formOf({ phone: "1055551234" }), true, "walmart")).toMatch(
      /10-digit/,
    );
    // "0" is Valor's "generate one yourself", relied on by 229 Pokémon Center profiles.
    // Failing the form would block every unrelated edit on them.
    expect(
      validateProfileForm(formOf({ phone: BOT_SENTINEL_PHONE }), false, "pokemon-center"),
    ).toBeNull();
    expect(validateProfileForm(formOf({ phone: "40555512" }), true, "target")).toBeNull();
  });

  it("refuses the bot placeholder on Walmart, which needs a reachable number", () => {
    // Walmart texts or calls the number, so a generated one is no better than none.
    expect(validateProfileForm(formOf({ phone: BOT_SENTINEL_PHONE }), true, "walmart")).toMatch(
      /10-digit/,
    );
  });

  it("requires a billing address only when it differs", () => {
    const separate = formOf({ sameBillingAndShipping: "" });
    expect(validateProfileForm(separate, true)).toMatch(/billing address/i);

    separate.set("billLine1", "1 Other St");
    separate.set("billCity", "Edmond");
    separate.set("billState", "OK");
    // A complete billing address includes its ZIP. This case used to pass WITHOUT one,
    // which is the gap that let a billing ZIP be anything at all.
    separate.set("billPostalCode", "73013");
    expect(validateProfileForm(separate, true)).toBeNull();
  });
});

describe("a Canadian billing address", () => {
  const canadian = (over: Record<string, string> = {}) =>
    formOf({
      sameBillingAndShipping: "",
      billCountry: "CA",
      billLine1: "100 Queen St W",
      billCity: "Toronto",
      billState: "ON",
      billPostalCode: "M5H 2N2",
      ...over,
    });

  it("is taken on Topps, and stored as Canada Post writes it", () => {
    for (const billPostalCode of ["M5H 2N2", "m5h2n2"]) {
      const form = canadian({ billPostalCode, billState: "on" });
      expect(validateProfileForm(form, true, "topps")).toBeNull();
      expect(profileFieldsFromForm(form, "topps")).toMatchObject({
        shipCountry: "US",
        billCountry: "CA",
        billState: "ON",
        billPostalCode: "M5H 2N2",
      });
    }
  });

  it("needs a real province and postal code", () => {
    const problem = (over: Record<string, string>) =>
      validateProfileForm(canadian(over), true, "topps");
    expect(problem({ billState: "OK" })).toMatch(/province/i);
    expect(problem({ billState: "" })).toMatch(/province/i);
    for (const bad of ["73099", "M5H", "M5H-2N2", "5MH 2N2", ""]) {
      expect(problem({ billPostalCode: bad }), bad).toMatch(/postal code/i);
    }
  });

  it("is refused on every other retailer, and in the address book", () => {
    for (const site of ["target", "walmart", "pokemon-center", undefined]) {
      expect(validateProfileForm(canadian(), true, site), site).toMatch(/billing ZIP/i);
      expect(profileFieldsFromForm(canadian(), site).billCountry, site).toBe("US");
    }
    expect(validateAddressForm(canadian())).toMatch(/billing ZIP/i);
  });

  it("is billing only: the shipping address stays in the US", () => {
    const shipped = canadian({ shipCountry: "CA", shipState: "ON", shipPostalCode: "M5H 2N2" });
    expect(validateProfileForm(shipped, true, "topps")).toMatch(/ZIP/);
  });

  it("leaves a US billing address on Topps held to the US rules", () => {
    const us = { billCountry: "", billState: "OK", billPostalCode: "74103" };
    expect(validateProfileForm(canadian(us), true, "topps")).toBeNull();
    expect(profileFieldsFromForm(canadian(us), "topps").billCountry).toBe("US");
    expect(
      validateProfileForm(canadian({ ...us, billPostalCode: "M5H 2N2" }), true, "topps"),
    ).toMatch(/billing ZIP/i);
  });

  it("is dropped with the rest of billing when the card bills where it ships", () => {
    const same = canadian({ sameBillingAndShipping: "on" });
    expect(profileFieldsFromForm(same, "topps").billCountry).toBeNull();
  });
});

describe("profileFieldsFromForm", () => {
  it("uppercases the state and pads the expiry month", () => {
    const fields = profileFieldsFromForm(formOf());
    expect(fields.shipState).toBe("OK");
    expect(fields.cardExpMonth).toBe("09");
    expect(fields.cardExpYear).toBe("2029");
  });

  it("nulls every billing field when billing matches shipping", () => {
    // Otherwise a previously-entered billing address lingers in the row and reappears
    // in an export long after the member said it no longer applied.
    const fields = profileFieldsFromForm(
      formOf({ sameBillingAndShipping: "on", billLine1: "1 Stale St", billCity: "Nowhere" }),
    );
    expect(fields.sameBillingAndShipping).toBe(true);
    expect(fields.billLine1).toBeNull();
    expect(fields.billCity).toBeNull();
    expect(fields.billCountry).toBeNull();
  });

  it("keeps the billing address when it differs", () => {
    const fields = profileFieldsFromForm(
      formOf({
        sameBillingAndShipping: "",
        billLine1: "1 Other St",
        billCity: "Edmond",
        billState: "ok",
      }),
    );
    expect(fields.sameBillingAndShipping).toBe(false);
    expect(fields.billLine1).toBe("1 Other St");
    expect(fields.billState).toBe("OK");
  });

  it("turns an empty optional into null rather than an empty string", () => {
    expect(profileFieldsFromForm(formOf({ phone: "" })).phone).toBeNull();
  });

  it("stores the phone as bare digits whatever the member typed", () => {
    expect(profileFieldsFromForm(formOf({ phone: "(405) 555-1234" })).phone).toBe("4055551234");
    expect(profileFieldsFromForm(formOf({ phone: "+1 405.555.1234" })).phone).toBe("4055551234");
  });

  it("preserves the bot's own placeholder rather than 'cleaning it up'", () => {
    // A bare "0" tells Valor to generate a number at checkout, and 229 Pokémon Center
    // profiles rely on it. Normalizing it to null exports an empty phone and silently
    // takes the instruction away. See BOT_SENTINEL_PHONE.
    expect(profileFieldsFromForm(formOf({ phone: BOT_SENTINEL_PHONE })).phone).toBe("0");
  });

  it("keeps any other unrecognized value verbatim", () => {
    // Same reasoning generalized: this column is read by bots with their own conventions,
    // so a value this app does not recognize is not a value it gets to discard.
    expect(profileFieldsFromForm(formOf({ phone: "%phone%" })).phone).toBe("%phone%");
  });
});

describe("normalizePhone", () => {
  it("accepts the shapes people actually type", () => {
    expect(normalizePhone("4055551234")).toBe("4055551234");
    expect(normalizePhone("(405) 555-1234")).toBe("4055551234");
    expect(normalizePhone("405.555.1234")).toBe("4055551234");
    // A leading country code is the commonest way this field gets eleven digits.
    expect(normalizePhone("+1 (405) 555-1234")).toBe("4055551234");
  });

  it("rejects anything that isn't a dialable US number", () => {
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone(null)).toBeNull();
    expect(normalizePhone("405555123")).toBeNull(); // nine digits
    expect(normalizePhone("24055512345")).toBeNull(); // eleven, not a country code
    // NANP: neither the area code nor the exchange may start with 0 or 1.
    expect(normalizePhone("0555551234")).toBeNull();
    expect(normalizePhone("1055551234")).toBeNull();
    expect(normalizePhone("4050551234")).toBeNull();
    expect(normalizePhone("4051551234")).toBeNull();
  });
});

describe("profileIdentity", () => {
  it("derives the same key the checkout pipeline records", () => {
    expect(profileIdentity("carter - 2")).toEqual({ profileKey: "carter", profileIndex: 2 });
    expect(profileIdentity("shockereyes - 10")).toEqual({
      profileKey: "shockereyes",
      profileIndex: 10,
    });
  });

  it("leaves a name without a hyphenated suffix alone", () => {
    // "Target 9" keeps the number: the suffix pattern requires a hyphen, so a bare
    // space does not make an index. These house profiles are attributed through the
    // FAMILY matching in profileMap.json instead ("target" covers "target 9"), which
    // is why the import resolved 44 of them without any index.
    expect(profileIdentity("Target 9")).toEqual({ profileKey: "target 9", profileIndex: null });
    expect(profileIdentity("devin24")).toEqual({ profileKey: "devin24", profileIndex: null });
  });

  it("does not treat a trailing number inside a handle as an index", () => {
    // "thisisgold0220" is a real member; splitting it would attribute their checkouts
    // to a profile called "thisisgold".
    expect(profileIdentity("thisisgold0220")).toEqual({
      profileKey: "thisisgold0220",
      profileIndex: null,
    });
  });
});

describe("nextProfileName", () => {
  it("gives the first profile the bare base name", () => {
    expect(nextProfileName("shockereyes", [])).toBe("shockereyes");
  });

  it("counts on from the existing profiles", () => {
    // The example from the brief: 7 existing profiles -> "shockereyes - 8".
    const existing = [
      "shockereyes",
      "shockereyes - 2",
      "shockereyes - 3",
      "shockereyes - 4",
      "shockereyes - 5",
      "shockereyes - 6",
      "shockereyes - 7",
    ];
    expect(nextProfileName("shockereyes", existing)).toBe("shockereyes - 8");
  });

  it("reuses the number of a deleted profile", () => {
    // "- 3" was deleted, so the next profile fills that slot rather than drifting to
    // "- 5" and leaving a permanent hole in the numbering.
    expect(nextProfileName("carter", ["carter", "carter - 2", "carter - 4"])).toBe("carter - 3");
  });

  it("reuses the bare base name when the first profile was deleted", () => {
    expect(nextProfileName("carter", ["carter - 2", "carter - 3"])).toBe("carter");
  });

  it("skips a name another member already holds on the same site", () => {
    // (site, name) is unique across all members, so a clash has to be stepped over.
    expect(nextProfileName("carter", ["carter"])).toBe("carter - 2");
    expect(nextProfileName("carter", ["carter", "carter - 2"])).toBe("carter - 3");
  });

  it("ignores profiles belonging to a different base", () => {
    expect(nextProfileName("carter", ["shockereyes - 9", "target 4"])).toBe("carter");
  });
});

describe("profileBaseFor", () => {
  it("prefers the base already in use over the Discord handle", () => {
    // These genuinely disagree: someone checks out as "shockereyes" while their Discord
    // username is something else. Switching base would split their profiles in two.
    expect(profileBaseFor(["shockereyes", "shockereyes - 2"], "sahab_astani")).toBe("shockereyes");
  });

  it("falls back to the Discord handle for a member with no profiles yet", () => {
    expect(profileBaseFor([], "NewMember")).toBe("newmember");
  });

  it("picks the most common base when they are mixed", () => {
    expect(profileBaseFor(["carter", "carter - 2", "oddone"], "whoever")).toBe("carter");
  });
});

describe("family grouping", () => {
  it("treats space-separated house profiles as one family", () => {
    // 58 profiles named "Target 1".."Target 59" each key differently, because the
    // suffix rule needs a hyphen. Grouped naively the base came out as "target 1" and
    // the next name as "target 1 - 2".
    const house = Array.from({ length: 59 }, (_, i) => `Target ${i + 1}`);
    expect(profileBaseFor(house, "ou1998")).toBe("target");
    // And it carries on in their numbering. This was "target - 60", which sorts ahead of
    // "Target 1" -- onto the main bot -- because names are the order.
    expect(nextProfileName("target", house)).toBe("Target 60");
  });

  it("counts hyphenated and spaced members of a family together", () => {
    // 3 and 5 are taken across both spellings, so 1 is the lowest free slot.
    expect(nextProfileName("carter", ["Carter 3", "carter - 5"])).toBe("carter");
    expect(nextProfileName("carter", ["carter", "Carter 2", "carter - 4"])).toBe("carter - 3");
  });

  it("does not pull an unrelated name into a family", () => {
    // "carterson" starts with "carter" but is a different person.
    expect(nextProfileName("carter", ["carterson", "carterson - 4"])).toBe("carter");
  });

  it("groups names numbered with # or carrying AYCD's noise", () => {
    expect(profileBaseFor(["Walmart sahab #4", "Walmart sahab #9", "oddone"], "sahab")).toBe(
      "walmart sahab",
    );
    expect(profileBaseFor(["Walmart 82-!50", "Walmart 3-#12", "carter"], "carter")).toBe("walmart");
  });
});

describe("the next name in a member's own numbering", () => {
  /** What a member gets from Add profile: the base from their names, against the whole site. */
  const next = (mine: string[], others: string[] = []) =>
    nextProfileName(profileBaseFor(mine, "whoever"), [...mine, ...others]);

  it("carries on a house or legacy scheme rather than starting a ' - N' one", () => {
    expect(next(Array.from({ length: 81 }, (_, i) => `PKC ${i + 1}`))).toBe("PKC 82");
    expect(next(Array.from({ length: 136 }, (_, i) => `Walmart sahab #${i + 1}`))).toBe(
      "Walmart sahab #137",
    );
    // AYCD gave two profiles "2" and told them apart with noise; both still hold 2.
    expect(next(["Walmart 1-!50", "Walmart 2-#12", "Walmart 2-!7"])).toBe("Walmart 3");
  });

  it("fills the lowest free number in any scheme", () => {
    expect(next(["PKC 1", "PKC 3"])).toBe("PKC 2");
    expect(next(["Walmart sahab #2", "Walmart sahab #3"])).toBe("Walmart sahab #1");
  });

  it("keeps the spelling the member's names use", () => {
    // The key drops the underscore, so this used to come out "mugiawarasunny - 3" -- the
    // same profile key, and a different-looking name.
    expect(next(["mugiawara_sunny", "mugiawara_sunny - 2"])).toBe("mugiawara_sunny - 3");
  });

  it("steps over a number another member holds in the family, under any spelling", () => {
    expect(next(["carter", "carter - 2"], ["Carter 3"])).toBe("carter - 4");
    expect(next(["PKC 1"], ["PKC 2"])).toBe("PKC 3");
  });

  it("gives a name that sorts after the member's others", () => {
    // Appended in place, so a new profile never takes a main-bot slot by sorting ahead.
    for (const scheme of [
      (n: number) => (n === 1 ? "carter" : `carter - ${n}`),
      (n: number) => `PKC ${n}`,
      (n: number) => `Walmart sahab #${n}`,
    ]) {
      const mine = Array.from({ length: 120 }, (_, i) => scheme(i + 1));
      const name = next(mine);
      const sorted = profilesForBot(
        [...mine, name].map((n) => ({ name: n })),
        undefined,
        "all",
      ).map((p) => p.name);
      expect(sorted.at(-1)).toBe(name);
    }
  });
});

describe("renumberedNames", () => {
  /** Sorted by the rule the bot split uses, which is what decides the main bot. */
  const inSplitOrder = (names: string[]) =>
    profilesForBot(
      names.map((name) => ({ name })),
      undefined,
      "all",
    ).map((p) => p.name);

  it("numbers the usual family from the bare name, closing any gaps", () => {
    expect(renumberedNames(["carter", "carter - 2", "carter - 4"], [], "whoever")).toEqual([
      "carter",
      "carter - 2",
      "carter - 3",
    ]);
  });

  it("keeps a family that starts from - 1", () => {
    expect(renumberedNames(["carter - 3", "carter - 1"], [], "whoever")).toEqual([
      "carter - 1",
      "carter - 2",
    ]);
  });

  it("keeps the member's own scheme and spelling", () => {
    // House profiles and the legacy Walmart import: renumbered, not renamed to "pkc - 2".
    expect(renumberedNames(["PKC 1", "PKC 2", "PKC 7"], [], "whoever")).toEqual([
      "PKC 1",
      "PKC 2",
      "PKC 3",
    ]);
    expect(renumberedNames(["Walmart sahab #4", "Walmart sahab #9"], [], "whoever")).toEqual([
      "Walmart sahab #1",
      "Walmart sahab #2",
    ]);
  });

  it("drops AYCD's collision noise", () => {
    expect(
      renumberedNames(["Walmart 82-!50", "Walmart 3-#12", "Walmart 4"], [], "whoever"),
    ).toEqual(["Walmart 1", "Walmart 2", "Walmart 3"]);
  });

  it("pulls a stray name into the family most of them share", () => {
    // Left as it was, "oddone" would sort after every carter whatever position it was
    // dragged to.
    expect(renumberedNames(["carter", "carter - 2", "oddone"], [], "whoever")).toEqual([
      "carter",
      "carter - 2",
      "carter - 3",
    ]);
  });

  it("leaves a handle that ends in digits whole", () => {
    expect(renumberedNames(["thisisgold0220", "thisisgold0220 - 3"], [], "whoever")).toEqual([
      "thisisgold0220",
      "thisisgold0220 - 2",
    ]);
  });

  it("steps over a name another member holds", () => {
    // (site, name) is unique across members, as in nextProfileName.
    expect(
      renumberedNames(["carter", "carter - 2", "carter - 3"], ["Carter - 2"], "whoever"),
    ).toEqual(["carter", "carter - 3", "carter - 4"]);
    expect(renumberedNames(["carter - 2", "carter - 3"], ["carter"], "whoever")).toEqual([
      "carter - 2",
      "carter - 3",
    ]);
    // Their "Carter 2" is the second of the carter family too, though no name collides.
    expect(
      renumberedNames(["carter", "carter - 2", "carter - 3"], ["Carter 2"], "whoever"),
    ).toEqual(["carter", "carter - 3", "carter - 4"]);
  });

  it("settles a tie between two families by the member's handle, as Add profile does", () => {
    const mine = ["carter7", "carter - 2"];
    expect(renumberedNames(mine, [], "carter7")).toEqual(["carter7", "carter7 - 2"]);
    expect(nextProfileName(profileBaseFor(mine, "carter7"), mine)).toBe("carter7 - 2");
    // A handle that is neither: the family that lists first.
    expect(renumberedNames(mine, [], "whoever")).toEqual(["carter", "carter - 2"]);
  });

  it("numbers the way Add profile continues", () => {
    // A reorder and the next profile added must agree on the sequence.
    const mine = ["mugiawara_sunny", "mugiawara_sunny - 2", "mugiawarasunny - 4"];
    const renamed = renumberedNames(mine, [], "whoever");
    expect(renamed).toEqual(["mugiawara_sunny", "mugiawara_sunny - 2", "mugiawara_sunny - 3"]);
    expect(nextProfileName(profileBaseFor(renamed, "whoever"), renamed)).toBe(
      "mugiawara_sunny - 4",
    );
  });

  it("gives names that sort back into position order", () => {
    // The whole point: position N must be Nth to the bot split, past 9 and past 99 too.
    for (const scheme of [
      (n: number) => (n === 1 ? "carter" : `carter - ${n}`),
      (n: number) => `PKC ${n}`,
      (n: number) => `Walmart sahab #${n}`,
    ]) {
      const names = renumberedNames(
        Array.from({ length: 120 }, (_, i) => scheme(i + 1)),
        [scheme(7), scheme(50)].map((name) => name.toUpperCase()),
        "whoever",
      );
      expect(names).toHaveLength(120);
      expect(inSplitOrder([...names].reverse())).toEqual(names);
    }
  });
});
