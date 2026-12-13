/**
 * What adding a backup shows before anything is built: the groups the export needs, and the
 * Target side only when this build runs it -- the second instance with "Target tasks" on --
 * and, built from SKU sign-ups, what happens to each Pokémon Center task group.
 */
import { describe, expect, it } from "vitest";
import type { ValorBackup } from "@/lib/valor/format";
import { hasTargetSide, summarizeValorBackup } from "@/lib/valor/summary";
import { IDS, SKU_A, SKU_B, SKU_C, addSkuGroup, valorBackup } from "../../../tests/valor/fixture";

/** The fixture with every Target group gone: an instance that leaves Target to Shikari. */
function withoutTarget(): ValorBackup {
  const b = valorBackup();
  delete b.profiles.groups[IDS.target];
  delete b.profiles.lists[IDS.target];
  delete b.tasks.groups[IDS.targetTasks];
  delete b.tasks.lists[IDS.targetTasks];
  delete b.accounts.groups[IDS.targetLogins];
  delete b.accounts.lists[IDS.targetLogins];
  return b;
}

const roles = (lines: { name: string; role: string }[]) =>
  Object.fromEntries(lines.map((l) => [l.name, l.role]));

describe("summarizeValorBackup", () => {
  it("asks for the Target groups only when this build runs Target", () => {
    expect(summarizeValorBackup(withoutTarget(), true).problems).toEqual([
      'no profile group named "Target"',
      'no task group named "Target"',
      'no login group named "Target"',
    ]);
    expect(summarizeValorBackup(withoutTarget(), false).problems).toEqual([]);
  });

  it("says Target is rebuilt with it on, and left as it is with it off", () => {
    const on = summarizeValorBackup(valorBackup(), true);
    const off = summarizeValorBackup(valorBackup(), false);
    expect(roles(on.profileGroups)).toMatchObject({ "ACO Main": "rebuilt", Target: "rebuilt" });
    expect(roles(off.profileGroups)).toMatchObject({
      "ACO Main": "rebuilt",
      Target: "untouched",
    });
    expect(roles(on.taskGroups)).toMatchObject({ "PKC ACO - ISP": "rebuilt", Target: "rebuilt" });
    expect(roles(off.taskGroups)).toMatchObject({
      "PKC ACO - ISP": "rebuilt",
      Target: "untouched",
    });
    expect(roles(on.loginGroups)).toEqual({ Target: "rebuilt", Walmart: "untouched" });
    expect(roles(off.loginGroups)).toEqual({ Target: "untouched", Walmart: "untouched" });
    expect(off.taskGroups.find((g) => g.name === "Target")?.count).toBe(2);
  });

  it("still needs the Pokémon Center groups either way", () => {
    const b = withoutTarget();
    delete b.tasks.groups[IDS.resi];
    expect(summarizeValorBackup(b, false).problems).toEqual([
      'no task group named "PKC ACO - Resi"',
    ]);
  });

  describe("built from SKU sign-ups", () => {
    /** "ACO - A" and "ACO - B" from an earlier export, and a second "ACO - A" spaced its own way. */
    function withSkuGroups(): ValorBackup {
      const b = valorBackup();
      addSkuGroup(b, "t-sku-a", `ACO - ${SKU_A}`, [SKU_A], [[IDS.main, "p-alice-1", "alice - 1"]]);
      addSkuGroup(b, "t-sku-b", `ACO - ${SKU_B}`, [SKU_B], [[IDS.main, "p-bob-1", "bob - 1"]]);
      addSkuGroup(b, "t-sku-a2", `aco -   ${SKU_A}`, [SKU_A], []);
      return b;
    }
    const plan = (proxy: string | null = "PKC Resi") => ({
      mode: "skus" as const,
      groups: [
        { skus: [SKU_A], profiles: 2, proxy },
        { skus: [SKU_A, SKU_C], profiles: 1, proxy },
      ],
    });

    it("empties the fixed groups, keeps a group still signed up for and takes out the rest", () => {
      const summary = summarizeValorBackup(withSkuGroups(), false, plan());
      expect(summary.problems).toEqual([]);
      expect(summary.taskGroups.map((g) => [g.name, g.role, g.count])).toEqual([
        ["PKC Personal - ISP", "untouched", 1],
        ["PKC ACO - ISP", "emptied", 3],
        ["PKC ACO - Resi", "emptied", 3],
        ["PKC ACO (backup) - Resi", "emptied", 2],
        ["Target", "untouched", 2],
        ["Walmart", "untouched", 1],
        [`ACO - ${SKU_A}`, "rebuilt", 1],
        [`ACO - ${SKU_B}`, "removed", 1],
        // The second listing the same SKUs: the build keeps the first only.
        [`aco -   ${SKU_A}`, "removed", 0],
        [`ACO - ${SKU_A}, ${SKU_C}`, "new", 1],
      ]);
    });

    it("built the default way, takes out every SKU group and rebuilds the fixed ones", () => {
      const summary = summarizeValorBackup(withSkuGroups(), false);
      expect(roles(summary.taskGroups)).toMatchObject({
        "PKC ACO - Resi": "rebuilt",
        [`ACO - ${SKU_A}`]: "removed",
        [`ACO - ${SKU_B}`]: "removed",
      });
    });

    it("refuses a backup without the proxy list picked for a group, and lets an unpicked one through", () => {
      expect(summarizeValorBackup(withSkuGroups(), false, plan("Nexa")).problems).toEqual([
        `no proxy group named "Nexa", picked for "ACO - ${SKU_A}"`,
        `no proxy group named "Nexa", picked for "ACO - ${SKU_A}, ${SKU_C}"`,
      ]);
      // Not picked yet: the page asks for it before building, not the summary.
      expect(summarizeValorBackup(withSkuGroups(), false, plan(null)).problems).toEqual([]);
    });
  });
});

describe("hasTargetSide", () => {
  it("is there when any Target group is, and not when none is", () => {
    expect(hasTargetSide(valorBackup())).toBe(true);
    expect(hasTargetSide(withoutTarget())).toBe(false);
    const loginsOnly = withoutTarget();
    loginsOnly.accounts.groups["a-t"] = {
      id: "a-t",
      name: "target",
      totalAmount: 0,
      site: "Target",
    };
    expect(hasTargetSide(loginsOnly)).toBe(true);
  });
});
