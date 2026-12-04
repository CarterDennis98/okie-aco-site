import { describe, expect, it } from "vitest";
import { decodeWords, headerSummary, htmlToText, parseMail } from "@/lib/marketplace/mime";
import { quotedPrintable, retailerEmail, targetPlaced } from "../../../tests/marketplace/emails";

describe("parseMail", () => {
  it("reads the headers and both parts of a multipart/alternative email", () => {
    const mail = parseMail(
      Buffer.from(
        retailerEmail({
          subject: "Your Pokémon Center order — on its way",
          to: '"Win One" <Win1@iCloud.com>, other@example.com',
          html: "<p>Hello&nbsp;there &amp; welcome</p><p><a href='https://example.com/a?b=1&amp;c=2'>link</a></p>",
          text: "Hello there, plain",
        }),
        "utf8",
      ),
    );
    expect(mail.subject).toBe("Your Pokémon Center order — on its way");
    expect(mail.from).toBe("Target <orders@oe.target.com>");
    expect(mail.fromAddress).toBe("orders@oe.target.com");
    expect(mail.messageId).toBe("<order-1@oe.target.com>");
    expect(mail.date?.toISOString()).toBe("2026-12-03T20:22:11.000Z");
    expect(mail.recipients).toEqual(["win1@icloud.com", "other@example.com", "seller@gmail.com"]);
    expect(mail.text).toContain("Hello there, plain");
    expect(mail.text).toContain("Hello there & welcome");
    expect(mail.links).toEqual(["https://example.com/a?b=1&c=2"]);
  });

  it("decodes quoted-printable UTF-8 split across soft line breaks", () => {
    const long = `${"x".repeat(70)} Pokémon — ${"y".repeat(80)} café`;
    expect(quotedPrintable(long)).toContain("=\r\n");
    const mail = parseMail(retailerEmail({ subject: "Order confirmed", html: `<p>${long}</p>`, text: "-" }));
    expect(mail.text).toContain(long);
  });

  it("walks nested parts, reads a forwarded email, and skips attachments", () => {
    const raw = [
      "From: Seller <seller@gmail.com>",
      "Subject: Fwd: Thanks for your order!",
      'Content-Type: multipart/mixed; boundary="outer"',
      "",
      "--outer",
      'Content-Type: multipart/related; boundary="inner"',
      "",
      "--inner",
      "Content-Type: text/plain",
      "",
      "See below",
      "--inner",
      "Content-Type: image/png",
      "Content-Transfer-Encoding: base64",
      "",
      "iVBORw0KGgo=",
      "--inner--",
      "--outer",
      "Content-Type: message/rfc822",
      "",
      targetPlaced({ order: "102003900000001" }),
      "--outer",
      'Content-Type: text/plain; name="notes.txt"',
      "Content-Disposition: attachment; filename=notes.txt",
      "",
      "SECRET ATTACHMENT TEXT",
      "--outer--",
      "",
    ].join("\r\n");
    const mail = parseMail(raw);
    expect(mail.text).toContain("See below");
    expect(mail.text).toContain("Order #102003900000001");
    expect(mail.text).toContain("Pokémon TCG");
    expect(mail.text).not.toContain("SECRET");
  });

  it("still reads a message cut off part-way, as the capped download leaves it", () => {
    const full = targetPlaced({ order: "102003900000001" });
    const cut = full.slice(0, full.indexOf("Content-Type: text/html") + 400);
    expect(parseMail(cut).text).toContain("Order #102003900000001");
  });

  it("never throws on junk", () => {
    for (const junk of ["", "no headers at all", "Content-Type: multipart/mixed\r\n\r\n--x", "\u0000ÿ\r\n\r\n=?x?Q?=ZZ?="]) {
      expect(() => parseMail(junk)).not.toThrow();
    }
    expect(parseMail("Subject: hi\r\nDate: not a date\r\n\r\nbody").date).toBeNull();
  });
});

describe("decodeWords", () => {
  it("joins encoded words before decoding, so a character split across them survives", () => {
    const bytes = Buffer.from("Pokémon", "utf8");
    const value = `=?UTF-8?B?${bytes.subarray(0, 4).toString("base64")}?= =?UTF-8?B?${bytes.subarray(4).toString("base64")}?=`;
    expect(decodeWords(value)).toBe("Pokémon");
    expect(decodeWords("=?iso-8859-1?Q?caf=E9_order?= #12")).toBe("café order #12");
    expect(decodeWords("plain text")).toBe("plain text");
  });
});

describe("htmlToText", () => {
  it("keeps table rows on lines, drops scripts and styles, and decodes entities", () => {
    const { text, links } = htmlToText(
      `<style>.a{}</style><script>alert(1)</script><table><tr><td>Order</td><td>#102003900000001</td></tr><tr><td>Total</td><td>&#36;99.98</td></tr></table><a href="https://t.example/x">Track&nbsp;it</a><!-- hidden 999 -->`,
    );
    expect(text.split("\n")).toEqual(["Order #102003900000001", "Total $99.98", "Track it"]);
    expect(links).toEqual(["https://t.example/x"]);
  });
});

describe("headerSummary", () => {
  it("reads the From, To, Subject and Message-ID the reader fetches first", () => {
    const summary = headerSummary(
      "From: =?UTF-8?Q?Pok=C3=A9mon_Center?= <orders@pokemoncenter.com>\r\nTo: Hide My Email <Win1@iCloud.com>\r\n" +
        "Subject: Order\r\n confirmed\r\nMessage-ID: <x@y>\r\n\r\n",
    );
    expect(summary).toEqual({
      from: "Pokémon Center <orders@pokemoncenter.com>",
      fromAddress: "orders@pokemoncenter.com",
      recipients: ["win1@icloud.com"],
      subject: "Order confirmed",
      messageId: "<x@y>",
    });
  });
});
