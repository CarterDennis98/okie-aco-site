import { describe, expect, it } from "vitest";
import { loginFull, loginStanding, profilesOnLogin } from "@/lib/vault/shared-login";

describe("profilesOnLogin", () => {
  const profiles = [
    { name: "carter", email: "buyer@gmail.com" },
    { name: "carter - 2", email: "b.uyer@gmail.com" },
    { name: "carter - 3", email: "Buyer@Gmail.com" },
  ];

  it("finds the profiles on one email, however it was typed", () => {
    expect(profilesOnLogin(profiles, " BUYER@gmail.com ").map((p) => p.name)).toEqual([
      "carter",
      "carter - 3",
    ]);
  });

  it("takes a dotted Gmail address as the different account it is", () => {
    expect(profilesOnLogin(profiles, "b.uyer@gmail.com").map((p) => p.name)).toEqual([
      "carter - 2",
    ]);
  });

  it("matches nothing on a field that's still empty", () => {
    expect(profilesOnLogin([{ email: "" }], "  ")).toEqual([]);
  });
});

describe("loginStanding", () => {
  const one = { name: "carter", email: "real@gmail.com" };
  const two = { name: "carter - 2", email: "real@gmail.com" };
  const dotted = { name: "carter - 3", email: "re.al@gmail.com" };

  it("puts a new profile on a login of its own, or with the ones already on it", () => {
    expect(loginStanding("topps", [one, two], "new@gmail.com")).toEqual({ is: "alone", with: [] });
    expect(loginStanding("topps", [one, two, dotted], "Real@gmail.com ")).toEqual({
      is: "joining",
      with: ["carter", "carter - 2"],
    });
    // Nothing typed yet, so nothing to say.
    expect(loginStanding("topps", [one], " ")).toEqual({ is: "alone", with: [] });
  });

  it("says when that login is full", () => {
    const five = [1, 2, 3, 4, 5].map((n) => ({ name: `carter - ${n}`, email: one.email }));
    expect(loginStanding("topps", five, one.email).is).toBe("full");
    // An edit of one already on it isn't asking for a place: four others, and itself.
    expect(loginStanding("topps", five.slice(1), one.email, one.email).is).toBe("shared");
  });

  it("follows an edited profile from one login to another", () => {
    // carter - 3 fixing its dotted address onto the real one.
    expect(loginStanding("topps", [one, two], one.email, dotted.email)).toEqual({
      is: "joining",
      with: ["carter", "carter - 2"],
    });
    // carter - 2 leaving the login it shares with carter.
    expect(loginStanding("topps", [one, dotted], "own@gmail.com", two.email)).toEqual({
      is: "leaving",
      with: ["carter"],
    });
    // carter - 3 has its login to itself, so a new email only renames it.
    expect(loginStanding("topps", [one, two], "own@gmail.com", dotted.email).is).toBe("alone");
  });

  it("has nothing to say where a login takes one profile", () => {
    expect(loginStanding("target", [one], one.email).is).toBe("alone");
  });
});

describe("loginFull", () => {
  it("names the profile where a login takes one", () => {
    expect(loginFull("target", ["carter - 2"])).toBe(
      "carter - 2 already uses that email on this retailer. Each profile needs its own.",
    );
  });

  it("gives the limit where it takes several", () => {
    expect(loginFull("topps", ["a", "b", "c", "d", "e"])).toBe(
      "That Topps account already has 5 profiles on it, the most it can take. Use another account for this one.",
    );
  });
});
