import { describe, expect, it } from "vitest";
import { memberFixes } from "@/lib/vault/fixes";

const fine = { cardExpired: false, failures: null, error: null };
const tracking = { on: true, refused: [], uncovered: [] };
const texts = (input: Partial<Parameters<typeof memberFixes>[0]>) =>
  memberFixes({ profiles: [], needingAppPassword: [], tracking, ...input }).map((f) => f.text);

describe("memberFixes", () => {
  it("is empty when nothing's wrong", () => {
    expect(texts({ profiles: [fine, fine] })).toEqual([]);
  });

  it("counts each problem, worst first, one or many", () => {
    expect(
      texts({
        profiles: [
          { ...fine, cardExpired: true },
          { ...fine, failures: { risk: "high" } },
          { ...fine, failures: { risk: "flagged" } },
          { ...fine, error: { note: "x" } },
        ],
        needingAppPassword: ["a@example.com"],
      }),
    ).toEqual([
      "1 profile has an error",
      "2 profiles have failed checkouts",
      "1 card has expired",
      "1 email needs an app password",
    ]);
  });

  it("names an email whose app password stopped working", () => {
    const [fix] = memberFixes({
      profiles: [],
      needingAppPassword: [],
      tracking: { ...tracking, refused: ["a@example.com"] },
    });
    expect(fix).toEqual({
      text: "The app password for a@example.com stopped working",
      href: "/dashboard/profiles#email-app-passwords",
    });
  });

  it("adds the emails only order tracking needs, never counting one twice", () => {
    const uncovered = [
      { label: "Target", emails: ["a@example.com"] },
      { label: "Pokémon Center", emails: ["a@example.com", "b@example.com"] },
    ];
    expect(
      texts({ needingAppPassword: ["a@example.com"], tracking: { ...tracking, uncovered } }),
    ).toEqual([
      "1 email needs an app password",
      "b@example.com needs an app password to track its Pokémon Center orders",
    ]);
    expect(texts({ tracking: { ...tracking, uncovered: [uncovered[1]] } })).toEqual([
      "2 Pokémon Center emails need an app password to track their orders",
    ]);
  });

  it("says nothing about order tracking while it's off", () => {
    expect(
      texts({
        tracking: {
          on: false,
          refused: ["a@example.com"],
          uncovered: [{ label: "Target", emails: ["b@example.com"] }],
        },
      }),
    ).toEqual([]);
  });
});
