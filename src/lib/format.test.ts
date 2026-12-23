import { describe, expect, it } from "vitest";
import { listNames, namesItsDate, person, shortDate } from "@/lib/format";

describe("listNames", () => {
  it("reads as a person would say it", () => {
    expect(listNames(["carter"])).toBe("carter");
    expect(listNames(["carter", "carter - 2"])).toBe("carter and carter - 2");
    expect(listNames(["carter", "carter - 2", "carter - 3"])).toBe(
      "carter, carter - 2 and carter - 3",
    );
  });

  it("says nothing of nobody", () => {
    expect(listNames([])).toBe("");
  });
});

describe("shortDate", () => {
  const now = new Date("2026-12-22T18:00:00Z");

  it("is the day in Central, not UTC", () => {
    expect(shortDate(new Date("2026-12-09T03:00:00Z"), now)).toBe("Dec 8");
  });

  it("adds the year once it isn't this one", () => {
    expect(shortDate(new Date("2025-12-18T18:00:00Z"), now)).toBe("Dec 18, 2025");
    // New Year's Eve in Central, already January in UTC.
    expect(shortDate(new Date("2027-01-01T03:00:00Z"), now)).toBe("Dec 31");
  });
});

describe("namesItsDate", () => {
  it("knows a drop named by its date from one that isn't", () => {
    expect(namesItsDate("12/18/2026")).toBe(true);
    expect(namesItsDate("Premium Bandai · 9/27/2026")).toBe(true);
    expect(namesItsDate("Not in a billed drop")).toBe(false);
  });
});

describe("person", () => {
  it("adds the username only when it says something the name doesn't", () => {
    expect(person("Rook", "rook.example")).toBe("Rook (@rook.example)");
    expect(person("Rook", "rook")).toBe("Rook");
    expect(person("Rook", null)).toBe("Rook");
  });
});
