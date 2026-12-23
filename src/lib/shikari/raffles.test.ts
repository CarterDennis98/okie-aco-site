/**
 * The Shikari export's raffle groups, against a synthetic backup on Shikari's real schema.
 *
 * The properties with something behind them:
 *   - the raffles anyone here is entered in go in task groups of up to TEN, "Target Raffles 1"
 *     and on, with ONE Draw task per profile entered, holding just the raffles it's entered in,
 *     in member order, shaped like the Draw tasks Shikari makes -- and a backup exported twice
 *     is unchanged the second time;
 *   - a raffle added to a profile whose task has run is entered on a task of its own, never by
 *     sending the others in again, and the two are one once it has run;
 *   - the groups of one raffle each from before ("Target Raffle <TCIN>"), and one made by hand
 *     ("Target - Raffle"), come together in them, and an entry kept keeps its browser, session
 *     and state; from then on a raffle stays in the group it's in;
 *   - an entry nobody needs comes out, and so does a raffle group nobody needs, once empty --
 *     never another runner's entries, never Walmart's raffle tasks, never with the section off.
 */
import { describe, expect, it } from "vitest";
import { buildInstance } from "@/lib/shikari/build";
import { diffTables, tableHashes, type TableDiff } from "@/lib/shikari/diff";
import { openBackup, type ShikariDb } from "@/lib/shikari/sqlite";
import type {
  BuildOptions,
  DesiredProfile,
  DesiredRaffle,
  KnownProfile,
} from "@/lib/shikari/types";
import {
  ALL_SECTIONS,
  SKU_A,
  SKU_R,
  SKU_S,
  TASKS,
  cleanBackup,
  desiredInstance,
  legacy,
  mainInstanceBackup,
  seeded,
  sqljs,
  vaultProfiles,
  withRaffleGroup,
} from "../../../tests/shikari/fixture";

const RAFFLE_R: DesiredRaffle = { sku: SKU_R, name: "Product R" };
const RAFFLE_S: DesiredRaffle = { sku: SKU_S, name: "Product S" };
const GROUP = "Target Raffles 1";
/** As the exports before 2026-12-23 named a raffle's own group. */
const oldGroup = (sku: string) => `Target Raffle ${sku}`;

function options(over: Partial<BuildOptions> = {}): BuildOptions {
  return {
    sections: ALL_SECTIONS,
    removeProfileGroups: [],
    proxyLists: [],
    tasks: TASKS,
    now: new Date("2026-11-19T12:00:00.000Z"),
    random: seeded(),
    ...over,
  };
}

/** The vault's three profiles, entered as `entries` says: profile name -> raffle TCINs. */
function entered(entries: Record<string, string[]>): DesiredProfile[] {
  return vaultProfiles().map((p) => ({ ...p, raffles: entries[p.name] ?? [] }));
}

async function build(
  profiles: DesiredProfile[],
  {
    raffles = [RAFFLE_R],
    opts = {},
    fixture = cleanBackup,
    bytes,
    absent = {},
  }: {
    raffles?: DesiredRaffle[];
    opts?: Partial<BuildOptions>;
    fixture?: () => Promise<{ bytes: Uint8Array }>;
    /** A file to build on instead of a fresh fixture. */
    bytes?: Uint8Array;
    absent?: Record<string, KnownProfile["why"]>;
  } = {},
) {
  const SQL = await sqljs();
  const open = openBackup(SQL, bytes ?? (await fixture()).bytes);
  const baseline = tableHashes(open.db);
  const report = buildInstance(
    open.db,
    { ...desiredInstance(profiles, absent), raffles },
    options(opts),
  );
  const diff = diffTables(baseline, tableHashes(open.db));
  return { db: open.db, report, diff };
}

const touched = (diff: TableDiff[]) =>
  Object.fromEntries(
    diff
      .filter((d) => d.added + d.removed + d.changed > 0)
      .map((d) => [d.table, { added: d.added, removed: d.removed, changed: d.changed }]),
  );

type Entry = {
  id: number;
  profile: string;
  type: string;
  flow_key: string;
  target_kind: string | null;
  options: string;
  generic_data: string;
  state: string;
  imap_account_id: number | null;
  proxy_group_id: number | null;
  pinned: number;
  fingerprint_name: string;
  method: string;
  sku: string;
  qty: number | null;
  min_price: number | null;
  max_price: number | null;
};

/** A group's tasks as Shikari lists them -- by place, or by id before tasks had one. */
function entries(db: ShikariDb, group: string): Entry[] {
  const ordered = db
    .all<{ name: string }>('PRAGMA table_info("task")')
    .some((c) => c.name === "order_index");
  return db.all<Entry>(
    `SELECT t.id, p.name AS profile, t.type, t.flow_key, t.target_kind, t.options, t.generic_data,
            t.state, t.imap_account_id, b.proxy_group_id, (b.proxy_id IS NOT NULL) AS pinned,
            b.fingerprint_name, tp.target_method AS method, tp.target_data AS sku, tp.qty,
            tp.min_price, tp.max_price
       FROM task t JOIN task_group g ON g.id = t.task_group_id
       JOIN profile p ON p.id = t.profile_id JOIN browser b ON b.id = t.browser_id
       LEFT JOIN target_product tp ON tp.task_id = t.id
      WHERE g.name = ? ORDER BY ${ordered ? "t.order_index, " : ""}t.id`,
    [group],
  );
}

/** What each task in a raffle group does: profile, raffle, mode -- the same on both its places. */
const modes = (db: ShikariDb, group = GROUP) =>
  entries(db, group).map((e) => [
    e.profile,
    e.sku,
    e.method === e.target_kind ? e.method : `${e.target_kind}, but ${e.method}`,
  ]);

/** As Shikari leaves the tasks it has run: something in the state of each, its mode unchanged. */
const run = (db: ShikariDb) =>
  db.run(
    `UPDATE task SET state = '{"px": {"identity": "PX-' || id || '"}, "ffid": "FF"}', updated_at = '2026-12-23'
      WHERE type = 'Draw' AND state = '{}'`,
  );

const groupNames = (db: ShikariDb) =>
  db.all<{ name: string }>("SELECT name FROM task_group ORDER BY id").map((g) => g.name);

