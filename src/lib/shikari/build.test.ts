/**
 * The Shikari export's builder, against a synthetic backup on Shikari's real schema.
 *
 * The properties with something behind them:
 *   - an export leaves the Target side CLEAN: this instance's active profiles, their logins,
 *     mailboxes and tasks, and nothing else -- and a clean backup exported again is unchanged,
 *     row for row;
 *   - what changes is updated where it stands -- ids survive, so do sessions, browsers and
 *     sticky proxies -- and nothing that isn't Target is touched;
 *   - every profile is sorted into new, activated, updated, deactivated or removed, with why;
 *   - watchdogs split at 30 products, two per list, plus the remote one;
 *   - the Target group reads in order -- watchdogs first, then each member's tasks together --
 *     however the edits in place left it, by drag-and-drop place or, in an older Shikari, by id;
 *   - the Miscellaneous line's picks run from a group of their own, built and laid out by the
 *     rules "Target" is, on its proxy groups -- on an instance set to run the line; on any
 *     other that group is emptied, and kept;
 *   - a swapped proxy list keeps its ids and re-pins what lost its proxy;
 *   - a profile the export adds, or changes the card, an address or the login of, gets a wipe,
 *     as does one with an unconfirmed change; a wipe Shikari hasn't run yet is kept until it
 *     has; and each is copied from the backup's own Wipe Account task, or built in Shikari's
 *     shape.
 */
import { describe, expect, it } from "vitest";
import { BuildError, buildInstance } from "@/lib/shikari/build";
import { runsMiscLine } from "@/lib/shikari/config";
import { diffTables, forbiddenChanges, tableHashes, type TableDiff } from "@/lib/shikari/diff";
import { backupBytes, openBackup, type ShikariDb } from "@/lib/shikari/sqlite";
import type { BuildOptions, DesiredProfile, KnownProfile } from "@/lib/shikari/types";
import {
  ALL_SECTIONS,
  SKU_A,
  SKU_B,
  SKU_M,
  TASKS,
  aliceSix,
  cleanBackup,
  desiredInstance,
  fixtureBackup,
  legacy,
  mainInstanceBackup,
  seeded,
  sqljs,
  vaultProfiles,
  withMiscGroup,
} from "../../../tests/shikari/fixture";

function options(over: Partial<BuildOptions> = {}): BuildOptions {
  return {
    sections: ALL_SECTIONS,
    removeProfileGroups: [],
    proxyLists: [],
    tasks: TASKS,
    now: new Date("2026-10-05T12:00:00.000Z"),
    random: seeded(),
    ...over,
  };
}

/**
 * Builds against a fresh fixture; returns the edited database and the table-level diff. The
 * instance runs the Miscellaneous line when its sections say so, as the payload decides it.
 */
async function build(
  profiles: DesiredProfile[] = vaultProfiles(),
  opts: Partial<BuildOptions> = {},
  fixture: () => Promise<{ bytes: Uint8Array }> = cleanBackup,
  absent: Record<string, KnownProfile["why"]> = {},
) {
  const { bytes } = await fixture();
  const SQL = await sqljs();
  const open = openBackup(SQL, bytes);
  const baseline = tableHashes(open.db);
  const settings = options(opts);
  const report = buildInstance(
    open.db,
    desiredInstance(profiles, absent, runsMiscLine(settings)),
    settings,
  );
  const diff = diffTables(baseline, tableHashes(open.db));
  return { db: open.db, report, diff, open };
}

const changesIn = (diff: TableDiff[], table: string) => {
  const row = diff.find((d) => d.table === table);
  return row ? { added: row.added, removed: row.removed, changed: row.changed } : null;
};

const touched = (diff: TableDiff[]) =>
  Object.fromEntries(
    diff
      .filter((d) => d.added + d.removed + d.changed > 0)
      .map((d) => [d.table, { added: d.added, removed: d.removed, changed: d.changed }]),
  );

const profiles = (mutate: (list: DesiredProfile[]) => void) => {
  const list = vaultProfiles();
  mutate(list);
  return list;
};

