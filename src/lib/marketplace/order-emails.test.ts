import { describe, expect, it } from "vitest";
import { parseMail } from "@/lib/marketplace/mime";
import { readOrderEmail, retailerOf, worthReading } from "@/lib/marketplace/order-emails";
import {
  hideMyEmail,
  pokemonCenterCancelled,
  pokemonCenterDelivered,
  pokemonCenterPlaced,
  pokemonCenterShipped,
  retailerEmail,
  targetCancelled,
  targetDelayed,
  targetDelivered,
  targetPaymentSoon,
  targetPlaced,
  targetReleaseMoved,
  targetShipping,
} from "../../../tests/marketplace/emails";

/**
 * One test per kind of email Target and Pokémon Center actually send (the fixtures follow the
 * real ones, made-up details), then the general phrases and the edges.
 */

const read = (raw: string) => readOrderEmail(parseMail(raw));
const ORDER = "102003900000001";
const PKC_ORDER = "P0040000001";

describe("readOrderEmail: Target", () => {
  it("reads an order confirmation: the number, who it went to, the ship-to, and when it arrives", () => {
    const email = read(targetPlaced({ order: ORDER }));
    expect(email).toMatchObject({
      siteKey: "target",
      kind: "ordered",
      orderNumbers: [ORDER],
      tracking: [],
      preorder: false,
      estimate: "Arrives Tue, Dec 8",
      totalCents: 10523,
      messageId: "<order-1@oe.target.com>",
      recipients: ["win1@icloud.com", "seller@gmail.com"],
    });
    expect(email?.at.toISOString()).toBe("2026-12-03T20:22:11.000Z");
    expect(email?.haystack).toContain("bea buyer");
    expect(email?.haystack).toContain("74103");
  });

  it("knows a preorder by Target's own words, and its arrival range", () => {
    expect(read(targetPlaced({ order: ORDER, preorder: true }))).toMatchObject({
      kind: "ordered",
      preorder: true,
      estimate: "Arrives Mon, Dec 14 – Thu, Dec 17",
    });
    // A "Preorder" badge on a recommended product doesn't make the order one.
    const badge = targetPlaced({ order: ORDER, extraHtml: "<p>Up next, just for you:</p><p>Preorder</p><p>Pokemon SV10 Booster Box</p>" });
    expect(read(badge)?.preorder).toBe(false);
  });

  it("reads 'about to ship' as shipped, with the number run into the next word and the FedEx tracking", () => {
    expect(read(targetShipping({ order: ORDER, tracking: "770000000001" }))).toMatchObject({
      kind: "shipped",
      orderNumbers: [ORDER],
      tracking: [{ number: "770000000001", carrier: "FedEx", url: null }],
    });
  });

  it("reads 'items have arrived' as delivered", () => {
    expect(read(targetDelivered({ order: ORDER }))).toMatchObject({ kind: "delivered", orderNumbers: [ORDER], estimate: null });
  });

  it("reads a new estimated delivery date as a delay, with the new date", () => {
    expect(read(targetDelayed({ order: ORDER }))).toMatchObject({
      kind: "delayed",
      orderNumbers: [ORDER],
      tracking: [],
      preorder: false,
      estimate: "Arrives Thu, Dec 17",
    });
  });

  it("reads 'we had to cancel order'", () => {
    expect(read(targetCancelled({ order: ORDER }))).toMatchObject({ kind: "cancelled", orderNumbers: [ORDER], tracking: [] });
  });

  it("reads a preorder's new release date and its coming charge", () => {
    expect(read(targetReleaseMoved({ order: ORDER }))).toMatchObject({
      kind: "release_moved",
      orderNumbers: [ORDER],
      preorder: true,
      estimate: "Releases Fri, Dec 18",
    });
    expect(read(targetPaymentSoon({ order: ORDER }))).toMatchObject({
      kind: "payment_soon",
      orderNumbers: [ORDER],
      preorder: true,
      estimate: "Releases Dec 18, 2026",
    });
  });
});

