import { describe, expect, it } from "vitest";
import { checkoutLine, dueLine, winsLine } from "@/lib/marketplace/claim-lines";

describe("a claim's lines", () => {
  it.each([
    [1, 1, 0, "1 unit"],
    [1, 2, 0, "2 units"],
    [2, 1, 0, "2 wins, 1 unit each"],
    [2, 2, 0, "2 wins, 2 units each"],
    // Some cancelled since: counted after it.
    [3, 2, 1, "3 wins, 2 units each · 1 cancelled"],
    // All of them: the status says so already.
    [2, 2, 2, "2 wins, 2 units each"],
    [1, 2, 1, "2 units"],
  ])("%i win(s) of %i unit(s), %i cancelled, read %j", (wins, qty, cancelled, line) => {
    expect(winsLine(wins, qty, cancelled)).toBe(line);
  });

  it("leaves the retailer off a profile's label where it's the listing's own site", () => {
    expect(checkoutLine(["Target · jint4ma"], "Target")).toBe("jint4ma");
    expect(checkoutLine(["Target · jint4ma", "Target · jint4ma - 2"], "Target")).toBe(
      "jint4ma, jint4ma - 2",
    );
    // Another retailer's profile keeps it: that's worth saying.
    expect(checkoutLine(["Pokémon Center · ash - 1"], "Target")).toBe("Pokémon Center · ash - 1");
    // An address and card aren't a profile, and keep their whole label.
    expect(checkoutLine(["Home · Visa ···· 4242"], "Target")).toBe("Home · Visa ···· 4242");
  });

  it("says each once, and past three only the first two and how many more", () => {
    expect(checkoutLine(["Target · a", "Target · a"], "Target")).toBe("a");
    expect(checkoutLine(["Target · a", "Target · b", "Target · c"], "Target")).toBe("a, b, c");
    expect(checkoutLine(["Target · a", "Target · b", "Target · c", "Target · d"], "Target")).toBe(
      "a, b + 2 more",
    );
  });

  it.each([
    ["Arrives Thu, Dec 24", { label: "Arrives", date: "Thu, Dec 24" }],
    ["Arrives Mon, Dec 14 – Thu, Dec 17", { label: "Arrives", date: "Mon, Dec 14 – Thu, Dec 17" }],
    ["Releases Fri, Dec 11", { label: "Releases", date: "Fri, Dec 11" }],
    [" Arrives Tue, Dec 8 ", { label: "Arrives", date: "Tue, Dec 8" }],
    ["Dec 24", { label: "Due", date: "Dec 24" }],
  ])("splits %j into a label and a date", (estimate, parts) => {
    expect(dueLine(estimate)).toEqual(parts);
  });
});
