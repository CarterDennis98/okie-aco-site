import { describe, expect, it } from "vitest";
import {
  ACCOUNT_FORMAT_KEYS,
  ACCOUNT_FORMATS,
  DEFAULT_ACCOUNT_FORMAT,
  accountFormatLabel,
  isAccountFormat,
  splitAccountLine,
} from "@/lib/vault/account-format";

/**
 * The accounts file's line shapes. The picker lists them in this order, the export route
 * accepts exactly these keys as `sep`, and the logins import and the raffle-only paste box read
 * every one of them back -- so adding one here means checking splitAccountLine can tell it apart.
 */
describe("account formats", () => {
  it("offers the three shapes the team's bots read", () => {
    expect(ACCOUNT_FORMAT_KEYS.map(accountFormatLabel)).toEqual([
      "email:password",
      "email:::password",
      "email;password",
    ]);
  });

  it("defaults to email:password, the file every bot was loaded with before the choice", () => {
    expect(ACCOUNT_FORMATS[DEFAULT_ACCOUNT_FORMAT]).toBe(":");
  });

  /** It guards a query param and a browser's stored choice, so neither can name a separator. */
  it("knows its own keys and nothing else", () => {
    for (const key of ACCOUNT_FORMAT_KEYS) expect(isAccountFormat(key)).toBe(true);
    for (const value of [":", ";", ":::", "", "Colon", "toString", "__proto__", null, 1]) {
      expect(isAccountFormat(value), JSON.stringify(value)).toBe(false);
    }
  });
});

/**
 * One line, split: what both the logins import and the raffle-only paste box read with. Passwords
 * with colons and semicolons in them are common, so a password keeps every one it holds, whichever
 * separator the line was written with.
 */
describe("splitting an accounts line", () => {
  it("reads each shape, keeping the separators a password holds", () => {
    expect(splitAccountLine("Me@Example.com:pa:ss;word")).toEqual({
      email: "me@example.com",
      password: "pa:ss;word",
    });
    expect(splitAccountLine("me@example.com:::pa:ss")).toEqual({
      email: "me@example.com",
      password: "pa:ss",
    });
    expect(splitAccountLine("me@example.com;pa;ss:word")).toEqual({
      email: "me@example.com",
      password: "pa;ss:word",
    });
  });

  it("trims the line and the email, but nothing inside the password", () => {
    expect(splitAccountLine("  me@example.com : pass word  ")).toEqual({
      email: "me@example.com",
      password: " pass word",
    });
  });

  it("leaves judging the parts to whoever asked", () => {
    expect(splitAccountLine("me@example.com:")).toEqual({ email: "me@example.com", password: "" });
    expect(splitAccountLine("Not An Email:pass")).toEqual({
      email: "not an email",
      password: "pass",
    });
  });

  it("finds no account on a line with no separator, or nothing before one", () => {
    for (const line of ["", "   ", "me@example.com", ":password", ";password", ":::password"]) {
      expect(splitAccountLine(line), JSON.stringify(line)).toBeNull();
    }
  });
});
