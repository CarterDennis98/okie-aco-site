import { describe, expect, it } from "vitest";
import {
  exportHandle,
  exportHref,
  exportNames,
  isSellerFormat,
  SELLER_FORMATS,
} from "@/lib/marketplace/claim-export";

describe("asking for an export", () => {
  it("asks for each claim by its own batch", () => {
    expect(exportHref(["one"])).toBe("/api/marketplace/export?batch=one");
    expect(exportHref(["one", "two"])).toBe("/api/marketplace/export?batch=one&batch=two");
  });

  it("names the bot, except AYCD, whose link is the one there always was", () => {
    expect(exportHref(["one"], "aycd")).toBe("/api/marketplace/export?batch=one");
    expect(exportHref(["one"], "valor")).toBe("/api/marketplace/export?batch=one&format=valor");
    expect(exportHref(["one", "two"], "shikari")).toBe(
      "/api/marketplace/export?batch=one&batch=two&format=shikari",
    );
  });

  it("knows its three bots and nothing else", () => {
    expect(Object.keys(SELLER_FORMATS)).toEqual(["aycd", "valor", "shikari"]);
    expect(Object.keys(SELLER_FORMATS).every(isSellerFormat)).toBe(true);
    for (const other of ["", "AYCD", "hidden", "constructor", "toString", null, 1]) {
      expect(isSellerFormat(other), String(other)).toBe(false);
    }
  });
});

describe("what an export's profiles are called", () => {
  it("numbers each buyer's on their own, across everything they bought", () => {
    expect(exportNames(["juniper", "rook", "juniper", "juniper"])).toEqual([
      "MP juniper 1",
      "MP rook 1",
      "MP juniper 2",
      "MP juniper 3",
    ]);
  });

  it("never gives two profiles one name, even when two usernames shorten to the same", () => {
    const long = "a_really_long_username_by";
    const names = exportNames([`${long}_one`, `${long}_two`, "Ren", "ren", "★★", "☆"]);
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(names.length);
    expect(names.slice(4)).toEqual(["MP buyer 1", "MP buyer 2"]);
  });

  it("keeps a username to what a file's name can hold", () => {
    expect(exportHandle("jd_4821.x-y")).toBe("jd_4821.x-y");
    expect(exportHandle('../"king" 👑')).toBe("..king");
    expect(exportHandle("👑")).toBe("buyer");
  });
});
