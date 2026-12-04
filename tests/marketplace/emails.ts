/**
 * Retailer emails for the tests, modelled on real ones -- Target's and Pokémon Center's, as they
 * read in December 2026: the same subject lines, the same sentences around the order number,
 * tracking number, ship-to and dates, and the same senders, most of them rewritten by iCloud's
 * Hide My Email. Every name, address, account, order and tracking number here is made up.
 *
 * In the shapes order mail arrives in: multipart/alternative with a base64 plain part and a
 * quoted-printable HTML part, RFC 2047 subjects and names, folded headers, the forwarding headers.
 */

export type EmailParts = {
  from?: string;
  to?: string;
  subject: string;
  date?: string;
  messageId?: string;
  html: string;
  /** The plain-text alternative; the HTML with its tags dropped when omitted. */
  text?: string;
  /** Leave out the Message-ID header altogether. */
  noMessageId?: boolean;
};

const BOUNDARY = "----=_Part_48213_1550190713.1764792131000";

function encodedSubject(subject: string): string {
  if (/^[\u0000-\u007f]*$/.test(subject)) return subject;
  // Split in two words, the way mailers fold long subjects -- and across a character.
  const bytes = Buffer.from(subject, "utf8");
  const half = Math.floor(bytes.length / 2);
  return `=?UTF-8?B?${bytes.subarray(0, half).toString("base64")}?=\r\n =?UTF-8?B?${bytes.subarray(half).toString("base64")}?=`;
}

/** Quoted-printable, soft-wrapped at 76 without splitting an escape. */
export function quotedPrintable(text: string): string {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    let encoded = "";
    for (const byte of Buffer.from(line, "utf8")) {
      encoded += (byte >= 33 && byte <= 126 && byte !== 61) || byte === 32 ? String.fromCharCode(byte) : `=${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
    while (encoded.length > 75) {
      let cut = 75;
      while (encoded[cut - 1] === "=" || encoded[cut - 2] === "=") cut--;
      out.push(`${encoded.slice(0, cut)}=`);
      encoded = encoded.slice(cut);
    }
    out.push(encoded);
  }
  return out.join("\r\n");
}

function base64Lines(text: string): string {
  return (Buffer.from(text, "utf8").toString("base64").match(/.{1,76}/g) ?? []).join("\r\n");
}

export function retailerEmail(parts: EmailParts): string {
  const text = parts.text ?? parts.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return [
    "Return-Path: <bounce-123@oe.target.com>",
    "Delivered-To: seller@gmail.com",
    `From: ${parts.from ?? "Target <orders@oe.target.com>"}`,
    `To: ${parts.to ?? "win1@icloud.com"}`,
    `Subject: ${encodedSubject(parts.subject)}`,
    `Date: ${parts.date ?? "Thu, 03 Dec 2026 14:22:11 -0600 (CST)"}`,
    ...(parts.noMessageId ? [] : [`Message-ID: ${parts.messageId ?? "<order-1@oe.target.com>"}`]),
    "MIME-Version: 1.0",
    "Content-Type: multipart/alternative;",
    `\tboundary="${BOUNDARY}"`,
    "",
    `--${BOUNDARY}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(text),
    `--${BOUNDARY}`,
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: quoted-printable",
    "",
    quotedPrintable(parts.html),
    `--${BOUNDARY}--`,
    "",
  ].join("\r\n");
}

/** Hide My Email's rewrite of a sender: orders@oe.target.com -> orders_at_oe_target_com_<random>@icloud.com. */
export function hideMyEmail(address: string, random = "q7c2k9x4m1z8wd_5b3e9a1f"): string {
  const [local, domain] = address.split("@");
  return `${local}_at_${domain.replace(/\./g, "_")}_${random}@icloud.com`;
}

/** "Pokémon Center", as a From header carries it. */
const PKC_NAME = "=?UTF-8?Q?Pok=C3=A9mon_Center?=";

export const SENDERS = {
  target: `Target <${hideMyEmail("orders@oe.target.com")}>`,
  target1: `Target <${hideMyEmail("orders@oe1.target.com", "w4n8r2j6t0y3pe_7c1d4b9a")}>`,
  pokemonCenter: `${PKC_NAME} <${hideMyEmail("info@em.pokemon.com", "h5f1v8l3c6a2km_x9p2e7d4")}>`,
  pokemonCenterDirect: `${PKC_NAME} <info@em.pokemon.com>`,
  narvar: `${PKC_NAME} <pokemon@pokemoncenter.narvar.com>`,
};

