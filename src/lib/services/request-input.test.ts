import { describe, expect, it } from "vitest";
import {
  accountsText,
  MAX_NOTE_LENGTH,
  mergeAccounts,
  parseAccountLines,
  parseBandaiRequest,
  parseEmailList,
  parseGenRequest,
  type GenRequestFields,
} from "@/lib/services/request-input";

const prices = { maxEmails: 750 };

function fields(overrides: Partial<GenRequestFields>): GenRequestFields {
  return { source: "HME", count: "", ownEmails: "", target: false, pkc: false, note: "", ...overrides };
}

describe("parseEmailList", () => {
  it("reads one per line, or split by commas, semicolons and spaces", () => {
    const list = parseEmailList("a@x.com\nB@X.com, c@y.co;d@z.io  e@w.net\r\n");
    expect(list.emails).toEqual(["a@x.com", "b@x.com", "c@y.co", "d@z.io", "e@w.net"]);
    expect(list.invalid).toEqual([]);
  });

  it("drops repeats, ignoring case", () => {
    const list = parseEmailList("a@x.com\nA@x.com\na@x.com");
    expect(list.emails).toEqual(["a@x.com"]);
    expect(list.duplicates).toBe(2);
  });

  it("names what isn't an address", () => {
    const list = parseEmailList("a@x.com\nnot-an-email\nb@\n<c@x.com>");
    expect(list.emails).toEqual(["a@x.com", "c@x.com"]);
    expect(list.invalid).toEqual(["not-an-email", "b@"]);
  });
});

describe("parseGenRequest", () => {
  it("takes an HME count up to the cap", () => {
    const ok = parseGenRequest(fields({ count: "750", target: true }), prices);
    expect(ok).toEqual({
      ok: true,
      value: { source: "HME", emailCount: 750, ownEmails: null, target: true, pkc: false, note: null },
    });
    expect(parseGenRequest(fields({ count: "751" }), prices).ok).toBe(false);
    expect(parseGenRequest(fields({ count: "0" }), prices).ok).toBe(false);
    expect(parseGenRequest(fields({ count: "12.5" }), prices).ok).toBe(false);
  });

  it("lets HMEs stand alone", () => {
    expect(parseGenRequest(fields({ count: "5" }), prices).ok).toBe(true);
  });

  it("needs a service on top of the member's own list", () => {
    const bare = parseGenRequest(fields({ source: "OWN", ownEmails: "a@x.com" }), prices);
    expect(bare.ok).toBe(false);
    const ok = parseGenRequest(fields({ source: "OWN", ownEmails: "a@x.com\nb@x.com", pkc: true }), prices);
    expect(ok.ok && ok.value.emailCount).toBe(2);
    expect(ok.ok && ok.value.ownEmails).toEqual(["a@x.com", "b@x.com"]);
  });

  it("refuses a list with something in it that isn't an address", () => {
    const bad = parseGenRequest(fields({ source: "OWN", ownEmails: "a@x.com\noops", target: true }), prices);
    expect(bad).toEqual({ ok: false, error: "This isn't an email address: oops" });
  });

  it("refuses a list over the cap", () => {
    const many = Array.from({ length: 751 }, (_, i) => `m${i}@x.com`).join("\n");
    const result = parseGenRequest(fields({ source: "OWN", ownEmails: many, target: true }), prices);
    expect(result.ok).toBe(false);
  });

  it("keeps a note, trimmed", () => {
    const ok = parseGenRequest(fields({ count: "1", note: "  forward to my main  " }), prices);
    expect(ok.ok && ok.value.note).toBe("forward to my main");
  });
});

describe("parseAccountLines", () => {
  it("reads email:password, keeping colons inside the password", () => {
    const list = parseAccountLines("a@x.com:pass1\nB@x.com:pa:ss:2\n\nc@x.com:::three");
    expect(list.accounts).toEqual([
      { email: "a@x.com", password: "pass1" },
      { email: "b@x.com", password: "pa:ss:2" },
      { email: "c@x.com", password: "three" },
    ]);
    expect(list.invalid).toEqual([]);
  });

  it("numbers bad lines without echoing a password", () => {
    const list = parseAccountLines("a@x.com:ok\nno-colon-secret\nb@x.com:\nnot-email:secret");
    expect(list.invalid).toEqual([
      { line: 2, text: "no-colon-secret" },
      { line: 3, text: "b@x.com" },
      { line: 4, text: "not-email" },
    ]);
  });

  it("keeps the first of a repeated email", () => {
    const list = parseAccountLines("a@x.com:one\na@x.com:two");
    expect(list.accounts).toEqual([{ email: "a@x.com", password: "one" }]);
    expect(list.duplicates).toBe(1);
  });
});

describe("mergeAccounts", () => {
  it("appends, a later line for the same email replacing the earlier", () => {
    const merged = mergeAccounts(
      [{ email: "a@x.com", password: "1" }, { email: "b@x.com", password: "2" }],
      [{ email: "b@x.com", password: "22" }, { email: "c@x.com", password: "3" }],
    );
    expect(accountsText(merged)).toBe("a@x.com:1\nb@x.com:22\nc@x.com:3");
  });
});

describe("parseBandaiRequest", () => {
  it("takes a count and a note", () => {
    expect(parseBandaiRequest({ count: " 25 ", note: "  for the Gundam drop " })).toEqual({
      ok: true,
      value: { count: 25, note: "for the Gundam drop" },
    });
    expect(parseBandaiRequest({ count: "1", note: "   " })).toEqual({ ok: true, value: { count: 1, note: null } });
  });

  it("refuses anything but a whole number from 1 to 200", () => {
    for (const count of ["", "0", "-3", "2.5", "ten", "1e2"]) {
      expect(parseBandaiRequest({ count, note: "" }).ok).toBe(false);
    }
    expect(parseBandaiRequest({ count: "200", note: "" }).ok).toBe(true);
    expect(parseBandaiRequest({ count: "201", note: "" })).toEqual({
      ok: false,
      error: "One request can make at most 200 accounts. Split it in two.",
    });
  });

  it("keeps the note to the same length as the other requests'", () => {
    const result = parseBandaiRequest({ count: "3", note: "x".repeat(900) });
    expect(result.ok && result.value.note?.length).toBe(MAX_NOTE_LENGTH);
  });
});
