import { describe, expect, it } from "vitest";
import { movedSection, NEEDS_FIXING, profilesHref, tabFrom } from "@/lib/vault/profile-tabs";

describe("profilesHref", () => {
  it("leaves the first tab out of the address", () => {
    expect(profilesHref()).toBe("/dashboard/profiles");
    expect(profilesHref({ tab: "profiles" })).toBe("/dashboard/profiles");
  });

  it("names a tab or a retailer", () => {
    expect(profilesHref({ tab: "app-passwords" })).toBe("/dashboard/profiles?tab=app-passwords");
    expect(profilesHref({ site: NEEDS_FIXING })).toBe("/dashboard/profiles?site=needs-fixing");
  });
});

describe("tabFrom", () => {
  it("reads a tab, and falls back to the first", () => {
    expect(tabFrom("requests")).toBe("requests");
    expect(tabFrom(undefined)).toBe("profiles");
    expect(tabFrom("nonsense")).toBe("profiles");
    expect(tabFrom(["requests"])).toBe("profiles");
  });
});

describe("movedSection", () => {
  it("sends a link to an old section to its tab", () => {
    expect(movedSection("#email-app-passwords")).toBe("/dashboard/profiles?tab=app-passwords");
    expect(movedSection("#premium-bandai")).toBe("/dashboard/profiles?tab=requests");
    expect(movedSection("")).toBeNull();
    expect(movedSection("#toString")).toBeNull();
  });
});