describe("readOrderEmail: Pokémon Center", () => {
  it("reads its confirmation, and never calls it a preorder though it says so", () => {
    expect(read(pokemonCenterPlaced({ order: PKC_ORDER }))).toMatchObject({
      siteKey: "pokemon-center",
      kind: "ordered",
      orderNumbers: [PKC_ORDER],
      preorder: false,
      estimate: null,
      recipients: ["win1@icloud.com", "seller@gmail.com"],
    });
  });

  it("reads 'on its way', Narvar's delivery notice, and a cancellation", () => {
    expect(read(pokemonCenterShipped({ order: PKC_ORDER, tracking: "770000000005" }))).toMatchObject({
      siteKey: "pokemon-center",
      kind: "shipped",
      orderNumbers: [PKC_ORDER],
      tracking: [{ number: "770000000005", carrier: "FedEx", url: null }],
    });
    const delivered = read(pokemonCenterDelivered({ order: PKC_ORDER }));
    expect(delivered).toMatchObject({ siteKey: "pokemon-center", kind: "delivered", orderNumbers: [PKC_ORDER] });
    expect(delivered?.haystack).toContain("1 main st");
    expect(read(pokemonCenterCancelled({ order: PKC_ORDER }))).toMatchObject({ kind: "cancelled", orderNumbers: [PKC_ORDER] });
  });
});

describe("readOrderEmail: what an order came to", () => {
  const total = (html: string) =>
    read(retailerEmail({ subject: `Thanks for shopping with us! Here's your order #:${ORDER}.`, html }))?.totalCents;

  it("takes the confirmation's order total, never a subtotal", () => {
    expect(read(pokemonCenterPlaced({ order: PKC_ORDER }))?.totalCents).toBe(17615);
    expect(total("<p>Subtotal (2 items)</p><p>$1,099.98</p><p>Order total:</p><p>$1,187.42</p>")).toBe(118742);
    expect(total("<p>Order Subtotal: $14.99</p>")).toBeNull();
    expect(total("<p>Order total</p><p>See order details</p>")).toBeNull();
    expect(total("<p>Order total $0.00</p>")).toBeNull();
  });

  it("takes none from the emails after it, whose amounts can be for part of an order", () => {
    expect(read(targetShipping({ order: ORDER, tracking: "770000000001" }))?.totalCents).toBeNull();
    expect(read(targetPaymentSoon({ order: ORDER }))?.totalCents).toBeNull();
    expect(read(pokemonCenterShipped({ order: PKC_ORDER, tracking: "770000000005" }))?.totalCents).toBeNull();
  });
});

describe("readOrderEmail: the general phrases and the edges", () => {
  it("takes USPS numbers printed in groups, and carrier links straight from the email", () => {
    const usps = read(targetShipping({ order: ORDER, tracking: "9400 1000 0000 0000 0000 00", carrier: "USPS" }));
    expect(usps?.tracking[0]).toMatchObject({ number: "9400100000000000000000", carrier: "USPS" });

    const linked = read(
      retailerEmail({
        subject: "Your package has shipped",
        html: `<p>Order #${ORDER}</p><a href="https://www.ups.com/track?loc=en_US&amp;tracknum=1Z999AA10123456784">Track</a>`,
      }),
    );
    expect(linked?.tracking[0]).toEqual({
      number: "1Z999AA10123456784",
      carrier: "UPS",
      url: "https://www.ups.com/track?loc=en_US&tracknum=1Z999AA10123456784",
    });
  });

  it("tells delivered, out for delivery and cancelled apart when the wording is new", () => {
    const order = `<p>Order #${ORDER}</p><p>Tracking number: 1Z999AA10123456784</p>`;
    expect(read(retailerEmail({ subject: "Delivered: Your Target order", html: order }))?.kind).toBe("delivered");
    expect(read(retailerEmail({ subject: "Your order is out for delivery", html: order }))?.kind).toBe("out_for_delivery");
    expect(read(retailerEmail({ subject: "Your order has been canceled", html: order }))).toMatchObject({
      kind: "cancelled",
      tracking: [],
    });
    // From the headline, when the subject is just "Your Target order".
    expect(read(retailerEmail({ subject: "Your Target order", html: `<h1>Your package was delivered</h1>${order}` }))?.kind).toBe("delivered");
    // A confirmation mentioning the cancellation policy is still a confirmation.
    expect(
      read(retailerEmail({ subject: "Your Target order", html: `<p>Thanks for your order!</p><p>Order #${ORDER}</p><p>Cancellation policy</p>` }))?.kind,
    ).toBe("ordered");
  });

  it("ignores sales mail, and mail from anyone else", () => {
    expect(read(retailerEmail({ subject: "New arrivals just arrived!", html: "<p>Shop the drop</p>" }))).toBeNull();
    expect(read(retailerEmail({ subject: "Get it shipped free", html: "<p>Order by Friday. Arrives Thu, Dec 10</p>" }))).toBeNull();
    expect(read(targetPlaced({ order: ORDER, from: "Phisher <orders@target.com.evil.example>" }))).toBeNull();
  });

  it("makes up a stable id for an email without a Message-ID", () => {
    const raw = targetPlaced({ order: ORDER, noMessageId: true });
    expect(read(raw)?.messageId).toMatch(/^<[0-9a-f]{32}@no-message-id\.okie>$/);
    expect(read(raw)?.messageId).toBe(read(raw)?.messageId);
  });
});

