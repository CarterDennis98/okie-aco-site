import { describe, expect, it } from "vitest";
import { matchesSearch, searchTerms, type SearchableProfile } from "@/lib/vault/profile-search";

const profile: SearchableProfile = {
  name: "shockereyes - 6",
  email: "Shocker.Eyes+t6@Gmail.com",
  firstName: "Jane",
  lastName: "Doe",
  shipCity: "Tulsa",
  shipState: "OK",
  phone: "(405) 555-1234",
};

describe("searchTerms", () => {
  it("splits on whitespace and lowercases", () => {
    expect(searchTerms("  Shocker   GMAIL ")).toEqual(["shocker", "gmail"]);
    expect(searchTerms(undefined)).toEqual([]);
  });

  it("caps a pasted paragraph so it can't become an unsatisfiable AND", () => {
    expect(searchTerms(Array.from({ length: 30 }, (_, i) => `w${i}`).join(" "))).toHaveLength(10);
  });
});

describe("matchesSearch", () => {
  const finds = (typed: string, of = profile) => matchesSearch(of, searchTerms(typed));

  it("matches the profile name, case-insensitively", () => {
    expect(finds("SHOCKER")).toBe(true);
    expect(finds("- 6")).toBe(true);
  });

  it("matches the account email and its domain", () => {
    expect(finds("gmail.com")).toBe(true);
    expect(finds("+t6")).toBe(true);
  });

  it("matches a full name spanning two columns", () => {
    expect(finds("jane doe")).toBe(true);
    expect(finds("doe")).toBe(true);
  });

  it("matches the city and state", () => {
    expect(finds("tulsa")).toBe(true);
    expect(finds("ok")).toBe(true);
  });

  it("matches a phone typed without punctuation", () => {
    expect(finds("4055551234")).toBe(true);
    expect(finds("555-1234")).toBe(true);
  });

  it("requires every term to match something", () => {
    expect(finds("shocker tulsa")).toBe(true);
    // Second term matches nothing, so the whole search misses -- otherwise a stray word
    // would widen the result set instead of narrowing it.
    expect(finds("shocker yahoo")).toBe(false);
  });

  it("keeps everything when nothing is typed", () => {
    expect(finds("")).toBe(true);
  });

  it("tolerates a profile with the optional columns missing", () => {
    const sparse: SearchableProfile = { name: "bare - 1", email: "b@aol.com" };
    expect(finds("bare", sparse)).toBe(true);
    expect(finds("tulsa", sparse)).toBe(false);
  });
});
