import { describe, expect, it } from "vitest";
import { trackingLink, guessCarrier } from "@/lib/marketplace/carriers";
import {
  buyerClaimDm,
  buyerPaidDm,
  checkoutChangedDm,
  claimCancelledDm,
  claimedEmbed,
  lastCallEmbed,
  listingEmbed,
  orderUpdateDm,
  POST_COLORS,
  progressDm,
  sellerClaimDm,
} from "@/lib/marketplace/messages";

const product = { name: "Prismatic *ETB*", siteKey: "target", qty: 2 };

describe("Marketplace messages", () => {
  const market = "https://okie-aco.com/dashboard/marketplace";
  const page = "https://www.target.com/p/prismatic-etb/-/A-93954435";
  const listing = {
    sellerName: "chess",
    product: { ...product, url: page, imageUrl: "https://target.scene7.com/is/image/Target/GUEST_1" },
    count: 10,
    priceCents: 4999,
    feeCents: 2500,
    deadline: new Date("2026-12-05T05:59:00Z"),
    note: "Ships *fast*",
    url: market,
  };

  it("posts a listing as one embed: wins and fee first, units and retail in the footer", () => {
    const embed = listingEmbed(listing);
    expect(embed).toMatchObject({
      color: POST_COLORS.listed,
      author: { name: "🆕 New listing · Target" },
      // The units are in the footer, not "2 ×" in front of the name.
      title: "Prismatic \\*ETB\\*",
      url: page,
      description: `From **chess** · [Claim on the Marketplace](${market})`,
      footer: { text: "2 units per win · $49.99 retail each" },
      thumbnail: { url: "https://target.scene7.com/is/image/Target/GUEST_1" },
    });
    expect(embed.fields).toEqual([
      { name: "Wins listed", value: "**10**", inline: true },
      { name: "Fee", value: "**$25** per win", inline: true },
      { name: "Claim and pay by", value: "Fri, Dec 4, 11:59 PM CT (<t:1796450340:R>)" },
      { name: "Note", value: "Ships \\*fast\\*" },
    ]);
    // The product's link is the title's alone: never text, which Discord would unfurl into a
    // second card of the same product.
    expect(JSON.stringify({ ...embed, url: undefined })).not.toContain("target.com/p/");
  });

  it("links a listing with no page of its own to the Marketplace", () => {
    const embed = listingEmbed({ ...listing, product: { ...product, qty: 1 }, count: 1, note: null });
    expect(embed.url).toBe(market);
    expect(embed.thumbnail).toBeUndefined();
    expect(embed.fields?.map((field) => [field.name, field.value])).toEqual([
      ["Wins listed", "**1**"],
      ["Fee", "**$25** per win"],
      ["Claim and pay by", "Fri, Dec 4, 11:59 PM CT (<t:1796450340:R>)"],
    ]);
    expect(embed.footer).toEqual({ text: "1 unit per win · $49.99 retail each" });
  });

  const claim = { buyerName: "carter", sellerName: "chess", product, feeCents: 2500, priceCents: 4999, url: market };

  it("posts a claim as who claimed what, then what's left and the fee, with the listing's footer", () => {
    expect(claimedEmbed({ ...claim, count: 3, left: 7 })).toEqual({
      color: POST_COLORS.claimed,
      description:
        "🛒 **carter** claimed 3 wins of **Prismatic \\*ETB\\*** from **chess**\n" +
        `**7 wins left** at **$25** per win · [Claim on the Marketplace](${market})`,
      footer: { text: "2 units per win · $49.99 retail each" },
    });
    expect(claimedEmbed({ ...claim, count: 1, left: 1 }).description).toContain("**1 win left** at **$25** per win");
    expect(claimedEmbed({ ...claim, count: 1, left: 0 }).description).toBe(
      "🛒 **carter** claimed **Prismatic \\*ETB\\*** from **chess**\n**All claimed**",
    );
  });

  it("names the set before the product, escaped like the rest", () => {
    const etb = { name: "ETB", setName: "30th *Celebration*", siteKey: "target", qty: 1 };
    expect(claimedEmbed({ ...claim, product: etb, count: 1, left: 2 })).toMatchObject({
      description: expect.stringContaining("🛒 **carter** claimed **30th \\*Celebration\\* ETB** from **chess**\n"),
      footer: { text: "1 unit per win · $49.99 retail each" },
    });
  });

  it("posts a last call laid out like the listing, with what's left", () => {
    const embed = lastCallEmbed({ sellerName: "chess", product, left: 3, feeCents: 1000, priceCents: 4999, deadline: listing.deadline, url: market });
    expect(embed).toMatchObject({
      color: POST_COLORS.lastCall,
      author: { name: "⏰ Last call · Target" },
      title: "Prismatic \\*ETB\\*",
      url: market,
      description: `From **chess** · [Claim on the Marketplace](${market})`,
      footer: { text: "2 units per win · $49.99 retail each" },
    });
    expect(embed.fields).toEqual([
      { name: "Wins left", value: "**3**", inline: true },
      { name: "Fee", value: "**$10** per win", inline: true },
      { name: "Claim and pay by", value: "Fri, Dec 4, 11:59 PM CT (<t:1796450340:R>)" },
    ]);
    // Three kinds of post, three colours.
    expect(new Set(Object.values(POST_COLORS)).size).toBe(3);
  });

  // The listing's deadline, carried onto the claim: the fee is due by the raffle's own.
  const deadline = new Date("2026-12-05T05:59:00Z");

  it("tells the seller what's owed, by when, and where the details are", () => {
    const dm = sellerClaimDm({
      buyerName: "carter",
      buyerId: "1",
      product,
      count: 2,
      feeCents: 5000,
      deadline,
      url: "https://x/claims/b",
    });
    expect(dm).toContain("**carter claimed 2 wins of 2 × Prismatic \\*ETB\\***");
    expect(dm).toContain("They owe you **$50** by Fri, Dec 4, 11:59 PM CT. You'll get a DM when they mark it paid.");
    expect(dm).toContain("<https://x/claims/b>");
  });

  it("gives the buyer a receipt with how to pay, by when, and to mark it paid", () => {
    const dm = buyerClaimDm({
      sellerName: "chess",
      sellerId: "2",
      product,
      count: 1,
      feeCents: 2500,
      deadline,
      paymentLine: "Venmo @chess",
      paymentNote: "F&F",
      url: "https://x",
    });
    expect(dm).toContain("You owe chess **$25** by Fri, Dec 4, 11:59 PM CT — they order once it's paid.");
    expect(dm).toContain("Pay chess: Venmo @chess\n-# F&F");
    expect(dm).toContain("Press **Mark paid** on the claim so they know: <https://x>");
  });

  it("tells the seller the buyer marked the fee paid, and to order in time", () => {
    const dm = buyerPaidDm({
      buyerName: "car*ter*",
      buyerId: "1",
      product,
      count: 2,
      feeCents: 5000,
      deadline,
      url: "https://x/claims/b",
    });
    expect(dm).toContain("**car\\*ter\\* marked the $50 fee paid** for 2 wins of 2 × Prismatic \\*ETB\\*.");
    expect(dm).toContain("Check it arrived, mark it received, then check out by Fri, Dec 4, 11:59 PM CT: <https://x/claims/b>");
    expect(dm).toContain("Not there? DM <@1>.");
    const one = buyerPaidDm({ buyerName: "carter", buyerId: "1", product, count: 1, feeCents: 2500, deadline, url: "u" });
    expect(one).toContain("fee paid** for 2 × Prismatic");
  });

  it("tells the seller the checkout changed: on every win, or on just one", () => {
    expect(checkoutChangedDm({ buyerName: "carter", product, count: 2, url: "u" })).toContain(
      "**carter changed the checkout details** on 2 wins of 2 × Prismatic \\*ETB\\*.",
    );
    expect(checkoutChangedDm({ buyerName: "carter", product, count: 1, win: 2, url: "u" })).toContain(
      "**carter changed the checkout details** on win 2 of 2 × Prismatic \\*ETB\\*.",
    );
    expect(checkoutChangedDm({ buyerName: "carter", product, count: 1, url: "u" })).toContain(
      "on their claim on 2 × Prismatic",
    );
  });

  it("gives the seller a heads-up when the buyer went past two wins per address, without the address", () => {
    const base = { buyerName: "car*ter*", buyerId: "1", product, count: 1, feeCents: 2500, deadline, url: "https://x/claims/b" };
    const headsUp = "Heads up: car\\*ter\\* now has 3 wins of this going to one address, past the usual 2 per address.";
    const claimed = sellerClaimDm({ ...base, crowdedTotal: 3 });
    expect(claimed).toContain(headsUp);
    expect(claimed).toContain("They were told the extra ones may be cancelled, and that it's your call whether to order them.");
    expect(sellerClaimDm(base)).not.toContain("Heads up");
    expect(sellerClaimDm({ ...base, crowdedTotal: null })).not.toContain("Heads up");

    expect(checkoutChangedDm({ buyerName: "car*ter*", product, count: 1, url: "u", crowdedTotal: 3 })).toContain(headsUp);
    expect(checkoutChangedDm({ buyerName: "carter", product, count: 1, url: "u" })).not.toContain("Heads up");
  });

  it("tells the buyer their order was placed -- or preordered, with when it's due and when the card is charged", () => {
    const base = { step: "ORDERED" as const, product, count: 1, orderNumbers: ["102003900000001"], trackingLinks: [], url: "https://x" };
    const ordered = progressDm({ ...base, estimate: "Arrives Tue, Dec 8" });
    expect(ordered).toContain("**Your 2 × Prismatic \\*ETB\\* was ordered** — order 102003900000001.");
    expect(ordered).toContain("Arrives Tue, Dec 8.");
    expect(ordered).not.toContain("charges the card");

    const preordered = progressDm({ ...base, preorder: true, estimate: "Releases Fri, Dec 18" });
    expect(preordered).toContain("was preordered**");
    expect(preordered).toContain("Releases Fri, Dec 18.");
    expect(preordered).toContain("Target charges the card about a week before it releases");
    // Delivered is delivered: no due date.
    expect(progressDm({ ...base, step: "DELIVERED", estimate: "Arrives Tue, Dec 8" })).not.toContain("Arrives");
  });

  it("tells the buyer about a delay, a new release date, and a preorder charge coming", () => {
    const base = { product, count: 1, sellerId: "2", url: "https://x" };
    expect(orderUpdateDm({ ...base, kind: "delayed", estimate: "Arrives Thu, Dec 17" })).toContain(
      "**Target says your 2 × Prismatic \\*ETB\\* may arrive late** — the new estimate is Thu, Dec 17.",
    );
    expect(orderUpdateDm({ ...base, kind: "release_moved", estimate: "Releases Fri, Dec 18" })).toContain("— it's now Fri, Dec 18.");
    const charge = orderUpdateDm({ ...base, count: 2, kind: "payment_soon", estimate: "Releases Dec 18, 2026" });
    expect(charge).toContain("**Target will charge the card for 2 of your wins of 2 × Prismatic \\*ETB\\* soon**");
    expect(charge).toContain("about a week before it releases on Dec 18, 2026.");
    expect(charge).toContain("Card trouble? Tell <@2> now.");
    expect(orderUpdateDm({ ...base, kind: "delayed", estimate: null })).toContain("may arrive late**.");
  });

  it("says whether a cancelled claim's fee is owed", () => {
    const base = { product, sellerName: "chess", sellerId: "2", reason: "OOS", url: "https://x" };
    expect(claimCancelledDm({ ...base, feePaid: false })).toContain("You don't owe the fee");
    expect(claimCancelledDm({ ...base, feePaid: true })).toContain("sort out the refund");
  });
});

describe("tracking links", () => {
  it("names a carrier from the number's shape, and links to it", () => {
    expect(guessCarrier("1Z999AA10123456784")?.label).toBe("UPS");
    expect(guessCarrier("9400 1000 0000 0000 0000 00")?.label).toBe("USPS");
    expect(guessCarrier("ABC")).toBeNull();
    expect(trackingLink({ carrier: "FedEx Ground", trackingNumber: "123456789012", trackingUrl: null })).toBe(
      "https://www.fedex.com/fedextrack/?trknbr=123456789012",
    );
    expect(trackingLink({ carrier: null, trackingNumber: null, trackingUrl: "https://t.example/1" })).toBe(
      "https://t.example/1",
    );
    expect(trackingLink({ carrier: null, trackingNumber: "ZZZ", trackingUrl: "javascript:alert(1)" })).toBeNull();
  });
});
