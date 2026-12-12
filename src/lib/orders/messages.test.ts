/** The member's order-updates DM (messages.ts). Pure. */
import { describe, expect, it } from "vitest";
import { orderUpdatesDm, type OrderNews } from "@/lib/orders/messages";

const URL = "https://okie-aco.com/dashboard#orders";
const news = (over: Partial<OrderNews> & Pick<OrderNews, "kind">): OrderNews => ({
  product: "Prismatic Evolutions Elite Trainer Box",
  quantity: 1,
  siteLabel: "Target",
  profileName: "mara - 1",
  carrier: null,
  trackingNumber: null,
  link: null,
  estimate: null,
  ...over,
});

describe("orderUpdatesDm", () => {
  it("says one order's news in a line", () => {
    expect(
      orderUpdatesDm({
        news: [
          news({
            kind: "shipped",
            quantity: 2,
            carrier: "UPS",
            trackingNumber: "1Z999AA10123456784",
            link: "https://www.ups.com/track?tracknum=1Z999AA10123456784",
            estimate: "Arrives Thu, Dec 18",
          }),
        ],
        url: URL,
      }),
    ).toBe(
      [
        "**An update on one of your orders**",
        "**Shipped**",
        "- 2 × **Prismatic Evolutions Elite Trainer Box** — Target, mara - 1 · [UPS 1Z999AA10123456784](<https://www.ups.com/track?tracknum=1Z999AA10123456784>) · Arrives Thu, Dec 18",
        `-# From the retailers' emails in your mailbox. All your orders, and the switch to stop these: <${URL}>`,
      ].join("\n"),
    );
  });

  it("groups several by what happened, in one message", () => {
    const text = orderUpdatesDm({
      news: [
        news({
          kind: "delivered",
          siteLabel: "Pokémon Center",
          product: "Mega Evolution Booster Display",
          estimate: "Arrives Tue, Dec 8",
        }),
        news({ kind: "release_moved", estimate: "Releases Fri, Jan 9" }),
        news({ kind: "shipped", trackingNumber: "770000000101" }),
        news({ kind: "delayed", estimate: "Arrives Thu, Dec 17", profileName: null }),
        news({
          kind: "shipped",
          siteLabel: "Pokémon Center",
          product: "Ascended Heroes Booster Bundle",
          link: "https://pokemoncenter.narvar.com/pokemoncenter/tracking/x?order=P0041835931",
        }),
      ],
      url: URL,
    });
    expect(text.split("\n")).toEqual([
      "**Updates on 5 of your orders**",
      "**Shipped**",
      "- **Prismatic Evolutions Elite Trainer Box** — Target, mara - 1 · 770000000101",
      // No number in the email, only the tracking page: a short link, not the whole URL.
      "- **Ascended Heroes Booster Bundle** — Pokémon Center, mara - 1 · [Track package](<https://pokemoncenter.narvar.com/pokemoncenter/tracking/x?order=P0041835931>)",
      "**Delivered**",
      // A delivered order's old estimate is no use any more.
      "- **Mega Evolution Booster Display** — Pokémon Center, mara - 1",
      "**Running late**",
      "- **Prismatic Evolutions Elite Trainer Box** — Target · Arrives Thu, Dec 17",
      "**New release date**",
      "- **Prismatic Evolutions Elite Trainer Box** — Target, mara - 1 · Releases Fri, Jan 9",
      `-# From the retailers' emails in your mailbox. All your orders, and the switch to stop these: <${URL}>`,
    ]);
  });

  it("can't be turned into markdown by what it quotes", () => {
    const text = orderUpdatesDm({
      news: [
        news({
          kind: "delivered",
          product: "**Free** [card](https://evil.example)",
          profileName: "~~x~~ `y`",
        }),
      ],
      url: URL,
    });
    expect(text).toContain(
      "- **\\*\\*Free\\*\\* \\[card\\](https://evil.example)** — Target, \\~\\~x\\~\\~ \\`y\\`",
    );
  });

  it("stays inside Discord's 2000 characters, and says how many it left out", () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      news({
        kind: i % 2 ? "shipped" : "delivered",
        product: `Scarlet & Violet Booster Bundle number ${i} with a long name`,
        trackingNumber: "1Z999AA10123456784",
        carrier: "UPS",
        link: "https://www.ups.com/track?tracknum=1Z999AA10123456784",
      }),
    );
    const text = orderUpdatesDm({ news: many, url: URL });
    expect(text.length).toBeLessThanOrEqual(2000);
    const lines = text.split("\n");
    const shown = lines.filter((line) => line.startsWith("- ")).length;
    expect(shown).toBeGreaterThan(5);
    expect(lines).toContain(`…and ${60 - shown} more on your dashboard.`);
    expect(lines[0]).toBe("**Updates on 60 of your orders**");
    expect(lines[lines.length - 1]).toContain(URL);
  });
});
