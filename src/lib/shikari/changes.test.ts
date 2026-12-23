/** What the Export page's Changes tab says about a rebuilt Shikari backup. */
import { describe, expect, it } from "vitest";
import { buildInstance } from "@/lib/shikari/build";
import { shikariChanges, type ShikariBuild } from "@/lib/shikari/changes";
import { openBackup } from "@/lib/shikari/sqlite";
import type { DesiredProfile, DesiredRaffle } from "@/lib/shikari/types";
import {
  ALL_SECTIONS,
  SKU_A,
  SKU_B,
  SKU_R,
  SKU_S,
  TASKS,
  desiredInstance,
  fixtureBackup,
  seeded,
  sqljs,
  vaultProfiles,
} from "../../../tests/shikari/fixture";

/** A first export of the fixture with one of each kind of change in it. */
async function build(
  over: Partial<ShikariBuild> = {},
  raffles: DesiredRaffle[] = [],
): Promise<ShikariBuild> {
  const carol: DesiredProfile = {
    ...vaultProfiles()[2],
    key: "vault-carol-1",
    ownerName: "carol",
    name: "carol - 1",
    email: "carol1@example.com",
    skus: [SKU_B],
  };
  const list = vaultProfiles();
  list[0].card = { ...list[0].card, cvv: "321" };
  list[2].skus = [];
  // alice - 1 is in every raffle, alice - 2 in the first.
  list[0].raffles = raffles.map((r) => r.sku);
  list[1].raffles = raffles.slice(0, 1).map((r) => r.sku);
  const { bytes } = await fixtureBackup();
  const open = openBackup(await sqljs(), bytes);
  const report = buildInstance(
    open.db,
    { ...desiredInstance([...list, carol]), raffles },
    {
      sections: ALL_SECTIONS,
      removeProfileGroups: [],
      proxyLists: [],
      tasks: TASKS,
      now: new Date("2026-10-05T12:00:00.000Z"),
      random: seeded(),
    },
  );
  return {
    position: 1,
    fileName: "okie-shikari-1.bak",
    report,
    products: { [SKU_A]: "Tin", [SKU_B]: "Booster Box" },
    misc: { runs: false, picked: 0 },
    raffleGaps: [],
    newerVersion: false,
    ...over,
  };
}

describe("a Shikari backup's changes", () => {
  it("lists each profile that changed, and why", async () => {
    const { profiles, text } = shikariChanges(await build(), false);
    expect(profiles).toEqual([
      {
        title: "Profiles",
        rows: [
          { name: "carol - 1", change: "New", details: undefined },
          { name: "alice - 1", change: "Updated", details: "CVV" },
          { name: "bob - 1", change: "Deactivated", details: "Picked no products" },
          { name: "stranger - 1", change: "Deactivated", details: "Not on the site" },
          { name: "Target 11", change: "Removed", details: "Switched off (Target Paused)" },
        ],
      },
    ]);
    expect(text).toContain("Shikari 1, okie-shikari-1.bak");
  });

  it("lists each raffle group with the tasks to start, opening to its raffles", async () => {
    const raffles = [
      { sku: SKU_R, name: "Product R" },
      { sku: SKU_S, name: "Product S" },
    ];
    const { sections } = shikariChanges(await build({}, raffles), false);
    expect(sections.find((s) => s.title === "Raffles")?.rows).toEqual([
      {
        label: "Target Raffles 1",
        value: "2 tasks: 2 to enter",
        names: [
          { label: "Raffles", items: ["Product R (2 to enter)", "Product S (1 to enter)"] },
          { label: "New", items: ["alice - 1 (2 raffles)", "alice - 2 (Product R)"] },
        ],
      },
    ]);
  });

  it("says a change many profiles share once, and leaves out sections with nothing in them", async () => {
    const { sections } = shikariChanges(await build(), false);
    expect(sections.map((s) => s.title)).toEqual(["Tasks", "Everything else"]);
    const [tasks, rest] = sections;
    expect(tasks.rows).toContainEqual({
      label: "New tasks",
      value: "1 profile",
      names: [{ items: ["carol - 1 (1 product)"] }],
    });
    expect(tasks.rows).toContainEqual({
      label: "Picked no products, so no task",
      value: "1 profile",
      names: [{ items: ["bob - 1"] }],
    });
    expect(rest.rows).toContainEqual({
      label: "Logins",
      value: "1 new, 3 removed",
      names: [{ label: "New", items: ["carol1@example.com"] }],
    });
    expect(rest.rows).toContainEqual({
      label: "Removed groups",
      value: "Target Paused, Target Wipe",
      names: [],
    });
  });

  it("holds no secret", async () => {
    expect(JSON.stringify(shikariChanges(await build(), false))).not.toMatch(
      /4111|alice-pass|app pass a|isp-pass/,
    );
  });

  it("warns before a drop goes wrong, and otherwise says nothing", async () => {
    const said = async (over: Partial<ShikariBuild>, lineElsewhere = false) =>
      shikariChanges(await build(over), lineElsewhere).checks;
    const usual = await said({});

    const picked = { misc: { runs: false, picked: 4 } };
    expect(await said(picked)).toEqual(usual);
    expect(await said(picked, true)).toEqual([
      "4 profiles picked Miscellaneous products, which this instance doesn’t run.",
      ...usual,
    ]);
    expect(
      await said({ raffleGaps: [{ member: "dana", profiles: 2, raffles: 1 }], newerVersion: true }),
    ).toEqual([
      "This backup is from a newer Shikari than this export knows. Check the changes closely.",
      "Entered in a raffle but not ticked in Members: dana (2 profiles).",
      ...usual,
    ]);
    expect(await said({ products: {} })).toContain(
      "No Target products are listed, so the checkout tasks have nothing to run.",
    );
  });
});
