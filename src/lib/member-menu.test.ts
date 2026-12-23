import { describe, expect, it } from "vitest";
import { currentHref, memberMenu } from "@/lib/member-menu";

const OPERATOR = "999900000000008001";
const NONE = { requests: 0, payments: 0, changes: 0 };
const member = {
  discordUserId: "999900000000008002",
  isAdmin: false,
  isServices: false,
  adminSites: [] as string[],
};
const runner = { ...member, adminSites: ["crunchyroll"] };
const fullAdmin = { ...member, isAdmin: true, isServices: true, adminSites: "all" as const };
const operator = { ...fullAdmin, discordUserId: OPERATOR };

const labels = (menu: ReturnType<typeof memberMenu>) => ({
  main: menu.main.map((item) => item.label),
  admin: menu.admin.map((item) => item.label),
});

describe("memberMenu", () => {
  it("gives a member four links and no admin menu", () => {
    expect(labels(memberMenu(member, NONE, OPERATOR))).toEqual({
      main: ["Dashboard", "Profiles", "Products", "Marketplace"],
      admin: [],
    });
  });

  it("adds Services for the people who work the queue", () => {
    const { main } = labels(memberMenu({ ...member, isServices: true }, NONE, OPERATOR));
    expect(main).toContain("Services");
  });

  it("gives a runner Charges and Profiles only", () => {
    expect(labels(memberMenu(runner, NONE, OPERATOR)).admin).toEqual(["Charges", "Profiles"]);
  });

  it("keeps Export for the operator, not every full admin", () => {
    expect(labels(memberMenu(fullAdmin, NONE, OPERATOR)).admin).toEqual([
      "Charges",
      "Profiles",
      "App passwords",
    ]);
    expect(labels(memberMenu(operator, NONE, OPERATOR)).admin).toContain("Export");
    // No operator configured at all: nobody's page.
    expect(labels(memberMenu(operator, NONE, null)).admin).not.toContain("Export");
  });

  it("puts each count on its own link, in words", () => {
    const menu = memberMenu(operator, { requests: 2, payments: 1, changes: 5 }, OPERATOR);
    const waiting = [...menu.main, ...menu.admin]
      .filter((item) => item.waiting > 0)
      .map((item) => [item.href, item.waiting, item.waitingLabel]);
    expect(waiting).toEqual([
      ["/dashboard/services", 2, "2 requests to claim"],
      ["/admin/charges", 1, "1 payment to confirm"],
      ["/admin/profiles", 5, "5 changes to confirm"],
    ]);
  });
});

describe("currentHref", () => {
  const menu = memberMenu(operator, NONE, OPERATOR);

  it.each([
    ["/dashboard", "/dashboard"],
    ["/dashboard/charges/abc", "/dashboard"],
    ["/dashboard/profiles", "/dashboard/profiles"],
    ["/dashboard/products/topps", "/dashboard/products"],
    ["/dashboard/marketplace/claims/abc", "/dashboard/marketplace"],
    ["/admin/profiles", "/admin/profiles"],
    ["/privacy", null],
  ])("puts %s under %s", (pathname, href) => {
    expect(currentHref(menu, pathname)).toBe(href);
  });

  it("puts a member's own request under Dashboard, whose Charges list links to it", () => {
    expect(currentHref(memberMenu(member, NONE, OPERATOR), "/dashboard/services/abc")).toBe(
      "/dashboard",
    );
  });
});