describe("retailerOf", () => {
  it("knows each retailer's senders, straight and through Hide My Email", () => {
    for (const address of ["orders@oe.target.com", "orders@oe1.target.com", hideMyEmail("orders@oe.target.com"), hideMyEmail("orders@oe1.target.com")]) {
      expect(retailerOf(address)).toBe("target");
    }
    for (const address of [
      "info@em.pokemon.com",
      hideMyEmail("info@em.pokemon.com"),
      "pokemon@pokemoncenter.narvar.com",
      hideMyEmail("pokemon@pokemoncenter.narvar.com"),
      "noreply@email.pokemoncenter.com",
    ]) {
      expect(retailerOf(address)).toBe("pokemon-center");
    }
  });

  it("isn't fooled by lookalikes", () => {
    for (const address of [
      "orders@nottarget.com",
      "orders@target.com.evil.example",
      "target_com_fan@gmail.com",
      "deals_at_target_company_x1@icloud.com",
      "someone@narvar.com",
      "pokemonfan@gmail.com",
    ]) {
      expect(retailerOf(address)).toBeNull();
    }
  });
});

describe("worthReading", () => {
  const target = hideMyEmail("orders@oe.target.com");
  const pokemon = hideMyEmail("info@em.pokemon.com");

  it("downloads every kind of order email the retailers send", () => {
    for (const subject of [
      `Thanks for shopping with us! Here's your order #:${ORDER}.`,
      `Get ready for something special! Items from order #${ORDER}are about to ship.`,
      `Items have arrived from order #${ORDER}!`,
      "There's a new estimated delivery date for an item from your order ending in 0001.",
      `Sorry, we had to cancel order #${ORDER}.`,
      `Your preorder has a new release date. Order #${ORDER}.`,
      `Release day is getting closer! We'll process your preorder payment soon #${ORDER}`,
    ]) {
      expect(worthReading({ fromAddress: target, subject })).toBe(true);
    }
    for (const subject of [
      "Thank you for shopping at PokemonCenter.com!",
      "Your Pokémon Center order is on its way!",
      "Your package has been delivered!",
      "Your order has been canceled",
    ]) {
      expect(worthReading({ fromAddress: pokemon, subject })).toBe(true);
    }
  });

  it("skips Target's sales mail, however much it talks about orders and shipping", () => {
    for (const subject of ["Weekly ad: 20% off toys", "Free shipping on orders $35+", "Thanks for being a Circle member", "Order pickup is ready when you are"]) {
      expect(worthReading({ fromAddress: target, subject })).toBe(false);
    }
    expect(worthReading({ fromAddress: pokemon, subject: "New plush are here" })).toBe(false);
    expect(worthReading({ fromAddress: "friend@gmail.com", subject: "Your order shipped" })).toBe(false);
  });
});
