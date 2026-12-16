import { describe, expect, it } from "vitest";
import { supportedSites } from "@/lib/sites";
import {
  DEFAULT_MAILBOX_FORMAT,
  DEFAULT_PROFILE_FORMAT,
  isMailboxFormat,
  isProfileFormat,
  profileFormatLabel,
  siteMailboxFormats,
  siteProfileFormats,
} from "@/lib/vault/profile-format";

describe("siteProfileFormats", () => {
  it("offers Hidden's CSV beside AYCD's file on Costco", () => {
    expect(siteProfileFormats("costco")).toEqual(["aycd", "hidden"]);
    expect(siteProfileFormats("Costco")).toEqual(["aycd", "hidden"]);
  });

  it("opens on Makebot's CSV on Topps, with AYCD's file still beside it", () => {
    expect(siteProfileFormats("topps")).toEqual(["makebot", "aycd"]);
    expect(siteProfileFormats("shop.topps.com")).toEqual(["makebot", "aycd"]);
  });

  it("offers AYCD's file alone everywhere else, a new retailer included", () => {
    for (const site of supportedSites().filter((s) => s.key !== "costco" && s.key !== "topps")) {
      expect(siteProfileFormats(site.key), site.key).toEqual(["aycd"]);
    }
    expect(siteProfileFormats("some-new-store")).toEqual(["aycd"]);
    expect(siteProfileFormats(null)).toEqual(["aycd"]);
  });

  it("always offers the file a URL with no format gets", () => {
    for (const site of supportedSites()) {
      expect(siteProfileFormats(site.key), site.key).toContain(DEFAULT_PROFILE_FORMAT);
    }
  });
});

describe("siteMailboxFormats", () => {
  it("opens on Makebot's lines on Topps, and is the CSV alone anywhere else or nowhere", () => {
    expect(siteMailboxFormats("topps")).toEqual(["makebot", "csv"]);
    for (const site of supportedSites().filter((s) => s.key !== "topps")) {
      expect(siteMailboxFormats(site.key), site.key).toEqual([DEFAULT_MAILBOX_FORMAT]);
    }
    expect(siteMailboxFormats("")).toEqual([DEFAULT_MAILBOX_FORMAT]);
  });

  it("knows the two, and nothing else", () => {
    expect(isMailboxFormat("csv")).toBe(true);
    expect(isMailboxFormat("makebot")).toBe(true);
    for (const value of ["aycd", "", null, undefined, "toString"]) {
      expect(isMailboxFormat(value), String(value)).toBe(false);
    }
  });
});

describe("isProfileFormat", () => {
  it("knows the three formats and nothing else", () => {
    expect(isProfileFormat("aycd")).toBe(true);
    expect(isProfileFormat("hidden")).toBe(true);
    expect(isProfileFormat("makebot")).toBe(true);
    for (const value of ["accounts", "imap", "Hidden", "", null, undefined, "toString"]) {
      expect(isProfileFormat(value), String(value)).toBe(false);
    }
  });

  it("labels each by its bot's name", () => {
    expect(profileFormatLabel("aycd")).toBe("AYCD");
    expect(profileFormatLabel("hidden")).toBe("Hidden");
    expect(profileFormatLabel("makebot")).toBe("Makebot");
  });
});
