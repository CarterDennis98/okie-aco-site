import { describe, expect, it } from "vitest";
import { parseMail } from "@/lib/marketplace/mime";
import { deadlineIn, matchWinProduct, mightBeWin, readWinEmail, zonedInstant } from "@/lib/marketplace/win-emails";
import { hideMyEmail, retailerEmail, targetPlaced } from "../../../tests/marketplace/emails";

/**
 * Telling a win from the rest of a retailer's mail, and reading what's needed to list it.
 *
 * Every email here is made up, in the wording such emails use -- no real one had been seen when
 * the reader was written (see win-emails.ts). What matters: a win from each retailer is read with
 * its account, product, units and deadline; a loss, an expired invite, an order email and anyone
 * else's mail never are; a deadline is read in the zone it names (else the retailer's), with or
 * without its time, and only where something says it's the deadline; and the product is the SKU
 * list's only when the email's link or its full name and set say so.
 */

/** retailerEmail's default Date header: Thu, 03 Dec 2026 14:22:11 CST. */
const SENT = new Date("2026-12-03T20:22:11Z");
const PKC = "=?UTF-8?Q?Pok=C3=A9mon_Center?= <no-reply@em.pokemon.com>";

const read = (raw: string) => readWinEmail(parseMail(raw));

const targetWin = (over: { from?: string; to?: string; text?: string } = {}) =>
  retailerEmail({
    from: over.from ?? "Target <drawings@em.target.com>",
    to: over.to ?? "w1@icloud.com",
    subject: "You've been selected! Complete your purchase",
    messageId: "<win-1@em.target.com>",
    text:
      over.text ??
      [
        "Congratulations, you've been selected in the Pokémon TCG drawing.",
        "Item: Pokémon TCG: Prismatic Evolutions Elite Trainer Box",
        "Qty: 2",
        "Complete your purchase by Sunday, December 6 at 11:59 p.m. CT.",
      ].join("\n"),
    html: '<p>Congratulations!</p><p><a href="https://www.target.com/p/prismatic-etb/-/A-93954435">Buy now</a></p>',
  });

describe("readWinEmail", () => {
  it("reads a Target drawing win: the account, product, units and deadline", () => {
    const win = read(targetWin());
    expect(win).toMatchObject({
      messageId: "<win-1@em.target.com>",
      siteKey: "target",
      subject: "You've been selected! Complete your purchase",
      account: "w1@icloud.com",
      qty: 2,
      skus: ["93954435"],
      productName: "Pokémon TCG: Prismatic Evolutions Elite Trainer Box",
      expiresText: "Sunday, December 6 at 11:59 p.m. CT",
    });
    expect(win?.at).toEqual(SENT);
    expect(win?.expiresAt).toEqual(new Date("2026-12-07T05:59:00Z"));
  });

  it("knows the retailer through Hide My Email's relay", () => {
    const win = read(targetWin({ from: `Target <${hideMyEmail("drawings@em.target.com")}>`, to: "w2@icloud.com" }));
    expect(win).toMatchObject({ siteKey: "target", account: "w2@icloud.com" });
  });

  it("reads a Pokémon Center invitation, with hours to buy in", () => {
    const win = read(
      retailerEmail({
        from: PKC,
        to: "pk1@icloud.com",
        subject: "You're invited to purchase Pokémon TCG: Mega Evolution Booster Bundle",
        messageId: "<invite-1@em.pokemon.com>",
        text: "Good news! You've been invited to purchase this item. You have 48 hours to purchase before your invitation expires.",
        html: '<a href="https://www.pokemoncenter.com/product/10-10315-108/pokemon-tcg-mega-evolution-booster-bundle">Buy it</a>',
      }),
    );
    expect(win).toMatchObject({
      siteKey: "pokemon-center",
      account: "pk1@icloud.com",
      skus: ["10-10315-108"],
      productName: "Pokémon TCG: Mega Evolution Booster Bundle",
      expiresText: "48 hours to purchase",
      qty: null,
    });
    expect(win?.expiresAt).toEqual(new Date(SENT.getTime() + 48 * 3_600_000));
  });

  it("reads a Premium Bandai lottery win, naming the product from its first lines", () => {
    const win = read(
      retailerEmail({
        from: "Premium Bandai USA <info@p-bandai.com>",
        to: "gunpla@catchall.example",
        subject: "[Premium Bandai] Lottery Results: Congratulations!",
        messageId: "<lottery-1@p-bandai.com>",
        text: [
          "Congratulations! You have been selected in the lottery for MG 1/100 Gundam Aerial.",
          "Please complete your purchase by 12/08/2026 11:59 PM PT.",
          "Purchase limit 1 per customer.",
        ].join("\n"),
        html: '<a href="https://p-bandai.com/us/item/N2753591001">Complete your purchase</a>',
      }),
    );
    expect(win).toMatchObject({
      siteKey: "premium-bandai",
      account: "gunpla@catchall.example",
      skus: ["N2753591001"],
      productName: "MG 1/100 Gundam Aerial",
      expiresText: "12/08/2026 11:59 PM PT",
      qty: 1,
    });
    expect(win?.expiresAt).toEqual(new Date("2026-12-09T07:59:00Z"));
  });

  it("never calls a loss, an expired invitation, an order or another sender's mail a win", () => {
    const loss = (subject: string, text: string) =>
      retailerEmail({ from: "Target <drawings@em.target.com>", subject, text, html: "<p>.</p>" });
    expect(read(loss("Your drawing results", "Thanks for entering. You weren't selected this time. Better luck next time!"))).toBeNull();
    // "wasn't" -- and a congratulations to the others doesn't make it a win.
    expect(read(loss("Your drawing results", "We're sorry, your entry wasn't selected. Congratulations to everyone who won!"))).toBeNull();
    expect(read(loss("Your invitation to purchase has expired", "Your invitation to purchase has expired."))).toBeNull();
    expect(read(targetPlaced({ order: "102003900000001" }))).toBeNull();
    expect(
      read(
        retailerEmail({
          from: "Prize Desk <winners@lottery.example>",
          subject: "You've won!",
          text: "Congratulations, you've won the drawing.",
          html: "<p>.</p>",
        }),
      ),
    ).toBeNull();
  });

  it("goes by the news at the top, not the fine print below it", () => {
    const text = [
      "Congratulations, you've been selected!",
      "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(14),
      "Entries that were not selected will hear from us by email.",
    ].join("\n");
    expect(read(targetWin({ text }))).toMatchObject({ siteKey: "target" });
  });
});