export type ShipTo = { name: string; line1: string; city: string; state: string; zip: string };
export const BEA: ShipTo = { name: "Bea Buyer", line1: "1 Main St", city: "Tulsa", state: "OK", zip: "74103" };

type Common = Partial<EmailParts> & { order: string; shipTo?: ShipTo; firstName?: string };

/** Hide My Email puts the account's own (relay) address in To. */
const relayedTo = (to: string | undefined) => to ?? "Hide My Email <win1@icloud.com>";

// --- Target -------------------------------------------------------------------------------

/** "Thanks for shopping with us! Here's your order #:…" -- an order, or with `preorder` a preorder. */
export function targetPlaced(over: Common & { preorder?: boolean; arrives?: string; extraHtml?: string }): string {
  const ship = over.shipTo ?? BEA;
  const arrives = over.arrives ?? (over.preorder ? "Mon, Dec 14 - Thu, Dec 17" : "Tue, Dec 8");
  return retailerEmail({
    from: SENDERS.target1,
    subject: `Thanks for shopping with us! Here's your order #:${over.order}.`,
    html: `<html><head><style>p{color:red}</style></head><body>
<table><tr><td align="right">Order #${over.order}</td></tr></table>
<h1>Thanks for your order, ${over.firstName ?? "Mara"}!</h1>
<p>Placed December 3, 2026</p>
<p>Now just sit back while we get to work. We&rsquo;ll send you an email when tracking info is available.${
      over.preorder ? " Visit order details to learn more about your preorder(s)." : ""
    }</p>
${over.preorder ? "<p>Payments for preorder items will be processed a week before release day. We will send you an email reminder before processing payment.</p>" : ""}
<p>Order total</p><p>$105.23</p>
<p><a href="https://www.target.com/orders/${over.order}">Visit order details</a></p>
<p>Shipping</p><p>Delivers to:</p>
<p>${ship.name}, ${ship.line1}, ${ship.city}, ${ship.state} ${ship.zip}</p>
<p>Pok&eacute;mon TCG: Prismatic Evolutions Elite Trainer Box</p>
<p>Qty: 2</p><p>$49.99 / ea</p>
<p>Arrives ${arrives}</p>
<table><tr><td>Subtotal (2 items)</td><td>$99.98</td></tr><tr><td>Total</td><td>$105.23</td></tr></table>
<p>Visa *4242 $105.23</p>
${over.extraHtml ?? ""}
</body></html>`,
    ...over,
    to: relayedTo(over.to),
  });
}

/** "Items from order #…are about to ship." -- the label's made and the card charged. */
export function targetShipping(over: Common & { tracking: string; carrier?: string; trackUrl?: string }): string {
  const ship = over.shipTo ?? BEA;
  return retailerEmail({
    from: SENDERS.target,
    // Sic: no space after the number, as Target sends it.
    subject: `Get ready for something special! Items from order #${over.order}are about to ship.`,
    html: `<html><body>
<p>Order #${over.order}</p>
<h1>${over.firstName ?? "Mara"}, we&rsquo;re getting ready to ship your order</h1>
<p>Your shipping label has been created and we processed a payment of $105.23 for your items. You&rsquo;ll find your tracking number below. Please allow 24 hours for tracking info to become available.</p>
<p>Shipping</p>
<p>Delivers to: ${ship.name}, ${ship.line1}, ${ship.city}, ${ship.state}, ${ship.zip}-1234</p>
<p>${over.carrier ?? "FEDEX GROUND"} Tracking # ${over.tracking}</p>
<p>(Please allow 24 hours for tracking info to become available.)</p>
<p><a href="${over.trackUrl ?? "https://click.oe.target.com/?qs=abc123"}">Track status</a></p>
<p>Pok&eacute;mon TCG: Prismatic Evolutions Elite Trainer Box</p><p>Qty: 2</p>
</body></html>`,
    ...over,
    to: relayedTo(over.to),
  });
}

