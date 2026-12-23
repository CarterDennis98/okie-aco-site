/** What the Export page's Changes tab says about a rebuilt Valor backup. */
import { describe, expect, it } from "vitest";
import { valorChanges } from "@/lib/valor/changes";
import type { TaskGroupReport, ValorReport } from "@/lib/valor/types";

const group = (name: string, over: Partial<TaskGroupReport> = {}): TaskGroupReport => ({
  name,
  added: [],
  removed: [],
  kept: 3,
  renamed: 0,
  untouched: 0,
  after: 3,
  copiedFrom: null,
  ...over,
});

const report = (over: Partial<ValorReport["pkc"]> = {}): ValorReport => ({
  version: "3.0.241",
  pkc: {
    profiles: {
      added: [{ name: "dana - 1", owner: "dana" }],
      updated: [{ name: "alice - 1", fields: ["card", "zip"] }],
      moved: [{ name: "bob - 6" }],
      removed: [{ name: "carol - 1", why: "switched off" }],
      unchanged: 4,
    },
    main: 5,
    backup: 1,
    mode: "default",
    taskGroups: [
      group("PKC ACO - ISP", { added: ["dana - 1"], renamed: 2 }),
      group("PKC ACO - Resi"),
    ],
    skuGroups: [],
    removedGroups: [],
    idle: [],
    ...over,
  },
  misc: null,
  warnings: ["From the build."],
});

describe("a Valor backup's changes", () => {
  it("lists each profile that changed, and only the task groups that did", () => {
    expect(valorChanges(report(), {}, ["Said first."])).toEqual({
      checks: ["Said first.", "From the build."],
      profiles: [
        {
          title: "Pokémon Center profiles",
          rows: [
            { name: "dana - 1", change: "New", details: undefined },
            { name: "alice - 1", change: "Updated", details: "Card, zip" },
            { name: "bob - 6", change: "Moved", details: "Between the main and backup bots" },
            { name: "carol - 1", change: "Removed", details: "Switched off" },
          ],
        },
      ],
      sections: [
        {
          title: "Pokémon Center tasks",
          rows: [
            {
              label: "PKC ACO - ISP",
              value: "1 new, 2 renamed",
              names: [{ label: "New", items: ["dana - 1"] }],
            },
          ],
        },
      ],
    });
  });

  it("names a sign-up group's products, and says who signed up for nothing", () => {
    const { sections } = valorChanges(
      report({
        mode: "skus",
        taskGroups: [group("PKC ACO - ISP", { removed: ["alice - 1", "bob - 6"], emptied: true })],
        skuGroups: [
          group("ACO - 10-1, 10-2", {
            skus: ["10-1", "10-2"],
            proxy: "PKC Resi",
            added: ["alice - 1"],
            created: true,
          }),
        ],
        removedGroups: [{ name: "ACO - 10-9", tasks: 1 }],
        idle: [{ name: "bob - 6" }],
      }),
      { "10-1": "Booster Box", "10-2": "Tin" },
      [],
    );
    expect(sections[0].rows).toEqual([
      {
        label: "Booster Box, Tin",
        value: "1 new",
        names: [
          { label: "Task group", items: ["ACO - 10-1, 10-2"] },
          { label: "Proxies", items: ["PKC Resi"] },
          { label: "New", items: ["alice - 1"] },
        ],
      },
      { label: "PKC ACO - ISP", value: "2 tasks removed", names: [] },
      { label: "Removed ACO - 10-9", value: "1 task", names: [] },
      {
        label: "Signed up for nothing, so no task",
        value: "1 profile",
        names: [{ items: ["bob - 6"] }],
      },
    ]);
  });

  it("says what the Miscellaneous tasks gained and lost, product by product", () => {
    const misc: ValorReport["misc"] = {
      profiles: {
        added: [],
        updated: [],
        removed: [{ name: "fay - 1", why: "no Target password on file" }],
        unchanged: 3,
      },
      skipped: ["erin - 1", "fay - 1"].map((name) => ({ name, why: "no Target password on file" })),
      accounts: { added: ["dana1@example.com"], updated: [], removed: 2, unchanged: 3 },
      imap: { added: [], updated: [], removed: 0, unchanged: 3, missing: [] },
      tasks: {
        changed: [
          {
            profile: "alice - 1",
            before: [{ skus: ["1", "2", "placeholder"], qty: 2 }],
            after: [{ skus: ["2", "3"], qty: 1 }],
          },
          { profile: "bob - 1", before: [{ skus: ["1"], qty: 2 }], after: [] },
          { profile: "dana - 1", before: [], after: [{ skus: ["2", "3"], qty: 2 }] },
        ],
        unchanged: 0,
        untouched: 0,
        after: 2,
      },
    };
    const { profiles, sections } = valorChanges(
      { ...report(), misc },
      { "1": "Plush", "2": "Mug", "3": "Pin" },
      [],
    );
    expect(profiles[1]).toEqual({
      title: "Target profiles",
      rows: [
        { name: "erin - 1", change: "Skipped", details: "No Target password on file" },
        { name: "fay - 1", change: "Removed", details: "No Target password on file" },
      ],
    });
    const row = (label: string, items: string[]) => ({
      label,
      value: "1 profile",
      names: [{ items }],
    });
    expect(sections.slice(1)).toEqual([
      {
        title: "Miscellaneous tasks",
        rows: [
          row("Added Pin", ["alice - 1"]),
          row("Removed Plush", ["alice - 1"]),
          row("Removed “placeholder”", ["alice - 1"]),
          row("Mug: 2 to 1", ["alice - 1"]),
          row("New tasks", ["dana - 1 (2 products)"]),
          row("Removed tasks", ["bob - 1"]),
        ],
      },
      {
        title: "Everything else",
        rows: [
          {
            label: "Logins",
            value: "1 new, 2 removed",
            names: [{ label: "New", items: ["dana1@example.com"] }],
          },
        ],
      },
    ]);
  });
});