describe("mightBeWin", () => {
  it("picks out, from headers alone, a retailer's email that may be a win", () => {
    expect(mightBeWin({ fromAddress: "drawings@em.target.com", subject: "You've been selected!" })).toBe(true);
    expect(mightBeWin({ fromAddress: "info@p-bandai.com", subject: "Lottery results" })).toBe(true);
    expect(mightBeWin({ fromAddress: "orders@oe.target.com", subject: "Thanks for your order" })).toBe(false);
    expect(mightBeWin({ fromAddress: "winners@lottery.example", subject: "You won!" })).toBe(false);
  });
});

describe("deadlineIn", () => {
  it("reads the time and zone after the date or before it, else the end of the retailer's day", () => {
    expect(deadlineIn("Offer ends at 11:59 PM ET on Dec 6.", SENT, "target")).toEqual({
      at: new Date("2026-12-07T04:59:00Z"),
      text: "11:59 PM ET on Dec 6",
    });
    // No time: the end of the day, where Pokémon Center is.
    expect(deadlineIn("Your invitation is valid until Dec 6.", SENT, "pokemon-center")).toEqual({
      at: new Date("2026-12-07T07:59:00Z"),
      text: "Dec 6",
    });
    expect(deadlineIn("Complete checkout within 2 days.", SENT, "target")).toEqual({
      at: new Date(SENT.getTime() + 2 * 86_400_000),
      text: "within 2 days",
    });
  });

  it("takes only a date something calls the deadline, that isn't already past", () => {
    expect(deadlineIn("The drawing was held Dec 2. Buy by Dec 6.", SENT, "target")?.text).toBe("Dec 6");
    expect(deadlineIn("Entries were taken until Nov 30. Buy by Dec 6.", SENT, "target")?.text).toBe("Dec 6");
    // A model kit's scale is no date.
    expect(deadlineIn("MG 1/100 Gundam Aerial: purchase by 12/8.", SENT, "premium-bandai")?.text).toBe("12/8");
    expect(deadlineIn("See you on Dec 6!", SENT, "target")).toBeNull();
    // "Jan 2" in a late-December email is next year's.
    expect(deadlineIn("Buy by Jan 2.", new Date("2026-12-30T18:00:00Z"), "target")?.at).toEqual(new Date("2027-01-03T05:59:00Z"));
  });

  it("knows each zone's daylight time", () => {
    expect(zonedInstant(2026, 7, 4, 12, 0, "America/Chicago")).toEqual(new Date("2026-07-04T17:00:00Z"));
    expect(zonedInstant(2026, 12, 4, 12, 0, "America/Chicago")).toEqual(new Date("2026-12-04T18:00:00Z"));
    expect(zonedInstant(2026, 2, 30, 12, 0, "America/Chicago")).toBeNull();
  });
});

describe("matchWinProduct", () => {
  const products = [
    { siteKey: "target", name: "Elite Trainer Box", setName: "Prismatic Evolutions", sku: "93954435" },
    { siteKey: "target", name: "Elite Trainer Box", setName: "Journey Together", sku: "94300069" },
    { siteKey: "target", name: "Booster Bundle", setName: "Prismatic Evolutions", sku: "93954446" },
    { siteKey: "pokemon-center", name: "Pokémon TCG: Mega Evolution Booster Bundle", setName: null, sku: "10-10315-108" },
  ];
  const named = (line: string, siteKey: "target" | "pokemon-center" = "target") =>
    readWinEmail(
      parseMail(
        retailerEmail({
          from: siteKey === "target" ? "Target <drawings@em.target.com>" : PKC,
          subject: "You've been selected!",
          text: `Congratulations, you've been selected.\nItem: ${line}`,
          html: "<p>.</p>",
        }),
      ),
    )!;

  it("goes by the link's id first", () => {
    expect(matchWinProduct(read(targetWin())!, products)?.sku).toBe("93954435");
  });

  it("else by the full name, with its set: never one Elite Trainer Box for another", () => {
    expect(matchWinProduct(named("Pokémon TCG: Prismatic Evolutions Elite Trainer Box"), products)?.sku).toBe("93954435");
    expect(matchWinProduct(named("Journey Together Elite Trainer Box"), products)?.sku).toBe("94300069");
    expect(matchWinProduct(named("Elite Trainer Box"), products)).toBeNull();
    expect(matchWinProduct(named("Pokémon TCG: Mega Evolution Booster Bundle", "pokemon-center"), products)?.sku).toBe("10-10315-108");
    // Only the retailer's own products.
    expect(matchWinProduct(named("Pokémon TCG: Mega Evolution Booster Bundle"), products)).toBeNull();
  });
});