/** "Items have arrived from order #…!" */
export function targetDelivered(over: Common): string {
  const ship = over.shipTo ?? BEA;
  return retailerEmail({
    from: SENDERS.target,
    subject: `Items have arrived from order #${over.order}!`,
    html: `<html><body>
<p>Order #${over.order}</p>
<h1>${over.firstName ?? "Mara"}, items from your order have arrived</h1>
<p>Delivered December 9, 2026</p>
<p>Items delivered</p>
<p>Delivered to: ${ship.name}, ${ship.line1}, ${ship.city}, ${ship.state}, ${ship.zip}</p>
<p>Pok&eacute;mon TCG: Prismatic Evolutions Elite Trainer Box</p><p>Qty: 2</p>
<p>Delivered on Wed, Dec 9, 2026</p>
</body></html>`,
    ...over,
    to: relayedTo(over.to),
  });
}

/** "There's a new estimated delivery date for an item from your order ending in …" -- before it ships. */
export function targetDelayed(over: Common & { newDate?: string }): string {
  return retailerEmail({
    from: SENDERS.target1,
    subject: `There's a new estimated delivery date for an item from your order ending in ${over.order.slice(-4)}.`,
    html: `<html><body>
<p>Order #${over.order}</p>
<h1>Your delivery may be delayed</h1>
<p>Hi ${over.firstName ?? "Mara"},</p>
<p>We&rsquo;ve got a quick update on the item below. The estimated delivery date is now ${over.newDate ?? "Thu, Dec 17"}.</p>
<p>We apologize for the potential delay. Rest assured you haven&rsquo;t been charged yet for this item. (We&rsquo;ll send you another email when it ships.)</p>
<p>Affected item</p><p>Pok&eacute;mon TCG: Prismatic Evolutions Elite Trainer Box</p><p>Qty: 1</p>
</body></html>`,
    ...over,
    to: relayedTo(over.to),
  });
}

/** "Sorry, we had to cancel order #…." -- no ship-to in it. */
export function targetCancelled(over: Common): string {
  return retailerEmail({
    from: SENDERS.target,
    subject: `Sorry, we had to cancel order #${over.order}.`,
    html: `<html><body>
<p>Order # ${over.order}</p>
<h1>Your order has been canceled</h1>
<p>Hi ${over.firstName ?? "Mara"},</p>
<p>We wanted to let you know that order #${over.order} was canceled. We&rsquo;re sorry for the inconvenience. You haven&rsquo;t been charged for any items.</p>
<p>What went wrong?</p><p>Purchase limit exceeded</p><p>Payment issue</p>
</body></html>`,
    ...over,
    to: relayedTo(over.to),
  });
}

/** "Your preorder has a new release date. Order #…." */
export function targetReleaseMoved(over: Common & { releases?: string }): string {
  return retailerEmail({
    from: SENDERS.target1,
    subject: `Your preorder has a new release date. Order #${over.order}.`,
    html: `<html><body>
<p>Order #${over.order}</p>
<h1>Check out the new release date</h1>
<p>Hi ${over.firstName ?? "Mara"},</p>
<p>Thanks for your preorder. We&rsquo;re just dropping a line to let you know the release date has changed to ${over.releases ?? "Fri, Dec 18"}.</p>
<p>We&rsquo;ll reach out if there are any more changes and send an update when your items ship and we charge your card. Visit order details at any time to track the status or cancel the order.</p>
<p>Preordered item</p><p>Pok&eacute;mon TCG: Ascended Heroes Elite Trainer Box</p><p>Qty: 2</p>
</body></html>`,
    ...over,
    to: relayedTo(over.to),
  });
}

/** "Release day is getting closer! We'll process your preorder payment soon #…" */
export function targetPaymentSoon(over: Common & { releases?: string }): string {
  return retailerEmail({
    from: SENDERS.target,
    subject: `Release day is getting closer! We'll process your preorder payment soon #${over.order}`,
    html: `<html><body>
<p>Order #${over.order}</p>
<h1>${over.firstName ?? "Mara"}, your preorder&rsquo;s release date is coming soon</h1>
<p>It&rsquo;s almost time! To make sure everything is ready for release day, we will reauthorize a payment of $50.50 to your original form of payment that will be charged a week before the item&rsquo;s release date, ${over.releases ?? "Dec 18, 2026"}.</p>
<p>Please review your payment details to avoid potential cancellation. If you need to update your payment method, visit order details.</p>
</body></html>`,
    ...over,
    to: relayedTo(over.to),
  });
}

// --- Pokémon Center -----------------------------------------------------------------------

const PKC_NAV = `<p><a href="https://view.em.pokemon.com/?qs=1">view as webpage</a></p>
<p>NEW RELEASES PLUSH CLOTHING TRADING CARD GAME VIDEO GAME</p>`;

