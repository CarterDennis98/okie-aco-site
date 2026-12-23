/**
 * What the Export page asks of a Valor backup before anything is built: the groups the export
 * needs, and the Target side only when this build runs it -- the second instance with
 * "Miscellaneous tasks" on.
 */
import { describe, expect, it } from "vitest";
import type { ValorBackup } from "@/lib/valor/format";
import { backupProblems, hasTargetSide, targetTasks } from "@/lib/valor/summary";
import { IDS, valorBackup } from "../../../tests/valor/fixture";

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

describe("backupProblems", () => {
  it("asks for the Target groups only when this build runs Target", () => {
    expect(backupProblems(valorBackup(), true)).toEqual([]);
    expect(backupProblems(withoutTarget(), true)).toEqual([
      'no profile group named "Target"',
      'no task group named "Target"',
      'no login group named "Target"',
    ]);
    expect(backupProblems(withoutTarget(), false)).toEqual([]);
  });

  it("still needs the Pokémon Center groups either way", () => {
    const b = withoutTarget();
    delete b.tasks.groups[IDS.resi];
    expect(backupProblems(b, false)).toEqual(['no task group named "PKC ACO - Resi"']);
  });

  it("refuses a group for the wrong site, and two by one name", () => {
    const b = valorBackup();
    b.tasks.groups[IDS.targetTasks].siteModule = "Walmart";
    b.profiles.groups["p-again"] = { ...b.profiles.groups[IDS.main], id: "p-again" };
    expect(backupProblems(b, true)).toEqual([
      '2 profile groups named "ACO Main"',
      '"Target" isn\'t a Target task group',
    ]);
  });
});

describe("targetTasks", () => {
  it("counts what the Target group holds, in every category", () => {
    expect(targetTasks(valorBackup())).toBe(2);
    expect(targetTasks(withoutTarget())).toBe(0);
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