describe("buildInstance", () => {
  it("cleans out everything on the Target side that isn't this instance's, and says why", async () => {
    const { db, report, diff } = await build(undefined, {}, fixtureBackup);
    expect(report.profiles).toEqual({
      added: [],
      updated: [],
      activated: [],
      // Running before -- its checkout task had a product -- so deactivated, not just removed.
      deactivated: [{ name: "stranger - 1", why: "not on the site", group: "Target" }],
      removed: [{ name: "Target 11", why: "switched off", group: "Target Paused" }],
      unchanged: 3,
      duplicates: [],
      kept: [],
    });
    // Its login went with it, and so did the house profile's, and one nobody has had in years.
    expect(report.accounts).toMatchObject({ removed: 3, unchanged: 3 });
    expect(db.all("SELECT username FROM account ORDER BY id")).toEqual([
      { username: "alice1@example.com" },
      { username: "alice2@example.com" },
      { username: "bob1@example.com" },
    ]);
    // Alice's old hand-made wipe, and the two groups left empty.
    expect(report.wipes).toMatchObject({ removed: 1, added: [] });
    expect(report.groupsRemoved).toEqual({ profile: ["Target Paused"], task: ["Target Wipe"] });
    expect(report.checkout.removed).toEqual([{ profile: "stranger - 1", skus: 1 }]);
    expect(touched(diff)).toEqual({
      profile: { added: 0, removed: 2, changed: 0 },
      address: { added: 0, removed: 2, changed: 0 },
      credit_card: { added: 0, removed: 2, changed: 0 },
      account: { added: 0, removed: 3, changed: 0 },
      // stranger's checkout task, alice's old wipe and the 5555 watchdog, with their browsers
      // and cookie jars, and the products stranger's task and the watchdog had.
      task: { added: 0, removed: 3, changed: 0 },
      browser: { added: 0, removed: 3, changed: 0 },
      cookie_jar: { added: 0, removed: 3, changed: 0 },
      target_product: { added: 0, removed: 3, changed: 0 },
      task_group: { added: 0, removed: 1, changed: 0 },
      profile_group: { added: 0, removed: 1, changed: 0 },
    });
    // The mailbox stays: alice reads her codes there.
    expect(report.imap).toMatchObject({ removed: 0, unchanged: 1 });
  });

  it("changes nothing at all in a backup that is already clean", async () => {
    const { report, diff } = await build();
    expect(touched(diff)).toEqual({});
    expect(report.profiles).toMatchObject({
      added: [],
      updated: [],
      activated: [],
      deactivated: [],
      removed: [],
      unchanged: 3,
    });
    expect(report.checkout).toMatchObject({ added: [], removed: [], changed: [], unchanged: 3 });
    expect(report.accounts).toMatchObject({ unchanged: 3, removed: 0 });
    expect(report.imap).toMatchObject({ unchanged: 1, removed: 0 });
    expect(report.strays).toBe(0);
    expect(report.groupsRemoved).toEqual({ profile: [], task: [] });
    expect(report.watchdogs.after).toEqual(
      [3333, 4444].map((interval) => ({ interval, skus: [SKU_A, SKU_B] })),
    );
  });

  it("sorts every profile into new, activated, updated, deactivated or removed", async () => {
    // The house profile parked in "Target Paused", exactly as the backup has it.
    const house: DesiredProfile = {
      ...vaultProfiles()[2],
      key: "vault-house-11",
      ownerName: "Carter",
      name: "Target 11",
      email: "house11@example.com",
      shipping: {
        firstName: "House",
        lastName: "Tester",
        street: "5 Pine St",
        street2: "",
        city: "Oklahoma City",
        state: "OK",
        zip: "73170",
        country: "US",
        phone: "4055550105",
      },
      card: { number: "4242424242424242", expMonth: 6, expYear: 2032, cvv: "999" },
      password: "house-pass",
      skus: [SKU_A],
    };
    const carol: DesiredProfile = {
      ...vaultProfiles()[2],
      key: "vault-carol-1",
      ownerName: "carol",
      name: "carol - 1",
      email: "carol1@example.com",
      password: "carol-pass",
      skus: [SKU_B],
    };
    const list = profiles((all) => {
      all[0].card = { ...all[0].card, cvv: "321" };
      all[2].skus = [];
    });
    const { report } = await build([...list, house, carol], {}, fixtureBackup);
    expect(report.profiles).toMatchObject({
      added: [{ name: "carol - 1", owner: "carol" }],
      // Parked, now picked: back in "Target" with a task, which says activated -- not
      // "updated" with a move, since that is what the move means.
      activated: [{ name: "Target 11", owner: "Carter", why: 'was in "Target Paused"' }],
      updated: [{ name: "alice - 1", owner: "alice", fields: ["CVV"] }],
      deactivated: [
        { name: "bob - 1", owner: "bob", why: "picked no products" },
        { name: "stranger - 1", why: "not on the site", group: "Target" },
      ],
      removed: [],
      unchanged: 1,
    });
  });

  it("says where a profile went when another instance of the same export runs it", async () => {
    const desired = desiredInstance(vaultProfiles().filter((p) => p.name !== "bob - 1"));
    const bob = desired.known.find((k) => k.name === "bob - 1");
    Object.assign(bob!, { why: "member", instance: 2 });
    const { bytes } = await cleanBackup();
    const open = openBackup(await sqljs(), bytes);
    const report = buildInstance(open.db, desired, options());
    expect(report.profiles.deactivated).toEqual([
      { name: "bob - 1", why: "runs on Instance 2", group: "Target" },
    ]);
  });

  it("takes a profile this instance no longer runs out, with its task, login and rows", async () => {
    const { db, report, diff } = await build(
      vaultProfiles().filter((p) => p.name !== "bob - 1"),
      {},
      cleanBackup,
      { "bob - 1": "backup" },
    );
    expect(report.profiles.deactivated).toEqual([
      { name: "bob - 1", why: "runs on a backup bot", group: "Target" },
    ]);
    expect(report.checkout.removed).toEqual([{ profile: "bob - 1", skus: 1 }]);
    expect(report.accounts.removed).toBe(1);
    expect(db.get("SELECT 1 FROM profile WHERE id = 3")).toBeNull();
    expect(touched(diff)).toEqual({
      profile: { added: 0, removed: 1, changed: 0 },
      address: { added: 0, removed: 1, changed: 0 },
      credit_card: { added: 0, removed: 1, changed: 0 },
      account: { added: 0, removed: 1, changed: 0 },
      task: { added: 0, removed: 1, changed: 0 },
      browser: { added: 0, removed: 1, changed: 0 },
      cookie_jar: { added: 0, removed: 1, changed: 0 },
      target_product: { added: 0, removed: 1, changed: 0 },
    });
    // Bob's SKU B is still watched -- alice - 1 runs it too.
    expect(report.watchdogs.after[0].skus).toEqual([SKU_A, SKU_B]);
  });

  it("leaves a profile another site's task uses where it is, and says so", async () => {
    const { bytes } = await cleanBackup();
    const open = openBackup(await sqljs(), bytes);
    open.db.run(
      "INSERT INTO browser (id, created_at, proxy_group_id, proxy_id, fingerprint_name, cookie_jar_id) VALUES (90, NULL, 1, NULL, 'x.json', NULL)",
    );
    open.db.run(
      "INSERT INTO task (id, created_at, task_group_id, running, preloaded, type, website_id, profile_id, generic_data, browser_id, flow_key, options, state, target_kind, order_index) VALUES (90, NULL, 1, 0, 0, 'Draw Joiner', 3, 3, '{}', 90, 'draw_joiner', '{}', '{}', 'pid', 90)",
    );
    const report = buildInstance(
      open.db,
      desiredInstance(vaultProfiles().filter((p) => p.name !== "bob - 1")),
      options(),
    );
    expect(report.warnings.join(" ")).toMatch(
      /Used by a task for another site, so left where they are: bob - 1 \(in "Target"\)/,
    );
    expect(open.db.get("SELECT 1 AS kept FROM profile WHERE id = 3")).toEqual({ kept: 1 });
    expect(open.db.get("SELECT 1 AS kept FROM task WHERE id = 90")).toEqual({ kept: 1 });
    // Its Target checkout task still came off, so it isn't running: deactivated, not removed.
    expect(report.profiles.deactivated.map((p) => p.name)).toEqual(["bob - 1"]);
    expect(report.profiles.removed).toEqual([]);
  });

  it("updates a changed card and address in the rows they already had", async () => {
    const { db, report, diff } = await build(
      profiles((list) => {
        list[0].shipping.street = "100 New Rd";
        list[0].card = { number: "4012888888881881", expMonth: 10, expYear: 2033, cvv: "999" };
      }),
    );
    expect(report.profiles.updated).toEqual([
      { name: "alice - 1", owner: "alice", fields: ["street", "card", "card expiry", "CVV"] },
    ]);
    const row = db.get<{
      shipping_address_id: number;
      billing_address_id: number;
      credit_card_id: number;
    }>("SELECT shipping_address_id, billing_address_id, credit_card_id FROM profile WHERE id = 1");
    // Same rows, new values -- and billing still shares the shipping row.
    expect(row).toEqual({ shipping_address_id: 1, billing_address_id: 1, credit_card_id: 1 });
    expect(db.get("SELECT street FROM address WHERE id = 1")).toEqual({ street: "100 New Rd" });
    expect(
      db.get("SELECT card_number, expire_month, expire_year, cvv FROM credit_card WHERE id = 1"),
    ).toEqual({
      card_number: "4012888888881881",
      expire_month: 10,
      expire_year: 2033,
      cvv: "999",
    });
    // A new card and address for the account: a wipe takes the old ones off it first, whether
    // or not the change is still waiting to be confirmed.
    expect(report.wipes).toEqual({
      added: [
        { name: "alice - 1", owner: "alice", fields: ["street", "card", "card expiry", "CVV"] },
      ],
      kept: [],
      removed: 0,
      template: "built-in",
    });
    expect(touched(diff)).toEqual({
      address: { added: 0, removed: 0, changed: 1 },
      credit_card: { added: 0, removed: 0, changed: 1 },
      profile: { added: 0, removed: 0, changed: 1 },
      // The wipe: its task, browser and cookie jar, in "Target - Profile Updates".
      task: { added: 1, removed: 0, changed: 0 },
      browser: { added: 1, removed: 0, changed: 0 },
      cookie_jar: { added: 1, removed: 0, changed: 0 },
      task_group: { added: 1, removed: 0, changed: 0 },
    });
  });

  it("gives a renamed profile no wipe: its name in Shikari is nothing Target keeps", async () => {
    const { report } = await build(profiles((list) => (list[0].name = "alice - 9")));
    expect(report.profiles.updated).toEqual([
      { name: "alice - 9", owner: "alice", fields: ["profile name"] },
    ]);
    expect(report.wipes).toEqual({ added: [], kept: [], removed: 0, template: null });
  });

  it("changes a password without touching the session beside it", async () => {
    const { db, report, diff } = await build(
      profiles((list) => (list[0].password = "brand-new-pass")),
    );
    expect(report.accounts.updated).toEqual(["alice1@example.com"]);
    expect(
      db.get(
        "SELECT password, session_data, cookie_jar_id, mobile_cookie_jar_id FROM account WHERE username = 'alice1@example.com'",
      ),
    ).toEqual({
      password: "brand-new-pass",
      session_data: '{"mobile_session": {"token": "live"}}',
      cookie_jar_id: expect.any(Number),
      mobile_cookie_jar_id: expect.any(Number),
    });
    expect(changesIn(diff, "account")).toEqual({ added: 0, removed: 0, changed: 1 });
    expect(changesIn(diff, "cookie_jar")).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it("keeps the login a profile signs in with when it is on file twice, and drops the other", async () => {
    // The main instance's pattern: an older login with the session, a newer one in lower
    // case an import added beside it.
    const { bytes } = await cleanBackup();
    const SQL = await sqljs();
    const twin = openBackup(SQL, bytes);
    twin.db.run(
      "INSERT INTO account (id, created_at, username, password, website_id, generic_data, session_data) VALUES (50, NULL, 'Alice1@Example.com', 'alice-pass-1', 5, '{}', '{}')",
    );
    const report = buildInstance(
      twin.db,
      desiredInstance(profiles((list) => (list[0].password = "brand-new-pass"))),
      options(),
    );
    expect(report.accounts).toMatchObject({ updated: ["alice1@example.com"], removed: 1 });
    expect(
      twin.db.get("SELECT id, password FROM account WHERE lower(username) = 'alice1@example.com'"),
    ).toEqual({
      id: 1,
      password: "brand-new-pass",
    });

    // And the other way round: when only the newer one holds a session, that one is kept.
    const flipped = openBackup(SQL, bytes);
    flipped.db.run(
      "INSERT INTO account (id, created_at, username, password, website_id, generic_data, session_data) VALUES (50, NULL, 'BOB1@example.com', 'bob-pass-1', 5, '{}', '{\"mobile_session\": {}}')",
    );
    buildInstance(flipped.db, desiredInstance(), options());
    expect(
      flipped.db.all("SELECT id FROM account WHERE lower(username) = 'bob1@example.com'"),
    ).toEqual([{ id: 50 }]);
  });

  it("splits shipping and billing into two rows, and joins them back", async () => {
    // alice - 1 shares one row; giving her a billing address needs a second.
    const split = await build(
      profiles((list) => (list[0].billing = { ...list[0].shipping, street: "77 Billing Way" })),
    );
    expect(split.report.profiles.updated[0].fields).toEqual(["billing address"]);
    const row = split.db.get<{ shipping_address_id: number; billing_address_id: number }>(
      "SELECT shipping_address_id, billing_address_id FROM profile WHERE id = 1",
    );
    expect(row?.billing_address_id).not.toBe(row?.shipping_address_id);

    // alice - 2 has two; making billing her shipping drops the spare row.
    const joined = await build(profiles((list) => (list[1].billing = null)));
    expect(joined.report.profiles.updated[0].fields).toEqual([
      "billing address (now the shipping address)",
    ]);
    expect(
      joined.db.get(
        "SELECT shipping_address_id = billing_address_id AS same FROM profile WHERE id = 2",
      ),
    ).toEqual({
      same: 1,
    });
    expect(changesIn(joined.diff, "address")).toEqual({ added: 0, removed: 1, changed: 0 });
  });

  it("adds a new member's profile, account, mailbox and checkout task", async () => {
    const carol: DesiredProfile = {
      ...vaultProfiles()[2],
      key: "vault-carol-1",
      ownerName: "carol",
      name: "carol - 1",
      email: "carol1@example.com",
      password: "carol-pass",
      mailbox: {
        server: "imap.mail.yahoo.com",
        port: 993,
        username: "carol@yahoo.com",
        password: "carol app",
      },
      skus: [SKU_B],
    };
    const { db, report } = await build([...vaultProfiles(), carol]);
    expect(report.profiles.added).toEqual([{ name: "carol - 1", owner: "carol" }]);
    expect(report.accounts.added).toEqual(["carol1@example.com"]);
    expect(report.imap.added).toEqual(["carol@yahoo.com"]);
    expect(report.checkout.added).toEqual([{ profile: "carol - 1", skus: 1 }]);

    const task = db.get<Record<string, unknown>>(
      `SELECT t.*, b.proxy_group_id, b.proxy_id, b.fingerprint_name, i.username AS mailbox
         FROM task t JOIN profile p ON p.id = t.profile_id JOIN browser b ON b.id = t.browser_id
         LEFT JOIN imap_account i ON i.id = t.imap_account_id
        WHERE p.name = 'carol - 1'`,
    );
    expect(task).toMatchObject({
      task_group_id: 1,
      type: "Checkout",
      flow_key: "checkout",
      target_kind: "tcins",
      website_id: 5,
      preloaded: 0,
      state: "{}",
      proxy_group_id: 1,
      mailbox: "carol@yahoo.com",
      created_at: "2026-10-05 12:00:00.000000",
    });
    // Copied from the backup's own checkout tasks, Python-formatted as Shikari writes it.
    expect(String(task?.options)).toContain('"login_method": "password"');
    // Pinned to a Resi proxy nobody else uses, wearing a fingerprint a checkout task wears.
    expect([8, 9, 10]).toContain(task?.proxy_id);
    expect(["macOS-Chrome-c1.json", "macOS-Chrome-c2.json"]).toContain(task?.fingerprint_name);
    expect(
      db.all("SELECT target_data, qty FROM target_product WHERE task_id = ?", [Number(task?.id)]),
    ).toEqual([{ target_data: SKU_B, qty: 2 }]);
  });

  it("moves a picked product onto a task in place, and drops one that was unpicked", async () => {
    const { report, db } = await build(profiles((list) => (list[2].skus = [SKU_A])));
    expect(report.checkout.changed).toEqual([
      { profile: "bob - 1", added: [SKU_A], removed: [SKU_B], qty: [], other: [] },
    ]);
    // Same task, same browser: its preload state is the thing an export must not cost it.
    expect(db.get("SELECT preloaded, browser_id FROM task WHERE id = 7")).toEqual({
      preloaded: 1,
      browser_id: 8,
    });
  });

  describe("each product's qty and price limits", () => {
    /** Every checkout product row: whose, which, how many, and its price limits. */
    const rowsOf = (db: ShikariDb) =>
      db.all(
        `SELECT p.name, tp.target_data AS sku, tp.qty, tp.min_price, tp.max_price
           FROM target_product tp JOIN task t ON t.id = tp.task_id
           JOIN profile p ON p.id = t.profile_id
          WHERE t.flow_key = 'checkout' ORDER BY p.name, tp.target_data`,
      );
    /** alice - 1 and bob - 1 picked 1 of A and of B; everything else is at the standard qty. */
    const picked = () =>
      profiles((list) => {
        list[0].qty = { [SKU_A]: 1 };
        list[2].qty = { [SKU_B]: 1 };
      });

    it("runs each product at the qty picked for it on that profile, the standard where none was", async () => {
      const { db, report, open, diff } = await build(picked());
      expect(report.checkout.changed).toEqual([
        {
          profile: "alice - 1",
          added: [],
          removed: [],
          qty: [{ sku: SKU_A, from: 2, to: 1 }],
          other: [],
        },
        {
          profile: "bob - 1",
          added: [],
          removed: [],
          qty: [{ sku: SKU_B, from: 2, to: 1 }],
          other: [],
        },
      ]);
      expect(report.checkout.unchanged).toBe(1);
      expect(rowsOf(db)).toEqual([
        { name: "alice - 1", sku: SKU_A, qty: 1, min_price: null, max_price: null },
        { name: "alice - 1", sku: SKU_B, qty: 2, min_price: null, max_price: null },
        { name: "alice - 2", sku: SKU_A, qty: 2, min_price: null, max_price: null },
        { name: "bob - 1", sku: SKU_B, qty: 1, min_price: null, max_price: null },
      ]);
      // The same rows, rewritten where they stand; the tasks keep their browsers.
      expect(touched(diff)).toEqual({
        target_product: { added: 0, removed: 0, changed: 2 },
        // Each changed task's updated_at.
        task: { added: 0, removed: 0, changed: 2 },
      });
      // Watchdogs watch, they don't buy: still no qty.
      expect(
        db.all(
          `SELECT DISTINCT tp.qty FROM target_product tp JOIN task t ON t.id = tp.task_id
            WHERE t.flow_key = 'watchdog'`,
        ),
      ).toEqual([{ qty: null }]);

      // The next export with the same picks has nothing left to do.
      const again = openBackup(await sqljs(), backupBytes(open));
      const baseline = tableHashes(again.db);
      const next = buildInstance(again.db, desiredInstance(picked()), options());
      expect(next.checkout).toMatchObject({ changed: [], unchanged: 3 });
      expect(touched(diffTables(baseline, tableHashes(again.db)))).toEqual({});
    });

    it("runs a product nobody picked a qty for at the export's standard qty", async () => {
      // alice - 1's own 2 of A -- one profile set apart from a pick of 1 -- against a standard
      // of 1 for everything else.
      const { db, report } = await build(
        profiles((list) => (list[0].qty = { [SKU_A]: 2 })),
        { tasks: { ...TASKS, checkoutQty: 1 } },
      );
      expect(rowsOf(db).map((r) => [r.name, r.sku, r.qty])).toEqual([
        ["alice - 1", SKU_A, 2],
        ["alice - 1", SKU_B, 1],
        ["alice - 2", SKU_A, 1],
        ["bob - 1", SKU_B, 1],
      ]);
      expect(report.checkout.changed.map((c) => [c.profile, c.qty])).toEqual([
        ["alice - 1", [{ sku: SKU_B, from: 2, to: 1 }]],
        ["alice - 2", [{ sku: SKU_A, from: 2, to: 1 }]],
        ["bob - 1", [{ sku: SKU_B, from: 2, to: 1 }]],
      ]);
    });

    it("runs a product limited below the standard at its limit, unless a member picked a qty", async () => {
      /** Builds with A limited to `limitA` and B to `limitB`, at the given standard qty. */
      const limited = async (
        list: DesiredProfile[],
        limitA: number | null,
        limitB: number | null,
        checkoutQty = TASKS.checkoutQty,
      ) => {
        const { bytes } = await cleanBackup();
        const open = openBackup(await sqljs(), bytes);
        const desired = desiredInstance(list);
        desired.products = desired.products.map((p) => ({
          ...p,
          maxQty: p.sku === SKU_A ? limitA : p.sku === SKU_B ? limitB : p.maxQty,
        }));
        const report = buildInstance(
          open.db,
          desired,
          options({ tasks: { ...TASKS, checkoutQty } }),
        );
        return { report, rows: rowsOf(open.db).map((r) => [r.name, r.sku, r.qty]) };
      };
      // A is limited to 1. alice - 1 picked 2 of it anyway, which is hers to risk and runs as
      // picked; alice - 2 picked nothing, so runs at the limit rather than the standard 2. B
      // has no limit, so nobody's B moves.
      const { report, rows } = await limited(
        profiles((list) => (list[0].qty = { [SKU_A]: 2 })),
        1,
        null,
      );
      expect(rows).toEqual([
        ["alice - 1", SKU_A, 2],
        ["alice - 1", SKU_B, 2],
        ["alice - 2", SKU_A, 1],
        ["bob - 1", SKU_B, 2],
      ]);
      expect(report.checkout.changed.map((c) => [c.profile, c.qty])).toEqual([
        ["alice - 2", [{ sku: SKU_A, from: 2, to: 1 }]],
      ]);

      // A limit at or above the standard changes nothing: no one runs for more than the
      // standard because a product allows it.
      expect((await limited(vaultProfiles(), 2, 5)).rows).toEqual([
        ["alice - 1", SKU_A, 2],
        ["alice - 1", SKU_B, 2],
        ["alice - 2", SKU_A, 2],
        ["bob - 1", SKU_B, 2],
      ]);
      // Against a standard of 3 typed into the export, a limit of 2 is what unpicked ones run
      // at, and B, unlimited, takes the standard.
      expect((await limited(vaultProfiles(), 2, null, 3)).rows).toEqual([
        ["alice - 1", SKU_A, 2],
        ["alice - 1", SKU_B, 3],
        ["alice - 2", SKU_A, 2],
        ["bob - 1", SKU_B, 3],
      ]);
    });

    it("runs any pick up to 10 as picked, but never past 10, or none", async () => {
      // 4 is a pick like any other, which a member may make past a product's limit, warned;
      // 12 is past the most they can pick; 0 and 2.5 never could be picked.
      const odd = profiles((list) => {
        list[0].qty = { [SKU_A]: 12, [SKU_B]: 0 };
        list[1].qty = { [SKU_A]: 2.5 };
        list[2].qty = { [SKU_B]: 4 };
      });
      const atStandard = async (checkoutQty: number) =>
        rowsOf((await build(odd, { tasks: { ...TASKS, checkoutQty } })).db).map((r) => [
          r.name,
          r.sku,
          r.qty,
        ]);
      // Too many is the most; none or a fraction is the standard qty.
      expect(await atStandard(1)).toEqual([
        ["alice - 1", SKU_A, 10],
        ["alice - 1", SKU_B, 1],
        ["alice - 2", SKU_A, 1],
        ["bob - 1", SKU_B, 4],
      ]);
      // A standard past the most is the most too.
      expect(await atStandard(11)).toEqual([
        ["alice - 1", SKU_A, 10],
        ["alice - 1", SKU_B, 10],
        ["alice - 2", SKU_A, 10],
        ["bob - 1", SKU_B, 4],
      ]);
    });

    it("builds a new task's products at the qty picked, with no price limits", async () => {
      const carol: DesiredProfile = {
        ...vaultProfiles()[2],
        key: "vault-carol-1",
        ownerName: "carol",
        name: "carol - 1",
        email: "carol1@example.com",
        skus: [SKU_A, SKU_B],
        qty: { [SKU_B]: 1 },
      };
      const { db, report } = await build([...vaultProfiles(), carol]);
      expect(report.checkout.added).toEqual([{ profile: "carol - 1", skus: 2 }]);
      expect(rowsOf(db).filter((r) => r.name === "carol - 1")).toEqual([
        { name: "carol - 1", sku: SKU_A, qty: 2, min_price: null, max_price: null },
        { name: "carol - 1", sku: SKU_B, qty: 1, min_price: null, max_price: null },
      ]);
    });

    it("takes off a price limit set by hand in Shikari, on checkout tasks and watchdogs alike", async () => {
      const { bytes } = await cleanBackup();
      const open = openBackup(await sqljs(), bytes);
      const taskOf = (name: string) =>
        `(SELECT t.id FROM task t JOIN profile p ON p.id = t.profile_id WHERE p.name = '${name}')`;
      open.db.run(
        `UPDATE target_product SET max_price = 49.99 WHERE target_data = ? AND task_id = ${taskOf("alice - 1")}`,
        [SKU_A],
      );
      open.db.run(
        `UPDATE target_product SET min_price = 1, max_price = 100
          WHERE target_data = ? AND task_id = (SELECT MIN(id) FROM task WHERE target_kind = 'tcins' AND flow_key = 'watchdog')`,
        [SKU_B],
      );
      const report = buildInstance(open.db, desiredInstance(), options());
      expect(report.checkout.changed).toEqual([
        { profile: "alice - 1", added: [], removed: [], qty: [], other: ["min/max price reset"] },
      ]);
      expect(
        open.db.get(
          "SELECT COUNT(*) AS n FROM target_product WHERE min_price IS NOT NULL OR max_price IS NOT NULL",
        ),
      ).toEqual({ n: 0 });
    });
  });

  it("warns when the checkout tasks would go to a proxy group with no proxies", async () => {
    const withEmptyGroup = async () => {
      const { db } = await cleanBackup();
      db.run(
        "INSERT INTO proxy_group (id, created_at, name, order_index) VALUES (2, NULL, 'Resi 2', 3)",
      );
      return { db, bytes: db.bytes() };
    };
    const { report, db } = await build(
      undefined,
      { tasks: { ...TASKS, checkoutProxyGroupId: 2 } },
      withEmptyGroup,
    );
    expect(report.warnings).toEqual([
      'Proxy group "Resi 2" has no proxies, so the checkout tasks in "Target" have none to run on.',
    ]);
    // Put there all the same -- it's the operator's call -- just not pinned to a proxy.
    expect(
      db.all(
        `SELECT DISTINCT b.proxy_group_id, b.proxy_id FROM task t JOIN browser b ON b.id = t.browser_id
          WHERE t.flow_key = 'checkout'`,
      ),
    ).toEqual([{ proxy_group_id: 2, proxy_id: null }]);
  });

  it("says it once for both groups when the Miscellaneous line runs on the same empty proxies", async () => {
    const withEmptyGroup = async () => {
      const { db } = await cleanBackup();
      db.run(
        "INSERT INTO proxy_group (id, created_at, name, order_index) VALUES (2, NULL, 'Resi 2', 3)",
      );
      return { db, bytes: db.bytes() };
    };
    const { report, db } = await build(
      profiles((list) => (list[0].skus = [SKU_A, SKU_B, SKU_M])),
      {
        sections: { ...ALL_SECTIONS, misc: true },
        tasks: { ...TASKS, checkoutProxyGroupId: 2 },
      },
      withEmptyGroup,
    );
    expect(report.warnings).toEqual([
      'Proxy group "Resi 2" has no proxies, so the checkout tasks in "Target" and "Target - Miscellaneous" have none to run on.',
    ]);
    expect(
      db.get(
        `SELECT b.proxy_group_id, b.proxy_id FROM task t JOIN browser b ON b.id = t.browser_id
           JOIN task_group g ON g.id = t.task_group_id
          WHERE g.name = 'Target - Miscellaneous' AND t.flow_key = 'checkout'`,
      ),
    ).toEqual({ proxy_group_id: 2, proxy_id: null });
  });

  it("gives a profile that picked nothing no checkout task, but keeps the profile", async () => {
    const { report, db } = await build(profiles((list) => (list[2].skus = [])));
    expect(report.checkout.noProducts).toEqual(["bob - 1"]);
    expect(report.checkout.removed).toEqual([{ profile: "bob - 1", skus: 1 }]);
    expect(db.get("SELECT 1 FROM task WHERE id = 7")).toBeNull();
    expect(report.profiles.deactivated).toEqual([
      { name: "bob - 1", owner: "bob", why: "picked no products" },
    ]);
    // Still one of this instance's: profile and login stay, ready for the next drop.
    expect(db.get("SELECT 1 AS kept FROM profile WHERE id = 3")).toEqual({ kept: 1 });
    expect(report.accounts.removed).toBe(0);
  });

  it("splits watchdogs at 30 products, two per list, each new one on a fresh device", async () => {
    const skus = Array.from({ length: 35 }, (_, i) => String(91000000 + i));
    const list = profiles((all) => (all[0].skus = skus));
    const { db, report } = await build(list);
    expect(report.watchdogs.after.map((w) => [w.interval, w.skus.length])).toEqual([
      [3333, 30],
      [4444, 30],
      [3333, 7],
      [4444, 7],
    ]);
    // 35 of the new ones plus A and B, which the other two profiles still run.
    expect(new Set(report.watchdogs.after.flatMap((w) => w.skus)).size).toBe(37);
    expect(report.watchdogs.remote).toEqual({ before: 1, after: 1 });

    const devices = db
      .all<{ generic_data: string; state: string }>(
        "SELECT generic_data, state FROM task WHERE flow_key = 'watchdog' AND target_kind = 'tcins'",
      )
      .map((t) => {
        const generic = JSON.parse(t.generic_data).ios_device_data.device_id;
        expect(JSON.parse(t.state).ios_device_data.device_id).toBe(generic);
        return generic;
      });
    expect(devices).toHaveLength(4);
    expect(new Set(devices).size).toBe(4);
  });

  it("takes the 5555 watchdog out of a list set up with three, keeping the other two", async () => {
    const { db, report } = await build(undefined, {}, fixtureBackup);
    expect(report.watchdogs.before.map((w) => w.interval)).toEqual([3333, 4444, 5555]);
    expect(report.watchdogs.after.map((w) => w.interval)).toEqual([3333, 4444]);
    // The same two rows, where they were: only the 5555 one (task 4) is gone.
    expect(
      db.all(
        "SELECT id, options FROM task WHERE flow_key = 'watchdog' AND target_kind = 'tcins' ORDER BY id",
      ),
    ).toEqual([
      { id: 2, options: '{"check_interval": 3333}' },
      { id: 3, options: '{"check_interval": 4444}' },
    ]);
  });

  it("removes surplus watchdogs, and their browsers, when the list shrinks", async () => {
    const skus = Array.from({ length: 35 }, (_, i) => String(91000000 + i));
    const { bytes } = await fixtureBackup();
    const SQL = await sqljs();
    const grown = openBackup(SQL, bytes);
    buildInstance(grown.db, desiredInstance(profiles((all) => (all[0].skus = skus))), options());
    const bigger = backupBytes(grown);

    const shrunk = openBackup(SQL, bigger);
    const report = buildInstance(shrunk.db, desiredInstance(), options());
    expect(report.watchdogs.before).toHaveLength(4);
    expect(report.watchdogs.after).toHaveLength(2);
    expect(
      shrunk.db.get(
        "SELECT COUNT(*) AS n FROM task WHERE flow_key = 'watchdog' AND target_kind = 'tcins'",
      ),
    ).toEqual({ n: 2 });
    expect(
      shrunk.db.get(
        "SELECT COUNT(*) AS n FROM browser WHERE id NOT IN (SELECT browser_id FROM task UNION SELECT browser_id FROM harvester)",
      ),
    ).toEqual({ n: 0 });
  });

  describe.each([
    { shikari: "with drag-and-drop order", fixture: cleanBackup, byId: false },
    { shikari: "from before it, listed by id", fixture: legacy(cleanBackup), byId: true },
  ])("the Target group's order, Shikari $shikari", ({ fixture, byId }) => {
    /**
     * A drop that editing in place alone would scatter: alice gets a third profile, bob a
     * second under another name, a new member arrives, and alice - 1 runs past 30 products so
     * a second list of watchdogs is made. Every new task goes in below bob's.
     */
    const scattering = () =>
      profiles((all) => {
        const [alice, , bob] = all;
        all.push(
          {
            ...structuredClone(alice),
            key: "vault-alice-3",
            name: "alice - 3",
            email: "alice3@example.com",
            skus: [SKU_A],
          },
          {
            ...structuredClone(bob),
            key: "vault-bob-zed",
            name: "zed - 1",
            email: "zed1@example.com",
          },
          {
            ...structuredClone(bob),
            key: "vault-carol-1",
            ownerId: "999900000000000503",
            ownerName: "carol",
            name: "carol - 1",
            email: "carol1@example.com",
            skus: [SKU_A],
          },
        );
        alice.skus = [SKU_A, SKU_B, ...Array.from({ length: 33 }, (_, i) => String(91000000 + i))];
      });

    /** How Shikari lists a group: by each task's place in it, or by id before tasks had one. */
    const listed = byId ? "t.id" : "t.order_index, t.id";

    /** The "Target" group's Target tasks in the order Shikari lists them. */
    const layout = (db: ShikariDb) =>
      db
        .all<{
          id: number;
          flow_key: string;
          target_kind: string;
          options: string;
          name: string | null;
        }>(
          `SELECT t.id, t.flow_key, t.target_kind, t.options, p.name
             FROM task t LEFT JOIN profile p ON p.id = t.profile_id
            WHERE t.task_group_id = 1 AND t.website_id = 5 ORDER BY ${listed}`,
        )
        .map((t) => ({
          id: t.id,
          what:
            t.flow_key !== "watchdog"
              ? t.name
              : t.target_kind === "remote"
                ? "remote watchdog"
                : `watchdog ${JSON.parse(t.options).check_interval}`,
        }));

    const IN_ORDER = [
      "remote watchdog",
      "watchdog 3333",
      "watchdog 4444",
      "watchdog 3333",
      "watchdog 4444",
      "alice - 1",
      "alice - 2",
      "alice - 3",
      // bob's second profile is under another name, and still beside his first.
      "bob - 1",
      "zed - 1",
      "carol - 1",
    ];

    const productsOf = (db: ShikariDb, taskId: number) =>
      db
        .all<{ target_data: string }>(
          "SELECT target_data FROM target_product WHERE task_id = ? ORDER BY id",
          [taskId],
        )
        .map((p) => p.target_data);

    it("puts the watchdogs at the top, then each member's checkout tasks together", async () => {
      const list = scattering();
      const { db, report, open } = await build(list, {}, fixture);
      const tasks = layout(db);
      expect(tasks.map((t) => t.what)).toEqual(IN_ORDER);
      // Each on a place of its own, new ones too: two on one would leave the order to Shikari.
      if (!byId) {
        expect(
          db.get(
            "SELECT COUNT(DISTINCT order_index) = COUNT(*) AS apart FROM task WHERE task_group_id = 1",
          ),
        ).toEqual({ apart: 1 });
      }

      // Every task took its products with it: each watchdog watches its own list...
      expect(
        tasks.filter((t) => t.what?.startsWith("watchdog")).map((t) => productsOf(db, t.id)),
      ).toEqual(report.watchdogs.after.map((w) => w.skus));
      // ...and each checkout task what its profile picked.
      for (const d of list) {
        expect(productsOf(db, tasks.find((t) => t.what === d.name)!.id)).toEqual(d.skus);
      }
      expect(
        db.get(
          "SELECT COUNT(*) AS n FROM target_product WHERE task_id NOT IN (SELECT id FROM task)",
        ),
      ).toEqual({ n: 0 });
      // alice - 1's is the same task, further down: its browser and preload state came along.
      // Its id did too, unless the ids are what Shikari lists by.
      expect(
        db.get(
          "SELECT t.id, t.browser_id, t.preloaded FROM task t JOIN profile p ON p.id = t.profile_id WHERE p.name = 'alice - 1'",
        ),
      ).toEqual({ id: byId ? 7 : 5, browser_id: 6, preloaded: 1 });

      // The next export with the same picks finds it in order, and changes nothing at all.
      const again = openBackup(await sqljs(), backupBytes(open));
      const baseline = tableHashes(again.db);
      buildInstance(again.db, desiredInstance(list), options());
      expect(touched(diffTables(baseline, tableHashes(again.db)))).toEqual({});
    });

    it("leaves another site's task in the group where it is", async () => {
      const { bytes } = await fixture();
      const open = openBackup(await sqljs(), bytes);
      // Walmart's, parked in "Target" at the id and place the 5555 watchdog left free.
      open.db.run(
        "INSERT INTO browser (id, created_at, proxy_group_id, proxy_id, fingerprint_name, cookie_jar_id) VALUES (90, NULL, 1, NULL, 'x.json', NULL)",
      );
      open.db.run(
        `INSERT INTO task (id, created_at, task_group_id, running, preloaded, type, website_id, profile_id, generic_data, browser_id, flow_key, options, state, target_kind${byId ? "" : ", order_index"})
         VALUES (4, NULL, 1, 0, 0, 'Draw Joiner', 3, NULL, '{}', 90, 'draw_joiner', '{}', '{}', 'pid'${byId ? "" : ", 4"})`,
      );
      const walmart = open.db.get("SELECT * FROM task WHERE id = 4");
      buildInstance(open.db, desiredInstance(scattering()), options());
      expect(open.db.get("SELECT * FROM task WHERE id = 4")).toEqual(walmart);
      // Target's own are in order around it.
      expect(layout(open.db).map((t) => t.what)).toEqual(IN_ORDER);
    });

    it("doesn't blame itself for a broken reference a task it moved came in with", async () => {
      const { bytes } = await fixture();
      const open = openBackup(await sqljs(), bytes);
      // bob - 1's task points at a captcha service that is long gone: Shikari's doing.
      open.db.run("UPDATE task SET captcha_service_id = 999 WHERE id = 7");
      buildInstance(open.db, desiredInstance(scattering()), options());
      // It moved down the list, and its broken reference went with it -- nothing new.
      expect(
        open.db.get(
          "SELECT t.id, t.captcha_service_id FROM task t JOIN profile p ON p.id = t.profile_id WHERE p.name = 'bob - 1'",
        ),
      ).toEqual({ id: byId ? 10 : 7, captcha_service_id: 999 });
    });

    it("makes the wipes in member order too", async () => {
      const list = scattering();
      for (const d of list) {
        if (["bob - 1", "carol - 1", "zed - 1"].includes(d.name)) d.pending = { fields: ["card"] };
      }
      const { db, open } = await build(list, {}, fixture);
      const wipes = (on: ShikariDb) =>
        on
          .all<{ name: string }>(
            `SELECT p.name FROM task t JOIN profile p ON p.id = t.profile_id
               JOIN task_group g ON g.id = t.task_group_id
              WHERE g.name = 'Target - Profile Updates' ORDER BY ${listed}`,
          )
          .map((t) => t.name);
      // alice - 3 is new to the backup, so it has one too.
      expect(wipes(db)).toEqual(["alice - 3", "bob - 1", "zed - 1", "carol - 1"]);

      // Kept ones and new ones read in member order together: zed - 1's change is confirmed and
      // the rest still wait, and Shikari has run bob - 1's and carol - 1's wipes but not the others.
      const again = openBackup(await sqljs(), backupBytes(open));
      again.db.run(
        `UPDATE task SET updated_at = '2026-10-06 09:00:00.000000'
          WHERE flow_key = 'wipe_account'
            AND profile_id IN (SELECT id FROM profile WHERE name IN ('bob - 1', 'carol - 1'))`,
      );
      const report = buildInstance(
        again.db,
        desiredInstance(list.map((d) => (d.name === "zed - 1" ? { ...d, pending: null } : d))),
        options(),
      );
      expect(report.wipes).toMatchObject({
        added: [{ name: "bob - 1" }, { name: "carol - 1" }],
        kept: [{ name: "alice - 3" }, { name: "zed - 1" }],
        removed: 2,
      });
      expect(wipes(again.db)).toEqual(["alice - 3", "bob - 1", "zed - 1", "carol - 1"]);
    });

    it("takes a checkout task moved in from another group to its member's place", async () => {
      const { db } = await build(
        undefined,
        {},
        byId ? legacy(mainInstanceBackup) : mainInstanceBackup,
      );
      // alice - 2's came in from "NO IMAP".
      expect(layout(db).map((t) => t.what)).toEqual([
        "remote watchdog",
        "watchdog 3333",
        "watchdog 4444",
        "alice - 1",
        "alice - 2",
        "bob - 1",
      ]);
    });
  });

  describe("a group with drag-and-drop order", () => {
    const listed = (db: ShikariDb) =>
      db
        .all<{ id: number; place: number }>(
          "SELECT id, order_index AS place FROM task WHERE task_group_id = 1 ORDER BY order_index, id",
        )
        .map((t) => [t.id, t.place]);

    it("lays out again a group rearranged by hand, moving tasks by their places alone", async () => {
      const { bytes } = await cleanBackup();
      const open = openBackup(await sqljs(), bytes);
      // Dragged in Shikari: bob - 1's task to the top, and the 3333 watchdog to the bottom.
      open.db.run("UPDATE task SET order_index = 0 WHERE id = 7");
      open.db.run("UPDATE task SET order_index = 8 WHERE id = 2");
      const before = tableHashes(open.db);
      buildInstance(open.db, desiredInstance(), options());
      // Back in order, on the places the group already had: each task keeps its id.
      expect(listed(open.db)).toEqual([
        [1, 0],
        [2, 1],
        [3, 3],
        [5, 5],
        [6, 6],
        [7, 8],
      ]);
      expect(touched(diffTables(before, tableHashes(open.db)))).toEqual({
        task: { added: 0, removed: 0, changed: 3 },
      });
    });

    it("brings a task in from another group at the bottom, whatever its place there", async () => {
      const { bytes } = await mainInstanceBackup();
      const open = openBackup(await sqljs(), bytes);
      // alice - 2's, first in "NO IMAP".
      open.db.run("UPDATE task SET order_index = 0 WHERE id = 6");
      buildInstance(open.db, desiredInstance(), options());
      // In below bob - 1's, then up beside alice - 1's: only the two from there down move.
      expect(listed(open.db)).toEqual([
        [1, 1],
        [2, 2],
        [3, 3],
        [5, 5],
        [6, 7],
        [7, 8],
      ]);
    });

    it("never leaves two tasks on one place", async () => {
      const { bytes } = await cleanBackup();
      const open = openBackup(await sqljs(), bytes);
      open.db.run("UPDATE task SET order_index = 3 WHERE task_group_id = 1");
      buildInstance(open.db, desiredInstance(), options());
      expect(listed(open.db)).toEqual([
        [1, 3],
        [2, 4],
        [3, 5],
        [5, 6],
        [6, 7],
        [7, 8],
      ]);
    });
  });

  it("swaps a proxy list position by position, re-pinning browsers whose proxy went away", async () => {
    const replacement = Array.from({ length: 2 }, (_, i) => ({
      host: "new-resi.example.net",
      port: 9000 + i,
      username: `n${i}`,
      password: `p${i}`,
    }));
    const { db, report, diff } = await build(undefined, {
      proxyLists: [{ groupId: 1, proxies: replacement }],
    });
    // Bob's browser was pinned to the third.
    expect(report.proxies).toEqual([
      { group: "Resi", before: 6, after: 2, changed: 6, browsersMoved: 1 },
    ]);
    // Ids 5 and 6 kept, rewritten; 7-10 gone.
    expect(db.all("SELECT id, port FROM proxy WHERE proxy_group_id = 1 ORDER BY id")).toEqual([
      { id: 5, port: 9000 },
      { id: 6, port: 9001 },
    ]);
    // Every browser in the group points at a proxy that exists.
    expect(
      db.get(
        "SELECT COUNT(*) AS n FROM browser WHERE proxy_group_id = 1 AND proxy_id NOT IN (SELECT id FROM proxy WHERE proxy_group_id = 1)",
      ),
    ).toEqual({ n: 0 });
    expect(changesIn(diff, "proxy")).toEqual({ added: 0, removed: 4, changed: 2 });
  });

  it("copies the backup's own Wipe Account task for each pending change, and clears old ones", async () => {
    const { db, report } = await build(
      profiles((list) => {
        list[1].pending = { fields: ["card"] };
        list[2].pending = { fields: ["shipLine1"] };
      }),
      {},
      fixtureBackup,
    );
    // Alice - 1's hand-made one is the template, and then goes: her change was long ago.
    expect(report.wipes).toMatchObject({ template: "copied", removed: 1, kept: [] });
    expect(report.wipes.added).toMatchObject([
      { name: "alice - 2", fields: ["unconfirmed: card"] },
      { name: "bob - 1", fields: ["unconfirmed: shipLine1"] },
    ]);
    const wipes = db.all<Record<string, unknown>>(
      `SELECT t.type, t.flow_key, t.options, p.name, g.name AS grp, t.imap_account_id
         FROM task t JOIN profile p ON p.id = t.profile_id JOIN task_group g ON g.id = t.task_group_id
        WHERE t.flow_key = 'wipe_account' ORDER BY p.name`,
    );
    expect(wipes).toEqual([
      {
        type: "Wipe Account",
        flow_key: "wipe_account",
        options: '{"login_method": "password"}',
        name: "alice - 2",
        grp: "Target - Profile Updates",
        imap_account_id: 1,
      },
      {
        type: "Wipe Account",
        flow_key: "wipe_account",
        options: '{"login_method": "password"}',
        name: "bob - 1",
        grp: "Target - Profile Updates",
        imap_account_id: null,
      },
    ]);

    // The next export, with alice's change confirmed and bob's still waiting: Shikari hasn't
    // run either wipe, so both stay exactly as they were, and nobody gets a second one.
    const bobStillWaiting = () =>
      desiredInstance(profiles((list) => (list[2].pending = { fields: ["shipLine1"] })));
    const before = db.all("SELECT * FROM task WHERE flow_key = 'wipe_account' ORDER BY id");
    const again = buildInstance(db, bobStillWaiting(), options());
    expect(again.wipes).toEqual({
      added: [],
      kept: [
        { name: "alice - 2", owner: "alice" },
        { name: "bob - 1", owner: "bob", fields: ["unconfirmed: shipLine1"] },
      ],
      removed: 0,
      template: null,
    });
    expect(db.all("SELECT * FROM task WHERE flow_key = 'wipe_account' ORDER BY id")).toEqual(
      before,
    );

    // Once Shikari has had them -- run, or only started: it stamps the task either way -- they
    // go, and the change still unconfirmed gets a new one, copied from last time's.
    db.run(
      "UPDATE task SET updated_at = '2026-10-06 09:00:00.000000' WHERE flow_key = 'wipe_account'",
    );
    const run = buildInstance(db, bobStillWaiting(), options());
    expect(run.wipes).toMatchObject({
      template: "copied",
      removed: 2,
      kept: [],
      added: [{ name: "bob - 1" }],
    });
  });

  it("keeps a wipe nobody has run only for a profile still on this instance", async () => {
    const { db } = await build(
      profiles((list) => {
        list[1].pending = { fields: ["card"] };
        list[2].pending = { fields: ["card"] };
      }),
    );
    // alice - 2 moved to another instance: her wipe goes with her, run or not.
    const again = buildInstance(
      db,
      desiredInstance(
        profiles((list) => {
          list.splice(1, 1);
          list[1].pending = { fields: ["card"] };
        }),
        { "alice - 2": "member" },
      ),
      options(),
    );
    expect(again.wipes).toMatchObject({ added: [], kept: [{ name: "bob - 1" }], removed: 1 });
    expect(
      db.all<{ name: string }>(
        `SELECT p.name FROM task t JOIN profile p ON p.id = t.profile_id WHERE t.flow_key = 'wipe_account'`,
      ),
    ).toEqual([{ name: "bob - 1" }]);
  });

  it("builds wipes in Shikari's own shape when the backup has none to copy", async () => {
    const { db, report } = await build(
      profiles((list) => (list[0].pending = { fields: ["card"] })),
    );
    expect(report.wipes).toMatchObject({ template: "built-in", added: [{ name: "alice - 1" }] });
    expect(report.warnings).toEqual([]);
    expect(
      db.get(
        `SELECT t.type, t.flow_key, t.target_kind, t.options, t.generic_data, t.state, t.imap_account_id,
                b.proxy_group_id, b.proxy_id
           FROM task t JOIN browser b ON b.id = t.browser_id WHERE t.flow_key = 'wipe_account'`,
      ),
    ).toEqual({
      type: "Wipe Account",
      flow_key: "wipe_account",
      target_kind: null,
      options: "{}",
      generic_data: "{}",
      state: "{}",
      imap_account_id: null,
      proxy_group_id: 1,
      proxy_id: null,
    });
  });

  it("leaves every section that is switched off alone", async () => {
    const { diff } = await build(
      profiles((list) => {
        list[0].password = "changed";
        list[0].card.cvv = "000";
        list[2].skus = [SKU_A];
      }),
      {
        sections: {
          profiles: false,
          accounts: false,
          imap: false,
          proxies: false,
          tasks: false,
          // Nothing without the tasks section, ticked or not.
          misc: true,
          wipes: false,
          raffles: false,
        },
      },
      withMiscGroup(fixtureBackup),
    );
    // Not even the clean-up: that is each section's own.
    expect(touched(diff)).toEqual({});
  });

  it("never touches the tables no export has any business changing", async () => {
    const carol = { ...vaultProfiles()[2], key: "c", name: "carol - 1", email: "c@example.com" };
    const { diff } = await build(
      [...vaultProfiles().slice(1), carol],
      {
        proxyLists: [
          { groupId: 0, proxies: [{ host: "1.2.3.4", port: 1, username: null, password: null }] },
        ],
      },
      fixtureBackup,
    );
    expect(forbiddenChanges(diff)).toEqual([]);
    expect(changesIn(diff, "harvester")).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it("refuses a backup that is missing something it needs, before changing anything", async () => {
    const { bytes } = await fixtureBackup();
    const SQL = await sqljs();
    const open = openBackup(SQL, bytes);
    open.db.run("ALTER TABLE task DROP COLUMN flow_key");
    expect(() => buildInstance(open.db, desiredInstance(), options())).toThrow(BuildError);
  });

  it("round-trips a WAL-mode backup and hands it back in WAL mode", async () => {
    const { bytes } = await fixtureBackup();
    const wal = new Uint8Array(bytes);
    wal[18] = 2;
    wal[19] = 2;
    const SQL = await sqljs();
    const open = openBackup(SQL, wal);
    expect(open.wal).toBe(true);
    buildInstance(
      open.db,
      desiredInstance(profiles((list) => (list[0].password = "x"))),
      options(),
    );
    const out = backupBytes(open);
    expect([out[18], out[19]]).toEqual([2, 2]);
    // And the input was never modified.
    expect([wal[18], wal[19]]).toEqual([2, 2]);
    const reread: ShikariDb = openBackup(await sqljs(), out).db;
    expect(
      reread.get("SELECT password FROM account WHERE username = 'alice1@example.com'"),
    ).toEqual({ password: "x" });
  });
});

/**
 * The Miscellaneous line's picks, on an instance set to run the line: run from "Target -
 * Miscellaneous" by the rules "Target" is built by -- a checkout task for each profile that
 * picked from the line, holding only those picks, under watchdogs of the group's own -- and on
 * the same proxy groups as "Target".
 */
describe.each([
  { shikari: "with drag-and-drop order", fixture: cleanBackup, byId: false },
  { shikari: "from before it, listed by id", fixture: legacy(cleanBackup), byId: true },
])("the Miscellaneous line's own group, Shikari $shikari", ({ fixture, byId }) => {
  /** How Shikari lists a group: by each task's place in it, or by id before tasks had one. */
  const listed = byId ? "t.id" : "t.order_index, t.id";

  /** A group's tasks in the order Shikari lists them, and what each one runs. */
  const layout = (db: ShikariDb, group: string) =>
    db
      .all<{
        id: number;
        flow_key: string;
        target_kind: string;
        options: string;
        name: string | null;
      }>(
        `SELECT t.id, t.flow_key, t.target_kind, t.options, p.name
           FROM task t JOIN task_group g ON g.id = t.task_group_id
           LEFT JOIN profile p ON p.id = t.profile_id
          WHERE g.name = ? ORDER BY ${listed}`,
        [group],
      )
      .map((t) => {
        const skus = db
          .all<{ target_data: string }>(
            "SELECT target_data FROM target_product WHERE task_id = ? ORDER BY id",
            [t.id],
          )
          .map((p) => p.target_data)
          .join(" ");
        if (t.flow_key !== "watchdog") return `${t.name}: ${skus}`;
        if (t.target_kind === "remote") return "remote watchdog";
        return `watchdog ${JSON.parse(t.options).check_interval}: ${skus}`;
      });

  /** The instance's Miscellaneous box ticked. */
  const runsLine: Partial<BuildOptions> = { sections: { ...ALL_SECTIONS, misc: true } };

  /** alice - 1 and bob - 1 pick Product M as well as what they run already. */
  const picked = () =>
    profiles((all) => {
      all[0].skus = [SKU_A, SKU_B, SKU_M];
      all[2].skus = [SKU_B, SKU_M];
    });

  it("runs the line's picks from a group of their own, under watchdogs of its own", async () => {
    const { db, report, open } = await build(picked(), runsLine, fixture);
    expect(report.misc).toEqual({
      name: "Target - Miscellaneous",
      runs: true,
      created: true,
      checkout: {
        added: [
          { profile: "alice - 1", skus: 1 },
          { profile: "bob - 1", skus: 1 },
        ],
        removed: [],
        changed: [],
        unchanged: 0,
        untouched: [],
      },
      watchdogs: {
        before: [],
        after: [
          { interval: 3333, skus: [SKU_M] },
          { interval: 4444, skus: [SKU_M] },
        ],
        remote: { before: 0, after: 1 },
      },
    });
    // Laid out like "Target": the watchdogs at the top, then each member's checkout tasks.
    expect(layout(db, "Target - Miscellaneous")).toEqual([
      "remote watchdog",
      `watchdog 3333: ${SKU_M}`,
      `watchdog 4444: ${SKU_M}`,
      `alice - 1: ${SKU_M}`,
      `bob - 1: ${SKU_M}`,
    ]);
    // "Target" runs the rest exactly as it did.
    expect(layout(db, "Target")).toEqual([
      "remote watchdog",
      `watchdog 3333: ${SKU_A} ${SKU_B}`,
      `watchdog 4444: ${SKU_A} ${SKU_B}`,
      `alice - 1: ${SKU_A} ${SKU_B}`,
      `alice - 2: ${SKU_A}`,
      `bob - 1: ${SKU_B}`,
    ]);
    expect(report.checkout).toMatchObject({ added: [], changed: [], removed: [], unchanged: 3 });
    expect(report.profiles).toMatchObject({ activated: [], updated: [], unchanged: 3 });

    // Set up as "Target"'s are, on its proxy groups: the profile's own mailbox and qty, on the
    // checkout proxies, pinned; the watchdogs on the watchdog proxies, each on a new device.
    const checkouts = db.all<Record<string, unknown>>(
      `SELECT p.name, t.imap_account_id, t.preloaded, b.proxy_group_id, b.proxy_id,
              (SELECT qty FROM target_product WHERE task_id = t.id) AS qty
         FROM task t JOIN task_group g ON g.id = t.task_group_id
         JOIN profile p ON p.id = t.profile_id JOIN browser b ON b.id = t.browser_id
        WHERE g.name = 'Target - Miscellaneous' ORDER BY p.name`,
    );
    expect(checkouts).toMatchObject([
      { name: "alice - 1", imap_account_id: 1, preloaded: 0, proxy_group_id: 1, qty: 2 },
      { name: "bob - 1", imap_account_id: null, preloaded: 0, proxy_group_id: 1, qty: 2 },
    ]);
    expect(checkouts.every((c) => c.proxy_id !== null)).toBe(true);
    const watchdogs = db.all<{ target_kind: string; proxy_group_id: number | null }>(
      `SELECT t.target_kind, b.proxy_group_id
         FROM task t JOIN task_group g ON g.id = t.task_group_id JOIN browser b ON b.id = t.browser_id
        WHERE g.name = 'Target - Miscellaneous' AND t.flow_key = 'watchdog' ORDER BY t.target_kind`,
    );
    expect(watchdogs.map((w) => [w.target_kind, w.proxy_group_id])).toEqual([
      ["remote", null],
      ["tcins", 0],
      ["tcins", 0],
    ]);
    const devices = db
      .all<{ data: string }>("SELECT generic_data AS data FROM task WHERE flow_key = 'watchdog'")
      .map((w) => JSON.parse(w.data).ios_device_data.device_id);
    expect(new Set(devices).size).toBe(devices.length);
    expect(db.get("SELECT color FROM task_group WHERE name = 'Target - Miscellaneous'")).toEqual({
      color: "#039BE5",
    });

    // The next export with the same picks finds both groups as they should be.
    const again = openBackup(await sqljs(), backupBytes(open));
    const baseline = tableHashes(again.db);
    buildInstance(again.db, desiredInstance(picked(), {}, true), options(runsLine));
    expect(touched(diffTables(baseline, tableHashes(again.db)))).toEqual({});
  });

  it("moves a profile's task in, browser and all, when the line is all it picks", async () => {
    const { db, report } = await build(
      profiles((all) => (all[2].skus = [SKU_M])),
      runsLine,
      fixture,
    );
    expect(report.misc?.checkout).toMatchObject({
      added: [],
      changed: [
        {
          profile: "bob - 1",
          added: [SKU_M],
          removed: [SKU_B],
          qty: [],
          // On the proxies it had in "Target": the two groups share them.
          other: ['moved in from "Target"'],
        },
      ],
    });
    // Out of "Target" without coming off: its browser and preload state came along.
    expect(report.checkout).toMatchObject({ removed: [], noProducts: [], unchanged: 2 });
    expect(
      db.get(
        `SELECT g.name, t.browser_id, t.preloaded FROM task t
           JOIN task_group g ON g.id = t.task_group_id JOIN profile p ON p.id = t.profile_id
          WHERE p.name = 'bob - 1'`,
      ),
    ).toEqual({ name: "Target - Miscellaneous", browser_id: 8, preloaded: 1 });
    // Running before and after, so neither activated nor deactivated.
    expect(report.profiles).toMatchObject({ activated: [], deactivated: [], unchanged: 3 });
    expect(report.watchdogs.after).toEqual(
      [3333, 4444].map((interval) => ({ interval, skus: [SKU_A, SKU_B] })),
    );
  });

  /** What the group reports once a drop of the line built it and the next export empties it. */
  const emptied = (runs: boolean) => ({
    name: "Target - Miscellaneous",
    runs,
    created: false,
    checkout: {
      added: [],
      // Only their tasks for the line: the ones in "Target" stay.
      removed: [
        { profile: "alice - 1", skus: 1 },
        { profile: "bob - 1", skus: 1 },
      ],
      changed: [],
      unchanged: 0,
      untouched: [],
    },
    watchdogs: {
      before: [
        { interval: 3333, skus: [SKU_M] },
        { interval: 4444, skus: [SKU_M] },
      ],
      after: [],
      remote: { before: 1, after: 0 },
    },
  });

  it.each([
    { when: "once nothing in the line is picked", runs: true },
    { when: "once the instance stops running the line", runs: false },
  ])("empties the group $when, and keeps it for the next drop", async ({ runs }) => {
    const { open } = await build(picked(), runsLine, fixture);
    const next = openBackup(await sqljs(), backupBytes(open));
    const report = buildInstance(
      next.db,
      desiredInstance(undefined, {}, runs),
      options({ sections: { ...ALL_SECTIONS, misc: runs } }),
    );
    expect(report.misc).toEqual(emptied(runs));
    expect(report.checkout).toMatchObject({ removed: [], unchanged: 3 });
    expect(layout(next.db, "Target - Miscellaneous")).toEqual([]);
    expect(
      next.db.get("SELECT 1 AS kept FROM task_group WHERE name = 'Target - Miscellaneous'"),
    ).toEqual({ kept: 1 });
    expect(report.groupsRemoved.task).toEqual([]);
    // Their browsers went with them.
    expect(
      next.db.get(
        "SELECT COUNT(*) AS n FROM browser WHERE id NOT IN (SELECT browser_id FROM task UNION SELECT browser_id FROM harvester)",
      ),
    ).toEqual({ n: 0 });
  });

  it("makes no group for a drop with nothing from the line", async () => {
    const { db, report } = await build(undefined, runsLine, fixture);
    expect(report.misc).toBeNull();
    expect(db.get("SELECT 1 FROM task_group WHERE name = 'Target - Miscellaneous'")).toBeNull();
  });
});

/**
 * "Target - Miscellaneous" as an earlier export left it (withMiscGroup): its checkout tasks on
 * "ISP - All", a proxy group of their own back then. The first export with the instance's
 * Miscellaneous box ticked takes it over, onto "Target"'s proxies; one without empties it.
 */
describe("an earlier export's Miscellaneous group", () => {
  const withMisc = withMiscGroup(cleanBackup);
  const runsLine: Partial<BuildOptions> = { sections: { ...ALL_SECTIONS, misc: true } };

  /** Every task in the group, as stored, with its products and its browser. */
  const group = (db: ShikariDb) =>
    db.all(
      `SELECT t.*, b.proxy_group_id, b.proxy_id, b.fingerprint_name,
              (SELECT group_concat(p.target_data || ':' || IFNULL(p.qty, '-'), ' ')
                 FROM target_product p WHERE p.task_id = t.id) AS products
         FROM task t JOIN task_group g ON g.id = t.task_group_id
         JOIN browser b ON b.id = t.browser_id
        WHERE g.name = 'Target - Miscellaneous' ORDER BY t.id`,
    );
  const groupOf = (db: ShikariDb, profileId: number) =>
    db.all(
      `SELECT g.name FROM task t JOIN task_group g ON g.id = t.task_group_id
        WHERE t.profile_id = ? ORDER BY g.name`,
      [profileId],
    );
  const orphanBrowsers = (db: ShikariDb) =>
    db.get(
      "SELECT COUNT(*) AS n FROM browser WHERE id NOT IN (SELECT browser_id FROM task UNION SELECT browser_id FROM harvester)",
    );

  it("is emptied on an instance that doesn't run the line, and kept", async () => {
    const { db, report } = await build(undefined, {}, withMisc);
    expect(report.misc).toEqual({
      name: "Target - Miscellaneous",
      runs: false,
      created: false,
      checkout: {
        added: [],
        removed: [
          { profile: "alice - 1", skus: 1 },
          { profile: "bob - 1", skus: 1 },
        ],
        changed: [],
        unchanged: 0,
        untouched: [],
      },
      watchdogs: {
        before: [
          { interval: 3333, skus: [SKU_M] },
          { interval: 4444, skus: [SKU_M] },
        ],
        after: [],
        remote: { before: 1, after: 0 },
      },
    });
    expect(group(db)).toEqual([]);
    expect(
      db.get("SELECT 1 AS kept FROM task_group WHERE name = 'Target - Miscellaneous'"),
    ).toEqual({ kept: 1 });
    expect(report.groupsRemoved.task).toEqual([]);
    expect(orphanBrowsers(db)).toEqual({ n: 0 });
    // "Target" is as it was, and nobody stopped running: their tasks there have products.
    expect(report.checkout).toMatchObject({ added: [], removed: [], changed: [], unchanged: 3 });
    expect(report.profiles).toMatchObject({ activated: [], deactivated: [], unchanged: 3 });
  });

  it("gives up a profile's task in it to Target, browser and all, when that's its only one", async () => {
    const onlyMisc = async () => {
      const { db } = await withMisc();
      db.run("DELETE FROM target_product WHERE task_id = 7");
      db.run("DELETE FROM task WHERE id = 7");
      return { db, bytes: db.bytes() };
    };
    const bobs = (db: ShikariDb) =>
      db.get("SELECT id, browser_id FROM task WHERE profile_id = 3 AND flow_key = 'checkout'");
    const { db: before } = await onlyMisc();
    const { db, report } = await build(undefined, {}, onlyMisc);
    // The same task -- same browser and session -- with his pick, on Target's proxies.
    expect(report.checkout.changed).toEqual([
      {
        profile: "bob - 1",
        added: [SKU_B],
        removed: [SKU_M],
        qty: [],
        other: ['moved in from "Target - Miscellaneous"', "proxy group"],
      },
    ]);
    expect(bobs(db)).toEqual(bobs(before));
    expect(groupOf(db, 3)).toEqual([{ name: "Target" }]);
    expect(report.misc?.checkout.removed).toEqual([{ profile: "alice - 1", skus: 1 }]);
    // Running from the group before, from "Target" after: neither activated nor deactivated.
    expect(report.profiles).toMatchObject({ activated: [], deactivated: [], unchanged: 3 });
  });

  it("is taken over on an instance that runs the line: the same tasks, on Target's proxies", async () => {
    const { db: before } = await withMisc();
    const { db, report } = await build(
      profiles((all) => {
        all[0].skus = [SKU_A, SKU_B, SKU_M];
        all[2].skus = [SKU_B, SKU_M];
      }),
      runsLine,
      withMisc,
    );
    expect(report.misc).toEqual({
      name: "Target - Miscellaneous",
      runs: true,
      created: false,
      checkout: {
        added: [],
        removed: [],
        // Off "ISP - All", onto the checkout proxies "Target" runs on.
        changed: [
          { profile: "alice - 1", added: [], removed: [], qty: [], other: ["proxy group"] },
          { profile: "bob - 1", added: [], removed: [], qty: [], other: ["proxy group"] },
        ],
        unchanged: 0,
        untouched: [],
      },
      watchdogs: {
        before: [
          { interval: 3333, skus: [SKU_M] },
          { interval: 4444, skus: [SKU_M] },
        ],
        after: [
          { interval: 3333, skus: [SKU_M] },
          { interval: 4444, skus: [SKU_M] },
        ],
        remote: { before: 1, after: 1 },
      },
    });
    const ids = (db: ShikariDb) => group(db).map((t) => [t.id, t.browser_id]);
    expect(ids(db)).toEqual(ids(before));
    expect(
      db.all(
        `SELECT DISTINCT b.proxy_group_id FROM task t JOIN task_group g ON g.id = t.task_group_id
           JOIN browser b ON b.id = t.browser_id
          WHERE g.name = 'Target - Miscellaneous' AND t.flow_key = 'checkout'`,
      ),
    ).toEqual([{ proxy_group_id: TASKS.checkoutProxyGroupId }]);
    expect(report.checkout).toMatchObject({ added: [], removed: [], changed: [], unchanged: 3 });
  });

  it("loses a profile's task in it with the profile, and says so under the group", async () => {
    const { db, report } = await build(vaultProfiles().slice(0, 2), runsLine, withMisc);
    expect(db.get("SELECT 1 FROM profile WHERE id = 3")).toBeNull();
    expect(groupOf(db, 3)).toEqual([]);
    // alice - 1 picked nothing from the line this time, so hers came out too.
    expect(report.misc?.checkout.removed).toEqual([
      { profile: "alice - 1", skus: 1 },
      { profile: "bob - 1", skus: 1 },
    ]);
    // Not a wipe, and not one of the "other tasks" a removal warns about.
    expect(report.wipes.removed).toBe(0);
    expect(report.warnings).toEqual([]);
    expect(orphanBrowsers(db)).toEqual({ n: 0 });
  });

  it("is left as it is with the tasks section off, ticked or not", async () => {
    const { db: before } = await withMisc();
    const { db, report } = await build(
      undefined,
      { sections: { ...ALL_SECTIONS, tasks: false, misc: true } },
      withMisc,
    );
    expect(report.misc).toBeNull();
    expect(group(db)).toEqual(group(before));
  });

  it("is never made on an instance that doesn't run the line", async () => {
    const { db, report } = await build();
    expect(report.misc).toBeNull();
    expect(db.get("SELECT 1 FROM task_group WHERE name = 'Target - Miscellaneous'")).toBeNull();
  });
});

/**
 * The main instance's arrangement (see mainInstanceBackup): Walmart and another runner's
 * members in the same database, the Target tasks under another group name and split across
 * two groups, parked profiles in groups of their own, and a real Wipe Account template.
 */
describe("buildInstance on a main instance", () => {
  const main = (list: DesiredProfile[] = vaultProfiles(), opts: Partial<BuildOptions> = {}) =>
    build(list, opts, mainInstanceBackup);

  /** One profile row, as stored. */
  const row = (db: ShikariDb, id: number) => db.get("SELECT * FROM profile WHERE id = ?", [id]);

  it("rebuilds its Target task group in place and renames it, gathering in tasks from other groups", async () => {
    const { db, report } = await main();
    expect(report.taskGroup).toEqual({
      name: "Target",
      renamedFrom: "Target - All Products",
      created: false,
    });
    expect(db.get("SELECT name FROM task_group WHERE id = 1")).toEqual({ name: "Target" });
    // alice - 2's task is the same task -- same browser, same preload -- now in "Target".
    expect(db.get("SELECT task_group_id, browser_id, preloaded FROM task WHERE id = 6")).toEqual({
      task_group_id: 1,
      browser_id: 7,
      preloaded: 1,
    });
    expect(report.checkout.changed).toEqual([
      {
        profile: "alice - 2",
        added: [],
        removed: [],
        qty: [],
        // Its browser came out of the deleted proxy group too. It wasn't pinned, and isn't now.
        other: ['moved in from "NO IMAP"', "proxy group"],
      },
    ]);
    expect(db.get("SELECT proxy_group_id, proxy_id FROM browser WHERE id = 7")).toEqual({
      proxy_group_id: 1,
      proxy_id: null,
    });
    expect(report.checkout.added).toEqual([]);
    // Emptied by the move, and by clearing alice's old wipe: both gone.
    expect(report.groupsRemoved.task).toEqual(["Target Wipe Account", "NO IMAP"]);
  });

  it("takes a task from another group into the Miscellaneous line's when that's all it runs", async () => {
    const { db, report } = await main(
      profiles((list) => (list[1].skus = [SKU_M])),
      {
        sections: { ...ALL_SECTIONS, misc: true },
      },
    );
    // alice - 2's, from "NO IMAP": into the line's group, not "Target".
    expect(report.misc?.checkout.changed).toEqual([
      {
        profile: "alice - 2",
        added: [SKU_M],
        removed: [SKU_A],
        qty: [],
        other: ['moved in from "NO IMAP"', "proxy group"],
      },
    ]);
    // Onto the checkout proxies, where "Target"'s own tasks run too.
    expect(db.get("SELECT proxy_group_id FROM browser WHERE id = 7")).toEqual({
      proxy_group_id: TASKS.checkoutProxyGroupId,
    });
    expect(
      db.get(
        "SELECT g.name FROM task t JOIN task_group g ON g.id = t.task_group_id WHERE t.id = 6",
      ),
    ).toEqual({ name: "Target - Miscellaneous" });
    expect(report.checkout.changed).toEqual([]);
    expect(report.groupsRemoved.task).toContain("NO IMAP");
  });

  it("leaves everything that isn't Target, and Target groups kept, exactly as they were", async () => {
    const { db: before } = await mainInstanceBackup();
    const { db, report } = await main(
      profiles((list) => {
        list[0].card = { number: "4012888888881881", expMonth: 2, expYear: 2034, cvv: "222" };
      }),
    );
    // Walmart's alice - 1 shares Target alice - 1's name and email; the card change went to
    // the Target one only.
    expect(row(db, 6)).toEqual(row(before, 6));
    expect(
      db.get(
        "SELECT card_number FROM credit_card WHERE id = (SELECT credit_card_id FROM profile WHERE id = 1)",
      ),
    ).toEqual({
      card_number: "4012888888881881",
    });
    // Parked (kept this time) and other runners' profiles, and the other runner's tasks.
    expect(row(db, 7)).toEqual(row(before, 7));
    expect(row(db, 8)).toEqual(row(before, 8));
    for (const id of [20, 21, 22]) {
      expect(db.get("SELECT * FROM task WHERE id = ?", [id])).toEqual(
        before.get("SELECT * FROM task WHERE id = ?", [id]),
      );
    }
    expect(db.all("SELECT * FROM target_product WHERE task_id IN (21, 22) ORDER BY id")).toEqual(
      before.all("SELECT * FROM target_product WHERE task_id IN (21, 22) ORDER BY id"),
    );
    // Alice's Walmart login, though her Target one shares its username.
    expect(db.get("SELECT * FROM account WHERE website_id = 3")).toEqual(
      before.get("SELECT * FROM account WHERE website_id = 3"),
    );
    expect(report.profiles.kept).toEqual([
      { group: "Walmart", count: 1, why: "not Target" },
      { group: "Target - Secondary", count: 1, why: "kept by choice" },
      { group: "Crisp Target", count: 1, why: "in use" },
    ]);
  });

  it("clears another Target group when asked, and never one that isn't Target", async () => {
    const { db: before } = await mainInstanceBackup();
    const { db, report } = await main(vaultProfiles(), { removeProfileGroups: [4, 3] });
    expect(report.profiles.removed).toContainEqual({
      name: "alice - 6",
      why: "not on the site",
      group: "Target - Secondary",
    });
    expect(row(db, 7)).toBeNull();
    expect(report.groupsRemoved.profile).toContain("Target - Secondary");
    expect(report.warnings.join(" ")).toMatch(/"Walmart" isn't a Target group/);
    expect(row(db, 6)).toEqual(row(before, 6));
  });

  it("keeps another runner's logins, and every mailbox a profile here could read from", async () => {
    const { bytes } = await mainInstanceBackup();
    const open = openBackup(await sqljs(), bytes);
    for (const [id, username] of [
      [60, "crisp81@example.com"],
      [61, "Crisp81@example.com"],
    ] as const) {
      open.db.run(
        "INSERT INTO account (id, created_at, username, password, website_id, generic_data, session_data) VALUES (?, NULL, ?, 'p', 5, '{}', '{}')",
        [id, username],
      );
    }
    for (const [id, username] of [
      [60, "crisp81@example.com"],
      [61, "stale@example.com"],
    ] as const) {
      open.db.run(
        "INSERT INTO imap_account (id, created_at, imap_server, port, username, password, is_enabled) VALUES (?, NULL, 'imap.gmail.com', 993, ?, 'x', 1)",
        [id, username],
      );
    }
    const report = buildInstance(open.db, desiredInstance(), options());
    // Both of Crisp's -- which one Shikari signs in with isn't the export's to judge.
    expect(open.db.all("SELECT id FROM account WHERE id IN (60, 61) ORDER BY id")).toEqual([
      { id: 60 },
      { id: 61 },
    ]);
    expect(open.db.all("SELECT id FROM imap_account ORDER BY id")).toEqual([{ id: 1 }, { id: 60 }]);
    expect(report.imap.removed).toBe(1);
  });

  it("adds a Target profile rather than taking a Walmart one with the same name and email", async () => {
    const { bytes } = await mainInstanceBackup();
    const SQL = await sqljs();
    const open = openBackup(SQL, bytes);
    // No Target alice - 1 at all now: only Walmart's is left by that name and email.
    open.db.run("DELETE FROM target_product WHERE task_id IN (5, 9)");
    open.db.run("DELETE FROM task WHERE id IN (5, 9)");
    open.db.run("DELETE FROM profile WHERE id = 1");
    const before = row(open.db, 6);
    const report = buildInstance(open.db, desiredInstance(), options());
    expect(report.profiles.added.map((p) => p.name)).toEqual(["alice - 1"]);
    expect(row(open.db, 6)).toEqual(before);
    expect(
      open.db.get(
        "SELECT COUNT(*) AS n FROM profile WHERE name = 'alice - 1' AND profile_group_id = 1",
      ),
    ).toEqual({ n: 1 });
  });

  it("says so when a vault profile is only in another Target group being kept", async () => {
    const kept = await main([...vaultProfiles(), aliceSix()]);
    expect(kept.report.profiles.added.map((p) => p.name)).toEqual(["alice - 6"]);
    expect(kept.report.warnings.join(" ")).toMatch(/alice - 6 \(in "Target - Secondary"\)/);
    expect(kept.db.get("SELECT profile_group_id FROM profile WHERE id = 7")).toEqual({
      profile_group_id: 4,
    });

    // One in a group being cleared goes either way, so there is nothing to check.
    const cleared = await main([...vaultProfiles(), aliceSix()], { removeProfileGroups: [4] });
    expect(cleared.report.profiles.added.map((p) => p.name)).toEqual(["alice - 6"]);
    expect(cleared.report.warnings).toEqual([]);
    expect(row(cleared.db, 7)).toBeNull();
  });

  it("takes a stopped profile's task off wherever it is, and the group it leaves empty", async () => {
    const { db, report } = await main(vaultProfiles().filter((p) => p.name !== "alice - 2"));
    expect(report.profiles.deactivated).toContainEqual({
      name: "alice - 2",
      why: "switched off",
      group: "Target",
    });
    // Its task was in "NO IMAP", not "Target", and it still came off -- and the group with it.
    expect(report.checkout.removed).toContainEqual({ profile: "alice - 2", skus: 1 });
    expect(db.get("SELECT 1 FROM task WHERE id = 6")).toBeNull();
    expect(report.groupsRemoved.task).toContain("NO IMAP");
    // Target, Walmart, Secondary, Crisp: the paused group, emptied, is gone.
    expect(db.get("SELECT COUNT(*) AS n FROM profile_group")).toEqual({ n: 4 });
  });

  it("copies the real Wipe Account shape, NULLs and all, into a proxy group that exists", async () => {
    const { db, report } = await main(
      profiles((list) => (list[2].pending = { fields: ["card", "shipLine1"] })),
    );
    expect(report.wipes).toMatchObject({ template: "copied", added: [{ name: "bob - 1" }] });
    expect(
      db.get(
        `SELECT t.type, t.flow_key, t.target_kind, t.options, t.generic_data, t.state, t.imap_account_id,
                b.proxy_group_id, b.proxy_id
           FROM task t JOIN browser b ON b.id = t.browser_id JOIN task_group g ON g.id = t.task_group_id
          WHERE g.name = 'Target - Profile Updates'`,
      ),
    ).toEqual({
      type: "Wipe Account",
      flow_key: "wipe_account",
      target_kind: null,
      options: "{}",
      generic_data: "{}",
      state: "{}",
      // The template reads no mailbox, so neither does the copy.
      imap_account_id: null,
      // The template's group (28) is gone; the checkout group stands in. Unpinned, like it.
      proxy_group_id: 1,
      proxy_id: null,
    });
    // The template itself was alice's old wipe, cleared: only the new one is left.
    expect(db.get("SELECT COUNT(*) AS n FROM task WHERE flow_key = 'wipe_account'")).toEqual({
      n: 1,
    });
  });
});