/**
 * "Thank you for shopping at PokemonCenter.com!" -- which thanks you for placing a preorder,
 * whatever was ordered.
 */
export function pokemonCenterPlaced(over: Common): string {
  const ship = over.shipTo ?? BEA;
  const address = `<td>${ship.name}<br>${ship.line1}<br>${ship.city}, ${ship.state} ${ship.zip}<br>US</td>`;
  return retailerEmail({
    from: SENDERS.pokemonCenter,
    subject: "Thank you for shopping at PokemonCenter.com!",
    html: `<html><body>${PKC_NAV}
<p>Hello, ${over.firstName ?? "Mara"}!</p>
<p>Thank you for placing a preorder with us! Below is a copy of your order details.</p>
<p>Once your preorder has been confirmed and is ready to ship, we will take payment from your card and send shipping confirmation email with tracking information.</p>
<p>If we&rsquo;re unable to charge you for your preorder, you&rsquo;ll receive a reminder email from us to update your payment information. Please do so to avoid order cancelation.</p>
<p>Order Details</p>
<p>Order Number: ${over.order}</p>
<p>Date Ordered: December 3, 2026</p>
<table><tr><td>Billing Address:</td><td>Shipping Address:</td></tr><tr>${address}${address}</tr></table>
<p>Pok&eacute;mon TCG: Mega Evolution Booster Display Box (36 Packs)</p><p>SKU #: 10-10000-101</p><p>Qty: 1</p>
<p>Order Total $176.15</p>
</body></html>`,
    ...over,
    to: relayedTo(over.to),
  });
}

/** "Your Pokémon Center order is on its way!" */
export function pokemonCenterShipped(over: Common & { tracking: string }): string {
  const ship = over.shipTo ?? BEA;
  return retailerEmail({
    from: SENDERS.pokemonCenterDirect,
    subject: "Your Pokémon Center order is on its way!",
    html: `<html><body>${PKC_NAV}
<p>Hello, ${over.firstName ?? "Mara"}!</p>
<p>Your package has shipped! Estimated delivery is 3-6 business days however where possible we&rsquo;ll try to deliver your order sooner.</p>
<p>Tracking Number: ${over.tracking}</p>
<p>Payment will be taken from your chosen payment method.</p>
<p>Order Details</p>
<p>Order Subtotal: $14.99</p>
<p>Order Number: ${over.order}</p>
<p>Fulfillment ID: 25000001</p>
<p>Date Ordered: December 3, 2026</p>
<p>Shipping Address:</p><p>${ship.name}</p><p>${ship.line1}</p><p>${ship.city}, ${ship.state} ${ship.zip}</p><p>US</p>
</body></html>`,
    ...over,
    to: over.to ?? "mara.trainer@gmail.com",
  });
}

/** "Your package has been delivered!" -- from Narvar, with the address but no name but the first. */
export function pokemonCenterDelivered(over: Common): string {
  const ship = over.shipTo ?? BEA;
  return retailerEmail({
    from: SENDERS.narvar,
    subject: "Your package has been delivered!",
    html: `<html><body>
<p>Your package has been delivered!</p>
<p>Hi ${over.firstName ?? "Mara"},</p><p>Great news!</p>
<p>Your package has been delivered to:</p><p>${ship.line1},</p><p>${ship.city},</p><p>${ship.state}</p><p>${ship.zip}</p>
<p>Fulfillment Details</p><p>Fulfillment ID: 25000001</p><p>Order Number: ${over.order}</p><p>Date Ordered: Dec 3, 2026</p>
<p>This message is sent by Narvar Inc., a Pok&eacute;mon Center fulfillment partner, about your recent order.</p>
</body></html>`,
    ...over,
    to: over.to ?? "mara.trainer@gmail.com",
  });
}

/** "Your order has been canceled" */
export function pokemonCenterCancelled(over: Common): string {
  return retailerEmail({
    from: SENDERS.pokemonCenter,
    subject: "Your order has been canceled",
    html: `<html><body>${PKC_NAV}
<p>Hello, ${over.firstName ?? "Mara"},</p>
<p>We&rsquo;re sorry that the below item(s) from your order couldn&rsquo;t be processed hence been canceled.</p>
<p>You will not be charged for the canceled item(s) in your order, though you may see a temporary authorization on funds in your bank account.</p>
<p>Order Details</p><p>Order Number: ${over.order}</p><p>Date Ordered: December 3, 2026</p>
</body></html>`,
    ...over,
    to: relayedTo(over.to),
  });
}