describe("raffle groups", () => {
  it("puts the raffles in one group, with a task per profile in member order", async () => {
    const { db, report, diff } = await build(
      entered({
        "alice - 1": [SKU_R, SKU_S],
        "alice - 2": [SKU_R],
        "bob - 1": [SKU_R],
      }),
      { raffles: [RAFFLE_R, RAFFLE_S] },
    );

    // alice - 1 is in both raffles, on one task with a product for each.
    const r = entries(db, GROUP);
    expect(r.map((e) => [e.profile, e.sku])).toEqual([
      ["alice - 1", SKU_R],
      ["alice - 1", SKU_S],
      ["alice - 2", SKU_R],
      ["bob - 1", SKU_R],
    ]);
    expect(new Set(r.map((e) => e.id)).size).toBe(3);
    // Shaped like the Draw tasks Shikari makes: the TCINs entered, nothing bought, no limits.
    for (const e of r) {
      expect(e).toMatchObject({
        type: "Draw",
        flow_key: "draw",
        target_kind: "drawing_entry",
        options: '{"login_method": "password"}',
        generic_data: "{}",
        state: "{}",
        method: "drawing_entry",
        qty: null,
        min_price: null,
        max_price: null,
        // The checkout proxy group, pinned, as the entries made in Shikari are.
        proxy_group_id: TASKS.checkoutProxyGroupId,
        pinned: 1,
      });
      // A checkout task's fingerprint: there were no entries to go by.
      expect(["macOS-Chrome-c1.json", "macOS-Chrome-c2.json"]).toContain(e.fingerprint_name);
    }
    // Each reads its own profile's mailbox, as its checkout task does; bob has none.
    expect(r.map((e) => e.imap_account_id)).toEqual([1, 1, 1, null]);
    expect(db.get("SELECT color FROM task_group WHERE name = ?", [GROUP])).toEqual({
      color: "#F09300",
    });

    expect(report.raffles).toEqual({
      groups: [
        {
          name: GROUP,
          created: true,
          renamedFrom: null,
          raffles: [
            { sku: SKU_R, name: "Product R", entering: 3, checking: 0 },
            { sku: SKU_S, name: "Product S", entering: 1, checking: 0 },
          ],
          added: ["alice - 1 (2 raffles)", "alice - 2 (Product R)", "bob - 1 (Product R)"],
          removed: [],
          changed: [],
          merged: 0,
          unchanged: 0,
          entering: 3,
          checking: 0,
          switched: 0,
          won: [],
          untouched: [],
        },
      ],
      removed: [],
      missingProfile: [],
      missingLogin: [],
      template: "built-in",
      loginTemplate: null,
    });
    // Nothing else moved: the checkout tasks and watchdogs are as they were.
    expect(report.checkout.unchanged).toBe(3);
    expect(touched(diff)).toEqual({
      task_group: { added: 1, removed: 0, changed: 0 },
      task: { added: 3, removed: 0, changed: 0 },
      browser: { added: 3, removed: 0, changed: 0 },
      cookie_jar: { added: 3, removed: 0, changed: 0 },
      target_product: { added: 4, removed: 0, changed: 0 },
    });
  });

  it("changes nothing the second time, entries nobody has run yet included", async () => {
    const profiles = entered({ "alice - 1": [SKU_R], "bob - 1": [SKU_R] });
    const first = await build(profiles);
    // Exported again before Shikari started the tasks: they still have a drawing to enter.
    const again = await build(profiles, { bytes: first.db.bytes() });
    expect(touched(again.diff)).toEqual({});
    expect(again.report.raffles.groups).toMatchObject([
      {
        name: GROUP,
        created: false,
        added: [],
        removed: [],
        changed: [],
        unchanged: 2,
        entering: 2,
        checking: 0,
        switched: 0,
      },
    ]);
  });

  it("gives a raffle nobody here entered no group, and a profile in no raffle no entry", async () => {
    const { db, report, diff } = await build(entered({}), { raffles: [RAFFLE_R, RAFFLE_S] });
    expect(groupNames(db).filter((name) => name.startsWith("Target Raffle"))).toEqual([]);
    expect(report.raffles.groups).toEqual([]);
    expect(touched(diff)).toEqual({});
  });

  it("takes over a raffle group made by hand, keeping each entry's browser and state", async () => {
    const before = await withRaffleGroup(cleanBackup)();
    const kept = entries(before.db, "Target - Raffle").find((e) => e.profile === "alice - 1")!;

    const { db, report } = await build(entered({ "alice - 1": [SKU_R], "alice - 2": [SKU_R] }), {
      bytes: before.bytes,
    });

    expect(groupNames(db)).toContain(GROUP);
    expect(groupNames(db)).not.toContain("Target - Raffle");
    const r = entries(db, GROUP);
    expect(r.map((e) => e.profile)).toEqual(["alice - 1", "alice - 2"]);
    // alice - 1's is the one she had -- same task, browser, fingerprint and Shikari's state --
    // now reading her mailbox. Shikari has run it, so it has gone from entering the drawing to
    // checking its status, on the task and on its product row.
    expect(r[0]).toMatchObject({
      id: kept.id,
      fingerprint_name: kept.fingerprint_name,
      state: kept.state,
      imap_account_id: 1,
      target_kind: "drawing_status",
      method: "drawing_status",
    });
    // alice - 2's is new, a copy of the backup's own entries -- and enters.
    expect(r[1]).toMatchObject({
      options: '{"login_method": "password"}',
      fingerprint_name: "macOS-Chrome-d1.json",
      state: "{}",
      target_kind: "drawing_entry",
      method: "drawing_entry",
    });
    expect(report.raffles).toMatchObject({
      groups: [
        {
          name: GROUP,
          created: false,
          renamedFrom: "Target - Raffle",
          added: ["alice - 2"],
          // bob isn't entered any more.
          removed: ["bob - 1"],
          changed: [{ profile: "alice - 1", what: ["app password"] }],
          unchanged: 0,
          entering: 1,
          checking: 1,
          switched: 1,
        },
      ],
      template: "copied",
    });
  });

  it("goes on using the group it made, and moves entries made by hand into it", async () => {
    // A group of the export's own, empty, listed after the hand-made one.
    const { db } = await withRaffleGroup(cleanBackup)();
    db.run(
      `INSERT INTO task_group (created_at, name, color, order_index) VALUES ('2026-11-19', ?, '#F09300', 99)`,
      [GROUP],
    );
    const crowd = await build(entered({ "bob - 1": [SKU_S], "alice - 1": [SKU_R] }), {
      raffles: [RAFFLE_R, RAFFLE_S],
      bytes: db.bytes(),
    });
    // Empty, it holds no raffle, so the hand-made one is the first here -- under the next number.
    expect(groupNames(crowd.db)).toContain("Target Raffles 2");

    // Holding one, it comes first wherever Shikari lists it, and takes the hand-made one's in.
    const task = Number(
      db.get<{ id: number }>("SELECT id FROM task WHERE type = 'Draw' AND profile_id = 3")?.id,
    );
    db.run("UPDATE target_product SET target_data = ? WHERE task_id = ?", [SKU_S, task]);
    db.run(
      "UPDATE task SET task_group_id = (SELECT id FROM task_group WHERE name = ?) WHERE id = ?",
      [GROUP, task],
    );
    const { db: out, report } = await build(entered({ "bob - 1": [SKU_S], "alice - 1": [SKU_R] }), {
      raffles: [RAFFLE_R, RAFFLE_S],
      bytes: db.bytes(),
    });
    expect(entries(out, GROUP).map((e) => [e.profile, e.sku])).toEqual([
      ["alice - 1", SKU_R],
      ["bob - 1", SKU_S],
    ]);
    expect(report.raffles.groups).toMatchObject([
      { name: GROUP, created: false, renamedFrom: null, merged: 0 },
    ]);
    expect(report.raffles.removed).toEqual([
      { name: "Target - Raffle", why: `its raffle's entries are in "${GROUP}"`, tasks: 1 },
    ]);
    expect(groupNames(out)).not.toContain("Target - Raffle");
  });

  it("takes a raffle's group out when nobody on this instance is entered", async () => {
    const { db, report } = await build(entered({}), { fixture: withRaffleGroup(cleanBackup) });
    expect(groupNames(db)).not.toContain("Target - Raffle");
    expect(report.raffles.removed).toEqual([
      { name: "Target - Raffle", why: "nobody on this instance is entered", tasks: 2 },
    ]);
  });

  it("takes a raffle group out once its raffle is off the site, and says so once", async () => {
    const { db, report, diff } = await build(entered({}), {
      raffles: [],
      fixture: withRaffleGroup(cleanBackup),
    });
    expect(groupNames(db)).not.toContain("Target - Raffle");
    expect(report.raffles.removed).toEqual([
      { name: "Target - Raffle", why: "its raffle isn't on the site", tasks: 2 },
    ]);
    // The raffle section said it; the generic clean-up doesn't say it again.
    expect(report.groupsRemoved.task).toEqual([]);
    expect(touched(diff)).toEqual({
      task_group: { added: 0, removed: 1, changed: 0 },
      task: { added: 0, removed: 2, changed: 0 },
      browser: { added: 0, removed: 2, changed: 0 },
      cookie_jar: { added: 0, removed: 2, changed: 0 },
      target_product: { added: 0, removed: 2, changed: 0 },
    });
  });

  it("keeps one entry per profile per raffle, and takes a second copy out", async () => {
    const { db } = await withRaffleGroup(cleanBackup)();
    // A second entry for alice - 1 in Product R, in another group of the same kind.
    const group = db.insert(
      "INSERT INTO task_group (created_at, name, color, order_index) VALUES ('2026-11-19', 'Target Raffle copy', '#F09300', 98)",
    );
    const browser = db.insert(
      "INSERT INTO browser (created_at, proxy_group_id, proxy_id, fingerprint_name) VALUES ('2026-11-19', 1, NULL, 'macOS-Chrome-d1.json')",
    );
    const task = db.insert(
      `INSERT INTO task (created_at, task_group_id, running, preloaded, type, website_id, profile_id, generic_data,
                         browser_id, flow_key, options, state, target_kind, order_index)
       VALUES ('2026-11-19', ?, 0, 0, 'Draw', 5, 1, '{}', ?, 'draw', '{}', '{}', 'drawing_entry', 0)`,
      [group, browser],
    );
    db.run(
      "INSERT INTO target_product (created_at, task_id, target_method, target_data, miscellaneous_data) VALUES ('2026-11-19', ?, 'drawing_entry', ?, '{}')",
      [task, SKU_R],
    );

    const { db: out, report } = await build(entered({ "alice - 1": [SKU_R], "bob - 1": [SKU_R] }), {
      bytes: db.bytes(),
    });
    expect(entries(out, GROUP).map((e) => e.profile)).toEqual(["alice - 1", "bob - 1"]);
    expect(out.get("SELECT 1 FROM task WHERE id = ?", [task])).toBeNull();
    expect(report.raffles.groups[0].removed).toEqual(["alice - 1 (a second copy)"]);
    expect(report.raffles.removed).toEqual([
      { name: "Target Raffle copy", why: `its raffle's entries are in "${GROUP}"`, tasks: 1 },
    ]);
  });

  it("takes a profile's entry out with the profile, under its raffle, without a warning", async () => {
    // bob runs on another instance now, so he comes out of this backup with his entry.
    const { db, report } = await build(
      entered({ "alice - 1": [SKU_R] }).filter((p) => p.name !== "bob - 1"),
      { fixture: withRaffleGroup(cleanBackup), absent: { "bob - 1": "member" } },
    );
    expect(entries(db, GROUP).map((e) => e.profile)).toEqual(["alice - 1"]);
    expect(report.raffles.groups[0].removed).toEqual(["bob - 1"]);
    expect(report.warnings.filter((w) => /Draw/.test(w))).toEqual([]);
  });

  it("says when a profile is in raffles only, and gives it no checkout task", async () => {
    const list = entered({ "bob - 1": [SKU_R] });
    list[2].skus = [];
    const { report } = await build(list);
    expect(report.profiles.deactivated).toEqual([
      { name: "bob - 1", owner: "bob", why: "entered in raffles only" },
    ]);
    expect(report.raffles.groups[0].added).toEqual(["bob - 1"]);
  });

  it("names a profile entered that isn't in the backup, and gives it no entry", async () => {
    const carol: DesiredProfile = {
      ...vaultProfiles()[2],
      key: "vault-carol-1",
      name: "carol - 1",
      email: "carol1@example.com",
      raffles: [SKU_R],
    };
    const { report } = await build([...entered({ "alice - 1": [SKU_R] }), carol], {
      opts: { sections: { ...ALL_SECTIONS, profiles: false } },
    });
    expect(report.raffles.missingProfile).toEqual(["carol - 1 (Product R)"]);
    expect(report.raffles.groups[0].added).toEqual(["alice - 1"]);
  });

  it("lays a group out by id in a backup from before tasks had a place", async () => {
    // bob - 1's entry has a lower id than the one alice - 2 is about to get.
    const { db, report } = await build(
      entered({ "alice - 1": [SKU_R], "alice - 2": [SKU_R], "bob - 1": [SKU_R] }),
      { fixture: legacy(withRaffleGroup(cleanBackup)) },
    );
    expect(entries(db, GROUP).map((e) => e.profile)).toEqual(["alice - 1", "alice - 2", "bob - 1"]);
    expect(report.raffles.groups[0].added).toEqual(["alice - 2"]);
  });

  it("leaves raffle groups exactly as they are with the section off", async () => {
    const { diff, report } = await build(entered({ "alice - 2": [SKU_R] }), {
      raffles: [RAFFLE_R, RAFFLE_S],
      fixture: withRaffleGroup(cleanBackup),
      opts: { sections: { ...ALL_SECTIONS, raffles: false } },
    });
    expect(touched(diff)).toEqual({});
    expect(report.raffles).toEqual({
      groups: [],
      removed: [],
      missingProfile: [],
      missingLogin: [],
      template: null,
      loginTemplate: null,
    });
  });

  describe("of several raffles", () => {
    /** `n` raffles, oldest first: TCINs "91000001" and on. */
    const many = (n: number): DesiredRaffle[] =>
      Array.from({ length: n }, (_, i) => ({ sku: String(91000001 + i), name: `Raffle ${i + 1}` }));
    const skus = (raffles: DesiredRaffle[]) => raffles.map((r) => r.sku);
    /** Each raffle group's raffles, as many products as any task in it has. */
    const layout = (db: ShikariDb) =>
      groupNames(db)
        .filter((name) => name.startsWith("Target Raffle"))
        .map((name) => [name, [...new Set(entries(db, name).map((e) => e.sku))].sort()]);

    it("holds ten to a task, in as many groups as that takes", async () => {
      const raffles = many(23);
      const all = skus(raffles);
      const profiles = entered({ "alice - 1": all, "bob - 1": [all[0], all[22]] });
      const { db, report } = await build(profiles, { raffles });
      expect(layout(db)).toEqual([
        ["Target Raffles 1", all.slice(0, 10)],
        ["Target Raffles 2", all.slice(10, 20)],
        ["Target Raffles 3", all.slice(20)],
      ]);
      // alice - 1 has a task in each, bob - 1 only where he's entered in something.
      const sizes = db.all<{ group: string; profile: string; n: number }>(
        `SELECT g.name AS "group", p.name AS profile, COUNT(*) AS n FROM target_product tp
           JOIN task t ON t.id = tp.task_id JOIN task_group g ON g.id = t.task_group_id
           JOIN profile p ON p.id = t.profile_id
          WHERE t.type = 'Draw' GROUP BY t.id ORDER BY g.name, t.order_index`,
      );
      expect(sizes.map((s) => [s.group, s.profile, s.n])).toEqual([
        ["Target Raffles 1", "alice - 1", 10],
        ["Target Raffles 1", "bob - 1", 1],
        ["Target Raffles 2", "alice - 1", 10],
        ["Target Raffles 3", "alice - 1", 3],
        ["Target Raffles 3", "bob - 1", 1],
      ]);
      expect(report.raffles.groups.map((g) => g.added)).toEqual([
        ["alice - 1 (10 raffles)", "bob - 1 (Raffle 1)"],
        ["alice - 1 (10 raffles)"],
        ["alice - 1 (3 raffles)", "bob - 1 (Raffle 23)"],
      ]);

      const again = await build(profiles, { raffles, bytes: db.bytes() });
      expect(touched(again.diff)).toEqual({});
    });

    it("enters a raffle added later on a task of its own, and makes the two one once it has run", async () => {
      const raffles = [RAFFLE_R, RAFFLE_S];
      const first = await build(entered({ "alice - 1": [SKU_R], "bob - 1": [SKU_R] }), { raffles });
      run(first.db);
      const [had] = entries(first.db, GROUP);

      // alice - 1 joins Product S. Her task has run, so it checks on Product R and nothing else.
      const profiles = entered({ "alice - 1": [SKU_R, SKU_S], "bob - 1": [SKU_R] });
      const { db, report } = await build(profiles, { raffles, bytes: first.db.bytes() });
      expect(modes(db)).toEqual([
        ["alice - 1", SKU_R, "drawing_status"],
        ["alice - 1", SKU_S, "drawing_entry"],
        ["bob - 1", SKU_R, "drawing_status"],
      ]);
      const [checks, enters] = entries(db, GROUP);
      expect(checks.id).toBe(had.id);
      expect(enters).toMatchObject({ state: "{}", imap_account_id: 1 });
      expect(enters.id).not.toBe(had.id);
      expect(report.raffles.groups).toMatchObject([
        {
          raffles: [
            { sku: SKU_R, entering: 0, checking: 2 },
            { sku: SKU_S, entering: 1, checking: 0 },
          ],
          added: ["alice - 1 (Product S)"],
          changed: [],
          entering: 1,
          checking: 2,
          switched: 2,
        },
      ]);

      // Exported again before it's run, nothing moves.
      const same = await build(profiles, { raffles, bytes: db.bytes() });
      expect(touched(same.diff)).toEqual({});

      // Once it has, her first task takes it on, and the second goes: one task, checking both.
      run(db);
      const after = await build(profiles, { raffles, bytes: db.bytes() });
      expect(modes(after.db)).toEqual([
        ["alice - 1", SKU_R, "drawing_status"],
        ["alice - 1", SKU_S, "drawing_status"],
        ["bob - 1", SKU_R, "drawing_status"],
      ]);
      expect(new Set(entries(after.db, GROUP).map((e) => e.id))).toEqual(
        new Set([had.id, entries(db, GROUP)[2].id]),
      );
      expect(entries(after.db, GROUP)[0].state).toBe(entries(first.db, GROUP)[0].state);
      expect(after.report.raffles.groups).toMatchObject([
        { added: [], removed: [], changed: [], merged: 1, unchanged: 1, entering: 0, checking: 2 },
      ]);
      expect(touched(after.diff)).toMatchObject({
        browser: { added: 0, removed: 1 },
        cookie_jar: { added: 0, removed: 1 },
      });
    });

    it("adds a raffle to a task Shikari hasn't started, and takes one off", async () => {
      const raffles = [RAFFLE_R, RAFFLE_S];
      const first = await build(entered({ "alice - 1": [SKU_R], "bob - 1": [SKU_R, SKU_S] }), {
        raffles,
      });
      const ids = [...new Set(entries(first.db, GROUP).map((e) => e.id))];
      const { db, report } = await build(
        entered({ "alice - 1": [SKU_R, SKU_S], "bob - 1": [SKU_S] }),
        { raffles, bytes: first.db.bytes() },
      );
      expect(modes(db)).toEqual([
        ["alice - 1", SKU_R, "drawing_entry"],
        ["alice - 1", SKU_S, "drawing_entry"],
        ["bob - 1", SKU_S, "drawing_entry"],
      ]);
      expect([...new Set(entries(db, GROUP).map((e) => e.id))]).toEqual(ids);
      expect(report.raffles.groups[0]).toMatchObject({
        added: [],
        removed: [],
        changed: [
          { profile: "alice - 1", what: ["added Product S"] },
          { profile: "bob - 1", what: ["removed Product R"] },
        ],
        merged: 0,
      });
    });

    /** A backup as the exports before left it: a group per raffle, a task per profile in each. */
    async function apart(entries: Record<string, string[]>, raffles: DesiredRaffle[]) {
      const { db } = await build(entered({}));
      let place = 0;
      for (const raffle of raffles) {
        const group = db.insert(
          `INSERT INTO task_group (created_at, name, color, order_index)
           VALUES ('2026-12-12', ?, '#F09300', (SELECT MAX(order_index) + 1 FROM task_group))`,
          [oldGroup(raffle.sku)],
        );
        for (const [name, skus] of Object.entries(entries)) {
          if (!skus.includes(raffle.sku)) continue;
          const browser = db.insert(
            "INSERT INTO browser (created_at, proxy_group_id, proxy_id, fingerprint_name) VALUES ('2026-12-12', ?, NULL, 'macOS-Chrome-d1.json')",
            [TASKS.checkoutProxyGroupId],
          );
          const task = db.insert(
            `INSERT INTO task (created_at, updated_at, task_group_id, running, preloaded, type, website_id, profile_id,
                               generic_data, browser_id, imap_account_id, flow_key, options, state, target_kind, order_index)
             SELECT '2026-12-12', '2026-12-13', ?, 0, 0, 'Draw', 5, id, '{}', ?, CASE WHEN name LIKE 'alice%' THEN 1 END,
                    'draw', '{"login_method": "password"}', ?, 'drawing_status', ? FROM profile WHERE name = ?`,
            [group, browser, `{"px": {}, "ffid": "${raffle.sku} ${name}"}`, place++, name],
          );
          db.run(
            "INSERT INTO target_product (created_at, task_id, target_method, target_data, miscellaneous_data) VALUES ('2026-12-12', ?, 'drawing_status', ?, '{}')",
            [task, raffle.sku],
          );
        }
      }
      return db.bytes();
    }

    it("brings the groups of one raffle each together, a task per profile, all still checking", async () => {
      const raffles = many(4);
      const [a, b, c, d] = skus(raffles);
      const wanted = { "alice - 1": [a, b, c], "alice - 2": [c], "bob - 1": [b, d] };
      const bytes = await apart(wanted, raffles);

      const { db, report } = await build(entered(wanted), { raffles, bytes });
      expect(modes(db)).toEqual([
        ["alice - 1", a, "drawing_status"],
        ["alice - 1", b, "drawing_status"],
        ["alice - 1", c, "drawing_status"],
        ["alice - 2", c, "drawing_status"],
        ["bob - 1", b, "drawing_status"],
        ["bob - 1", d, "drawing_status"],
      ]);
      // The oldest of each profile's tasks, with the session it had.
      const tasks = new Map(entries(db, GROUP).map((e) => [e.id, `${e.profile} ${e.state}`]));
      expect([...tasks.values()]).toEqual([
        `alice - 1 {"px": {}, "ffid": "${a} alice - 1"}`,
        `alice - 2 {"px": {}, "ffid": "${c} alice - 2"}`,
        `bob - 1 {"px": {}, "ffid": "${b} bob - 1"}`,
      ]);
      expect(report.raffles).toMatchObject({
        groups: [
          {
            name: GROUP,
            created: false,
            renamedFrom: oldGroup(a),
            added: [],
            removed: [],
            changed: [],
            merged: 3,
            entering: 0,
            checking: 3,
            switched: 0,
          },
        ],
        removed: [b, c, d].map((sku) => ({
          name: oldGroup(sku),
          why: `its raffle's entries are in "${GROUP}"`,
        })),
      });
      expect(groupNames(db).filter((name) => name.startsWith("Target Raffle"))).toEqual([GROUP]);
      const again = await build(entered(wanted), { raffles, bytes: db.bytes() });
      expect(touched(again.diff)).toEqual({});
    });

    it("keeps a raffle in its group as others go, fills the places, and closes a group up", async () => {
      const raffles = many(13);
      const all = skus(raffles);
      const first = await build(entered({ "alice - 1": all, "bob - 1": [all[11]] }), { raffles });
      run(first.db);
      expect(layout(first.db).map(([, held]) => held.length)).toEqual([10, 3]);

      // Two of the first ten are deleted from the site and one is listed: it takes a place there,
      // and the second group's three stay where they are -- there isn't room for them all.
      const next = [...raffles.slice(2), { sku: "91000099", name: "Raffle 99" }];
      const mid = await build(entered({ "alice - 1": skus(next), "bob - 1": [all[11]] }), {
        raffles: next,
        bytes: first.db.bytes(),
      });
      expect(layout(mid.db)).toEqual([
        ["Target Raffles 1", [...all.slice(2, 10), "91000099"]],
        ["Target Raffles 2", all.slice(10)],
      ]);
      expect(mid.report.raffles.groups[0].changed).toEqual([
        { profile: "alice - 1", what: ["removed 91000001, 91000002"] },
      ]);
      run(mid.db);

      // Three more go from the first, and the second fits in it.
      const left = next.slice(3);
      const last = await build(entered({ "alice - 1": skus(left), "bob - 1": [all[11]] }), {
        raffles: left,
        bytes: mid.db.bytes(),
      });
      expect(layout(last.db)).toEqual([["Target Raffles 1", skus(left).sort()]]);
      expect(new Set(modes(last.db).map(([, , mode]) => mode))).toEqual(
        new Set(["drawing_status"]),
      );
      expect(new Set(entries(last.db, GROUP).map((e) => e.id)).size).toBe(2);
      expect(last.report.raffles.removed).toEqual([
        { name: "Target Raffles 2", why: `its raffles' entries are in "${GROUP}"`, tasks: 2 },
      ]);
    });

    it("keeps a group's number when the ones before it have gone", async () => {
      const raffles = many(12);
      const all = skus(raffles);
      const first = await build(entered({ "alice - 1": all }), { raffles });
      const left = raffles.slice(10);
      const { db, report } = await build(entered({ "alice - 1": skus(left) }), {
        raffles: left,
        bytes: first.db.bytes(),
      });
      expect(layout(db)).toEqual([["Target Raffles 2", skus(left)]]);
      expect(report.raffles.removed).toEqual([
        { name: GROUP, why: "its raffles aren't on the site", tasks: 1 },
      ]);
    });

    it("checks raffles run on one task by hand, when they belong to two groups", async () => {
      // Two groups of ten, and a task alice - 1 has run holding one raffle from each: whichever
      // group keeps it, the other raffle goes on checking there and isn't entered again.
      const raffles = many(20);
      const all = skus(raffles);
      const wanted = { "alice - 1": [all[0], all[15]], "bob - 1": all };
      const first = await build(entered({ ...wanted, "alice - 1": [all[0]] }), { raffles });
      const [task] = entries(first.db, GROUP).filter((e) => e.profile === "alice - 1");
      first.db.run(
        "INSERT INTO target_product (created_at, task_id, target_method, target_data, miscellaneous_data) VALUES ('2026-12-23', ?, 'drawing_entry', ?, '{}')",
        [task.id, all[15]],
      );
      run(first.db);
      const { db } = await build(entered(wanted), { raffles, bytes: first.db.bytes() });
      const hers = (group: string) => modes(db, group).filter(([name]) => name === "alice - 1");
      expect(hers(GROUP)).toEqual([["alice - 1", all[0], "drawing_status"]]);
      expect(hers("Target Raffles 2")).toEqual([["alice - 1", all[15], "drawing_status"]]);
      const again = await build(entered(wanted), { raffles, bytes: db.bytes() });
      expect(touched(again.diff)).toEqual({});
    });

    it("leaves a task made outside the raffle groups alone when it holds a raffle the site doesn't", async () => {
      // As the operator's "TEST - Raffle Multi SKU" group was, on 2026-12-23.
      const raffles = [RAFFLE_R, RAFFLE_S];
      const first = await build(entered({ "alice - 1": [SKU_R] }), { raffles });
      first.db.run("UPDATE task_group SET name = 'TEST - Raffle Multi SKU' WHERE name = ?", [
        GROUP,
      ]);
      const test = () => entries(first.db, "TEST - Raffle Multi SKU");
      const [{ id }] = test();
      first.db.run(
        "INSERT INTO target_product (created_at, task_id, target_method, target_data, miscellaneous_data) VALUES ('2026-12-23', ?, 'drawing_entry', '95000000', '{}')",
        [id],
      );
      const theirs = await build(entered({ "alice - 1": [SKU_R] }), {
        raffles,
        bytes: first.db.bytes(),
      });
      expect(entries(theirs.db, "TEST - Raffle Multi SKU")).toEqual(test());
      expect(modes(theirs.db)).toEqual([["alice - 1", SKU_R, "drawing_entry"]]);

      // Holding only raffles the site lists, it's her entry in them, and moves in.
      first.db.run("UPDATE target_product SET target_data = ? WHERE target_data = '95000000'", [
        SKU_S,
      ]);
      const { db, report } = await build(entered({ "alice - 1": [SKU_R, SKU_S] }), {
        raffles,
        bytes: first.db.bytes(),
      });
      expect(entries(db, GROUP).map((e) => [e.id, e.sku])).toEqual([
        [id, SKU_R],
        [id, SKU_S],
      ]);
      expect(report.raffles.groups[0].changed).toEqual([
        { profile: "alice - 1", what: ['moved in from "TEST - Raffle Multi SKU"'] },
      ]);
    });
  });

  describe("an entry's mode", () => {
    const modes = (db: ShikariDb) =>
      entries(db, GROUP).map((e) => [e.profile, e.target_kind, e.method]);

    it("makes a new entry to enter the drawing, whatever the entries beside it are doing", async () => {
      const { db } = await withRaffleGroup(cleanBackup)();
      // The operator ran the group and switched it over in Shikari: both places say so, and
      // the backup's first Draw task -- what a new entry copies -- is now checking its status.
      db.run("UPDATE task SET target_kind = 'drawing_status' WHERE type = 'Draw'");
      db.run(
        "UPDATE target_product SET target_method = 'drawing_status' WHERE target_method = 'drawing_entry'",
      );

      const { db: out, report } = await build(
        entered({ "alice - 1": [SKU_R], "alice - 2": [SKU_R], "bob - 1": [SKU_R] }),
        { bytes: db.bytes() },
      );
      expect(modes(out)).toEqual([
        ["alice - 1", "drawing_status", "drawing_status"],
        ["alice - 2", "drawing_entry", "drawing_entry"],
        ["bob - 1", "drawing_status", "drawing_status"],
      ]);
      expect(report.raffles.groups[0]).toMatchObject({
        added: ["alice - 2"],
        entering: 1,
        checking: 2,
        // They were checking already: nothing was switched.
        switched: 0,
        unchanged: 1,
      });
    });

    it("switches an entry Shikari has run to checking its status, where it stands", async () => {
      const before = await withRaffleGroup(cleanBackup)();
      const row = (db: ShikariDb) =>
        db.all<{ id: number; task_id: number; target_method: string; created_at: string }>(
          `SELECT tp.id, tp.task_id, tp.target_method, tp.created_at FROM target_product tp
             JOIN task t ON t.id = tp.task_id JOIN profile p ON p.id = t.profile_id
            WHERE p.name = 'bob - 1' AND t.type = 'Draw'`,
        );
      const [had] = row(before.db);
      const profiles = entered({ "alice - 1": [SKU_R], "bob - 1": [SKU_R] });

      const { db, report } = await build(profiles, { bytes: before.bytes });
      expect(modes(db)).toEqual([
        ["alice - 1", "drawing_status", "drawing_status"],
        ["bob - 1", "drawing_status", "drawing_status"],
      ]);
      // The product row it had, not a new one in its place.
      expect(row(db)).toEqual([{ ...had, target_method: "drawing_status" }]);
      expect(report.raffles.groups[0]).toMatchObject({
        // alice - 1's also changed mailbox, so she's named; bob's switch is only counted.
        changed: [{ profile: "alice - 1", what: ["app password"] }],
        unchanged: 0,
        entering: 0,
        checking: 2,
        switched: 2,
      });

      // And from then on it's left alone.
      const again = await build(profiles, { bytes: db.bytes() });
      expect(touched(again.diff)).toEqual({});
      expect(again.report.raffles.groups[0]).toMatchObject({
        changed: [],
        unchanged: 2,
        checking: 2,
        switched: 0,
      });
    });

    it("brings a product row left on entering in line with a task that's checking", async () => {
      // As exports before 2026-12-12 left every entry they kept: the task switched over in
      // Shikari, its product row written back to "drawing_entry".
      const { db } = await withRaffleGroup(cleanBackup)();
      db.run("UPDATE task SET target_kind = 'drawing_status' WHERE type = 'Draw'");

      const { db: out, report } = await build(entered({ "bob - 1": [SKU_R] }), {
        bytes: db.bytes(),
      });
      expect(modes(out)).toEqual([["bob - 1", "drawing_status", "drawing_status"]]);
      expect(report.raffles.groups[0]).toMatchObject({ checking: 1, switched: 1, changed: [] });
    });

    it("sets an entry made checking back to entering, as long as Shikari hasn't run it", async () => {
      const profiles = entered({ "alice - 1": [SKU_R], "bob - 1": [SKU_R] });
      const first = await build(profiles);
      // As exports before 2026-12-12 made a new entry once the backup's first one had been
      // switched over: checking from the start, with nothing entered to check on.
      first.db.run("UPDATE task SET target_kind = 'drawing_status' WHERE type = 'Draw'");

      const { db, report, diff } = await build(profiles, { bytes: first.db.bytes() });
      expect(modes(db)).toEqual([
        ["alice - 1", "drawing_entry", "drawing_entry"],
        ["bob - 1", "drawing_entry", "drawing_entry"],
      ]);
      expect(report.raffles.groups[0]).toMatchObject({
        changed: [
          { profile: "alice - 1", what: ["set to enter: not run yet"] },
          { profile: "bob - 1", what: ["set to enter: not run yet"] },
        ],
        entering: 2,
        checking: 0,
        switched: 0,
      });
      expect(touched(diff)).toEqual({ task: { added: 0, removed: 0, changed: 2 } });
    });
  });

  describe("a win's checkout", () => {
    const WINS = "Target Raffle Wins";

    /**
     * What the operator does with an entry that won, in Shikari: moves it into "Target Raffle
     * Wins" and switches it to a checkout of two -- the task and its product row, as both in
     * the 2026-12-12 backup were. `switched: false` stops after the move.
     */
    function win(
      db: ShikariDb,
      profile: string,
      { switched = true, task: which }: { switched?: boolean; task?: number } = {},
    ): number {
      const group =
        db.get<{ id: number }>("SELECT id FROM task_group WHERE name = ?", [WINS])?.id ??
        db.insert(
          "INSERT INTO task_group (created_at, name, color, order_index) VALUES ('2026-08-06', ?, '#E4C441', 97)",
          [WINS],
        );
      const task =
        which ??
        Number(
          db.get<{ id: number }>(
            "SELECT t.id FROM task t JOIN profile p ON p.id = t.profile_id WHERE p.name = ? AND t.type = 'Draw'",
            [profile],
          )?.id,
        );
      db.run("UPDATE task SET task_group_id = ?, order_index = 0 WHERE id = ?", [group, task]);
      if (switched) {
        db.run("UPDATE task SET target_kind = 'drawing_checkout', preloaded = 1 WHERE id = ?", [
          task,
        ]);
        db.run(
          "UPDATE target_product SET target_method = 'drawing_checkout', qty = 2 WHERE task_id = ?",
          [task],
        );
      }
      return task;
    }

    /** A task and its product rows, every column: what "exactly as it was" is checked against. */
    const rows = (db: ShikariDb, task: number) =>
      JSON.stringify([
        db.values("SELECT * FROM task WHERE id = ?", [task]),
        db.values("SELECT * FROM target_product WHERE task_id = ?", [task]),
      ]);

    it("is left exactly as it is, with no entry made beside it", async () => {
      const before = await withRaffleGroup(cleanBackup)();
      const task = win(before.db, "alice - 1");
      const was = rows(before.db, task);

      // Still entered as far as the site knows, both of them.
      const { db, report } = await build(entered({ "alice - 1": [SKU_R], "bob - 1": [SKU_R] }), {
        bytes: before.db.bytes(),
      });
      expect(rows(db, task)).toBe(was);
      expect(entries(db, WINS).map((e) => [e.profile, e.target_kind, e.method, e.qty])).toEqual([
        ["alice - 1", "drawing_checkout", "drawing_checkout", 2],
      ]);
      // The raffle's group holds bob's entry alone: alice's became the checkout.
      expect(entries(db, GROUP).map((e) => e.profile)).toEqual(["bob - 1"]);
      expect(report.raffles.groups).toMatchObject([
        {
          name: GROUP,
          renamedFrom: "Target - Raffle",
          added: [],
          removed: [],
          won: ["alice - 1"],
          untouched: [],
          entering: 0,
          checking: 1,
        },
      ]);
      expect(report.raffles.removed).toEqual([]);
      expect(report.warnings.filter((w) => w.includes(WINS))).toEqual([]);
    });

    it("takes one raffle of several, and the rest go on where they are", async () => {
      // The operator copied alice - 1's task into the wins group, and left there only the
      // raffle that won: the task it came from still holds both.
      const profiles = entered({ "alice - 1": [SKU_R, SKU_S], "bob - 1": [SKU_R] });
      const raffles = [RAFFLE_R, RAFFLE_S];
      const first = await build(profiles, { raffles });
      run(first.db);
      const [had] = entries(first.db, GROUP);
      const copy = first.db.insert(
        `INSERT INTO task (created_at, task_group_id, running, preloaded, type, website_id, profile_id,
                           generic_data, browser_id, flow_key, options, state, target_kind, order_index)
         SELECT created_at, task_group_id, running, preloaded, type, website_id, profile_id,
                generic_data, browser_id, flow_key, options, state, target_kind, 50 FROM task WHERE id = ?`,
        [had.id],
      );
      first.db.run(
        "INSERT INTO target_product (created_at, task_id, target_method, target_data, miscellaneous_data) VALUES ('2026-12-23', ?, 'drawing_entry', ?, '{}')",
        [copy, SKU_R],
      );
      win(first.db, "alice - 1", { task: copy });
      const was = rows(first.db, copy);

      const { db, report } = await build(profiles, { raffles, bytes: first.db.bytes() });
      expect(rows(db, copy)).toBe(was);
      expect(modes(db)).toEqual([
        ["alice - 1", SKU_R, "drawing_status"],
        ["alice - 1", SKU_S, "drawing_status"],
        ["bob - 1", SKU_R, "drawing_status"],
      ]);
      expect(report.raffles.groups[0]).toMatchObject({
        won: ["alice - 1 (Product R)"],
        added: [],
        removed: [],
      });
    });

    it("isn't entered again when its task went to the wins group, and the others on it are", async () => {
      // Moved, not copied, and cut down to the raffle that won: nothing in the backup says
      // Product S was ever entered, so it is -- on a new task, without the one that won.
      const profiles = entered({ "alice - 1": [SKU_R, SKU_S] });
      const raffles = [RAFFLE_R, RAFFLE_S];
      const first = await build(profiles, { raffles });
      run(first.db);
      const task = win(first.db, "alice - 1");
      first.db.run("DELETE FROM target_product WHERE task_id = ? AND target_data = ?", [
        task,
        SKU_S,
      ]);
      const { db, report } = await build(profiles, { raffles, bytes: first.db.bytes() });
      expect(modes(db)).toEqual([["alice - 1", SKU_S, "drawing_entry"]]);
      expect(report.raffles.groups[0]).toMatchObject({
        raffles: [{ sku: SKU_S }],
        added: ["alice - 1"],
      });
    });

    it("stays, with its group, once its raffle is off the site", async () => {
      const before = await withRaffleGroup(cleanBackup)();
      const task = win(before.db, "alice - 1");
      const was = rows(before.db, task);

      const { db, report } = await build(entered({}), { raffles: [], bytes: before.db.bytes() });
      expect(rows(db, task)).toBe(was);
      expect(groupNames(db)).toContain(WINS);
      // The raffle's own group goes, with bob's entry: the checkout was never counted in it.
      expect(report.raffles.removed).toEqual([
        { name: "Target - Raffle", why: "its raffle isn't on the site", tasks: 1 },
      ]);
      expect(report.groupsRemoved.task).toEqual([]);
      expect(report.warnings.filter((w) => w.includes(WINS))).toEqual([]);
    });

    it("is anything in the wins group, an entry moved in and not switched over yet included", async () => {
      const before = await withRaffleGroup(cleanBackup)();
      const task = win(before.db, "alice - 1", { switched: false });
      const was = rows(before.db, task);

      const { db, report } = await build(entered({ "alice - 1": [SKU_R], "bob - 1": [SKU_R] }), {
        bytes: before.db.bytes(),
      });
      // Not moved back, not switched to checking, and not entered a second time.
      expect(rows(db, task)).toBe(was);
      expect(entries(db, GROUP).map((e) => e.profile)).toEqual(["bob - 1"]);
      expect(report.raffles.groups[0]).toMatchObject({ added: [], won: ["alice - 1"] });
    });

    it("is left in its raffle's own group too, when that's where it was switched over", async () => {
      const { db } = await withRaffleGroup(cleanBackup)();
      const task = Number(
        db.get<{ id: number }>(
          "SELECT t.id FROM task t JOIN profile p ON p.id = t.profile_id WHERE p.name = 'alice - 1' AND t.type = 'Draw'",
        )?.id,
      );
      db.run("UPDATE task SET target_kind = 'drawing_checkout' WHERE id = ?", [task]);
      db.run(
        "UPDATE target_product SET target_method = 'drawing_checkout', qty = 2 WHERE task_id = ?",
        [task],
      );

      const { db: out, report } = await build(
        entered({ "alice - 1": [SKU_R], "bob - 1": [SKU_R] }),
        { bytes: db.bytes() },
      );
      // bob's entry leads the group, as the export lays it out; the checkout follows, as it was.
      expect(
        entries(out, GROUP).map((e) => [e.id, e.profile, e.target_kind, e.method, e.qty]),
      ).toEqual([
        [expect.any(Number), "bob - 1", "drawing_status", "drawing_status", null],
        [task, "alice - 1", "drawing_checkout", "drawing_checkout", 2],
      ]);
      // Named once, as a win -- not again among other people's tasks.
      expect(report.raffles.groups[0]).toMatchObject({
        added: [],
        removed: [],
        won: ["alice - 1"],
        untouched: [],
      });
    });

    it("gets a raffle no group when its only entrant here has won", async () => {
      const profiles = entered({ "alice - 1": [SKU_R] });
      const first = await build(profiles);
      win(first.db, "alice - 1");
      // The operator tidied the emptied group away.
      first.db.run("DELETE FROM task_group WHERE name = ?", [GROUP]);

      const { db, report, diff } = await build(profiles, { bytes: first.db.bytes() });
      expect(groupNames(db)).not.toContain(GROUP);
      expect(report.raffles.groups).toEqual([]);
      expect(touched(diff)).toEqual({});
    });

    it("goes with its profile when the profile leaves the instance, and is said to", async () => {
      const before = await withRaffleGroup(cleanBackup)();
      const task = win(before.db, "bob - 1");

      const { db, report } = await build(
        entered({ "alice - 1": [SKU_R] }).filter((p) => p.name !== "bob - 1"),
        { bytes: before.db.bytes(), absent: { "bob - 1": "member" } },
      );
      expect(db.get("SELECT 1 FROM task WHERE id = ?", [task])).toBeNull();
      expect(report.warnings).toContain(
        "Also took out 1 other Target task of profiles that came out: Draw (a win's checkout) ×1.",
      );
    });
  });

  describe("on a main instance", () => {
    const fixture = withRaffleGroup(mainInstanceBackup);
    const main = (profiles: DesiredProfile[], raffles: DesiredRaffle[]) =>
      build(profiles, {
        raffles,
        fixture,
        absent: { "alice - 6": "backup" },
      });

    it("leaves another runner's entry in the group alone", async () => {
      const { db, report } = await main(entered({ "alice - 1": [SKU_R] }), [RAFFLE_R]);
      expect(entries(db, GROUP).map((e) => e.profile)).toEqual(["alice - 1", "crisp 81"]);
      expect(report.raffles.groups[0]).toMatchObject({
        added: [],
        removed: ["bob - 1"],
        untouched: ["crisp 81"],
      });
    });

    it("keeps a group still holding another runner's entry, and says why", async () => {
      const { db, report } = await main(entered({}), []);
      expect(entries(db, "Target - Raffle").map((e) => e.profile)).toEqual(["crisp 81"]);
      expect(report.raffles.removed).toEqual([]);
      expect(report.warnings).toContain(
        `"Target - Raffle" holds 1 task the export leaves alone, so it was kept, though its raffle isn't on the site.`,
      );
    });

    it("never touches Walmart's raffle tasks", async () => {
      const before = await fixture();
      const walmart = (db: ShikariDb) =>
        JSON.stringify(db.values("SELECT * FROM task WHERE website_id <> 5 ORDER BY id"));
      const { db } = await main(entered({ "alice - 1": [SKU_R, SKU_A] }), [RAFFLE_R]);
      expect(walmart(db)).toBe(walmart(before.db));
      expect(groupNames(db)).toContain("Walmart Raffle Entry");
    });
  });
});
