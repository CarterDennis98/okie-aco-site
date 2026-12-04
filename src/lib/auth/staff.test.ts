/**
 * Who the team roles make someone. Pure: the roles in, the flags out.
 *
 * What matters is that selling comes from either the Team role or the Marketplace Seller role
 * -- one given to members outside the team -- and that neither of those opens the generation
 * queue, which stays with the Services role.
 */
import { describe, expect, it } from "vitest";
import { SELLER_ROLE, SERVICES_ROLE, STAFF_ROLES, TEAM_ROLE, staffFlagsFor } from "./staff";

// A role that grants nothing here, like the OG role.
const OTHER = "1000000000000000001";

describe("staffFlagsFor", () => {
  it("makes the Team role a seller, and nothing more", () => {
    expect(staffFlagsFor([TEAM_ROLE], false)).toEqual({ isServices: false, isSeller: true });
  });

  it("makes the Marketplace Seller role a seller, and nothing more", () => {
    expect(staffFlagsFor([OTHER, SELLER_ROLE], false)).toEqual({
      isServices: false,
      isSeller: true,
    });
  });

  it("keeps the generation queue to the Services role", () => {
    expect(staffFlagsFor([SERVICES_ROLE], false)).toEqual({ isServices: true, isSeller: false });
    expect(staffFlagsFor([SERVICES_ROLE, SELLER_ROLE], false)).toEqual({
      isServices: true,
      isSeller: true,
    });
  });

  it("gives a member with none of them neither", () => {
    expect(staffFlagsFor([], false)).toEqual({ isServices: false, isSeller: false });
    expect(staffFlagsFor([OTHER], false)).toEqual({ isServices: false, isSeller: false });
  });

  it("makes a full admin both, whatever they hold", () => {
    expect(staffFlagsFor([], true)).toEqual({ isServices: true, isSeller: true });
  });
});

describe("STAFF_ROLES", () => {
  // The roles the site applies from the bot's posts; one missing here is ignored when it arrives.
  it("lists all three", () => {
    expect([...STAFF_ROLES].sort()).toEqual([SELLER_ROLE, SERVICES_ROLE, TEAM_ROLE].sort());
  });
});
