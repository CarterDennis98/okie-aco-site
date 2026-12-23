/**
 * The Shikari export's raffle-only logins: entered by account-only Draw tasks, which Shikari
 * learned on 2026-12-20 (task.account_id), against a synthetic backup on Shikari's real schema.
 *
 * The properties with something behind them:
 *   - a raffle-only login entered in raffles gets ONE account-only Draw task in their group
 *     -- its login and no profile, after its member's profiles, shaped like the backup's
 *     own account-only entries -- and an account row to sign in with; exported twice, the file
 *     is unchanged the second time;
 *   - a login's entry is kept where it has got to, and comes out once the login isn't entered
 *     here, its login with it; a login that became a profile hands its entry to the profile;
 *   - an account-only entry the export didn't make -- the operator's TEST group, signing in with
 *     a full profile's login -- is left exactly as it is, and so is the login it signs in with;
 *   - on a Shikari from before, or with nothing to sign in with, a login gets no entry, and the
 *     review says why.
 */
import { describe, expect, it } from "vitest";
import { buildInstance } from "@/lib/shikari/build";
import { diffTables, tableHashes } from "@/lib/shikari/diff";
import { openBackup, type ShikariDb } from "@/lib/shikari/sqlite";
import type {
  BuildOptions,
  DesiredProfile,
  DesiredRaffle,
  DesiredRaffleLogin,
  KnownLogin,
} from "@/lib/shikari/types";
import {
  ALL_SECTIONS,
  SKU_R,
  TASKS,
  cleanBackup,
  desiredInstance,
  seeded,
  sqljs,
  vaultProfiles,
  withAccountEntries,
  withRaffleGroup,
} from "../../../tests/shikari/fixture";

const RAFFLE_R: DesiredRaffle = { sku: SKU_R, name: "Product R" };
const GROUP = "Target Raffles 1";
/** The raffle's own group, as exports before 2026-12-23 named it: where the fixture puts logins. */
const OLD_GROUP = `Target Raffle ${SKU_R}`;
const TEST_GROUP = "TEST - Account Only Raffle";
const ALICE = "999900000000000501";
const BOB = "999900000000000502";

function options(over: Partial<BuildOptions> = {}): BuildOptions {
  return {
    sections: ALL_SECTIONS,
    removeProfileGroups: [],
    proxyLists: [],
    tasks: TASKS,
    now: new Date("2026-12-20T12:00:00.000Z"),
    random: seeded(),
    ...over,
  };
}

/** The vault's three profiles, entered as `entries` says: profile name -> raffle TCINs. */
function entered(entries: Record<string, string[]>): DesiredProfile[] {
  return vaultProfiles().map((p) => ({ ...p, raffles: entries[p.name] ?? [] }));
}

/** A raffle-only login of alice's, reading her mailbox, entered in `raffles`. */
function login(
  email: string,
  raffles: string[] = [SKU_R],
  over: Partial<DesiredRaffleLogin> = {},
): DesiredRaffleLogin {
  return {
    key: `vault-${email}`,
    ownerId: ALICE,
    ownerName: "alice",
    email,
    password: "raffle-pass",
    mailbox: {
      server: "imap.gmail.com",
      port: 993,
      username: "alice.mail@gmail.com",
      password: "app pass alic",
    },
    raffles,
    ...over,
  };
}

async function build(
  profiles: DesiredProfile[],
  logins: DesiredRaffleLogin[],
  {
    fixture = withAccountEntries(cleanBackup),
    bytes,
    known = [],
    opts = {},
  }: {
    fixture?: () => Promise<{ bytes: Uint8Array }>;
    /** A file to build on instead of a fresh fixture. */
    bytes?: Uint8Array;
    /** Raffle-only logins the site holds that aren't on this instance. */
    known?: KnownLogin[];
    opts?: Partial<BuildOptions>;
  } = {},
) {
  const SQL = await sqljs();
  const open = openBackup(SQL, bytes ?? (await fixture()).bytes);
  const baseline = tableHashes(open.db);
  const report = buildInstance(
    open.db,
    {
      ...desiredInstance(profiles),
      raffles: [RAFFLE_R],
      raffleLogins: logins,
      knownLogins: [...logins.map((l) => ({ email: l.email, why: null })), ...known],
    },
    options(opts),
  );
  const diff = diffTables(baseline, tableHashes(open.db));
  return { db: open.db, report, diff };
}

type Row = {
  id: number;
  profile: string | null;
  login: string | null;
  account_id: number | null;
  target_kind: string;
  options: string;
  state: string;
  imap_account_id: number | null;
  proxy_group_id: number | null;
  method: string;
  sku: string;
};

/** A group's tasks as Shikari lists them, each named by its profile or the login it uses. */
function tasks(db: ShikariDb, group: string): Row[] {
  return db.all<Row>(
    `SELECT t.id, p.name AS profile, a.username AS login, t.account_id, t.target_kind, t.options,
            t.state, t.imap_account_id, b.proxy_group_id, tp.target_method AS method,
            tp.target_data AS sku
       FROM task t JOIN task_group g ON g.id = t.task_group_id
       LEFT JOIN profile p ON p.id = t.profile_id LEFT JOIN account a ON a.id = t.account_id
       JOIN browser b ON b.id = t.browser_id LEFT JOIN target_product tp ON tp.task_id = t.id
      WHERE g.name = ? ORDER BY t.order_index, t.id`,
    [group],
  );
}

const accountOf = (db: ShikariDb, email: string) =>
  db.get<{ id: number; password: string }>(
    "SELECT id, password FROM account WHERE username = ? AND website_id = 5",
    [email],
  );

describe("raffle-only logins", () => {
  it("enters one with an account-only Draw task, after its member's profiles", async () => {
    const { db, report } = await build(entered({ "alice - 1": [SKU_R], "bob - 1": [SKU_R] }), [
      login("alice.raffle@example.com"),
    ]);

    const group = tasks(db, GROUP);
    expect(group.map((t) => t.profile ?? t.login)).toEqual([
      "alice - 1",
      "alice.raffle@example.com",
      "bob - 1",
    ]);
    const entry = group[1];
    // Its login and no profile, entering the drawing, reading its member's mailbox, its
    // browser on the checkout proxies -- and shaped like the TEST group's entry, the backup's
    // own account-only one, options and all.
    expect(entry).toMatchObject({
      profile: null,
      target_kind: "drawing_entry",
      options: '{"login_method": "password", "send_entry_webhook": false}',
      state: "{}",
      imap_account_id: 1,
      proxy_group_id: TASKS.checkoutProxyGroupId,
      method: "drawing_entry",
      sku: SKU_R,
    });
    expect(accountOf(db, "alice.raffle@example.com")).toEqual({
      id: entry.account_id,
      password: "raffle-pass",
    });
    // A profile's entry is still a profile's: no login on it.
    expect(group[0].account_id).toBeNull();

    expect(report.raffles.groups[0]).toMatchObject({
      added: ["alice - 1", "alice.raffle@example.com (raffle only)", "bob - 1"],
      entering: 3,
    });
    expect(report.raffles.loginTemplate).toBe("copied");
    expect(report.accounts.added).toEqual(["alice.raffle@example.com (raffle only)"]);
    expect(report.raffles.missingLogin).toEqual([]);

    // The TEST group is the operator's: its entry signs in with alice - 1's own login, which
    // the export doesn't answer for, so it stays exactly where it was.
    expect(tasks(db, TEST_GROUP)).toEqual([
      expect.objectContaining({ login: "alice1@example.com", profile: null, sku: SKU_R }),
    ]);
  });

  it("builds the same file the second time", async () => {
    const profiles = entered({ "alice - 1": [SKU_R] });
    const logins = [login("alice.raffle@example.com")];
    const first = await build(profiles, logins);
    const again = await build(profiles, logins, { bytes: first.db.bytes() });
    expect(again.diff.filter((d) => d.added + d.removed + d.changed > 0)).toEqual([]);
    expect(again.report.raffles.groups[0]).toMatchObject({
      added: [],
      removed: [],
      changed: [],
      unchanged: 2,
    });
    expect(again.report.accounts.added).toEqual([]);
  });

  it("keeps a login's entry where it has got to, and takes out one not entered here", async () => {
    const fixture = withAccountEntries(cleanBackup, {
      logins: ["kept@example.com", "gone@example.com", "theirs@example.com"],
      // Shikari has run them: from here on they check how they did.
      state: '{"px": {"identity": "PX"}, "ffid": "FF"}',
    });
    const before = tasks((await openFile(fixture)).db, OLD_GROUP);
    const { db, report } = await build(entered({}), [login("kept@example.com")], {
      fixture,
      known: [
        { email: "gone@example.com", why: "inactive" },
        { email: "theirs@example.com", why: "backup", instance: 2 },
      ],
    });

    const group = tasks(db, GROUP);
    expect(group).toEqual([
      expect.objectContaining({
        id: before.find((t) => t.login === "kept@example.com")!.id,
        login: "kept@example.com",
        target_kind: "drawing_status",
        method: "drawing_status",
        state: '{"px": {"identity": "PX"}, "ffid": "FF"}',
      }),
    ]);
    // Its login's password follows the vault; the others' logins go with their entries.
    expect(accountOf(db, "kept@example.com")?.password).toBe("raffle-pass");
    expect(accountOf(db, "gone@example.com")).toBeNull();
    expect(accountOf(db, "theirs@example.com")).toBeNull();
    expect(report.raffles.groups[0]).toMatchObject({
      removed: [
        "gone@example.com (raffle only, switched off)",
        "theirs@example.com (raffle only, on Shikari 2)",
      ],
      checking: 1,
      switched: 1,
    });
    expect(report.accounts.updated).toEqual(["kept@example.com (raffle only)"]);
  });

  it("takes out a second copy, and an entry signing in with a login the site doesn't know", async () => {
    const fixture = withAccountEntries(cleanBackup, {
      logins: ["kept@example.com", "kept@example.com", "stranger@example.com"],
    });
    const { db, report } = await build(entered({}), [login("kept@example.com")], { fixture });
    expect(tasks(db, GROUP).map((t) => t.login)).toEqual(["kept@example.com"]);
    expect(report.raffles.groups[0].removed).toEqual([
      "kept@example.com (raffle only, a second copy)",
      "stranger@example.com (signs in with a login the site doesn't know)",
    ]);
  });

  it("hands a login's entry to the profile it became, kept where it has got to", async () => {
    // alice - 1 was a raffle-only login when an earlier export entered it.
    const fixture = withAccountEntries(cleanBackup, {
      logins: ["alice1@example.com"],
      state: '{"px": {"identity": "PX"}, "ffid": "FF"}',
      test: false,
    });
    const before = tasks((await openFile(fixture)).db, OLD_GROUP)[0];
    const { db, report } = await build(entered({ "alice - 1": [SKU_R] }), [], { fixture });

    expect(tasks(db, GROUP)).toEqual([
      expect.objectContaining({
        id: before.id,
        profile: "alice - 1",
        account_id: null,
        target_kind: "drawing_status",
        state: '{"px": {"identity": "PX"}, "ffid": "FF"}',
      }),
    ]);
    expect(report.raffles.groups[0]).toMatchObject({
      added: [],
      removed: [],
      changed: [{ profile: "alice - 1", what: ["was its raffle-only login's entry"] }],
    });
  });

  it("leaves the TEST group's entry alone beside the profile's own, and its login too", async () => {
    // alice - 1 has her own entry (the hand-made raffle group's) and the TEST group's.
    const fixture = withAccountEntries(withRaffleGroup(cleanBackup));
    const before = tasks((await openFile(fixture)).db, TEST_GROUP);
    const { db, report } = await build(entered({ "alice - 1": [SKU_R] }), [], { fixture });
    expect(tasks(db, TEST_GROUP)).toEqual(before);
    expect(tasks(db, GROUP).map((t) => t.profile)).toEqual(["alice - 1"]);
    expect(report.raffles.groups[0].removed).toEqual(["bob - 1"]);
    expect(report.warnings.join(" ")).not.toContain(TEST_GROUP);
  });

  it("keeps a login only an account-only task signs in with, so the task isn't left without one", async () => {
    const fixture = withAccountEntries(cleanBackup, {
      logins: ["test-only@example.com"],
      group: TEST_GROUP,
    });
    const { db, report } = await build(entered({}), [], { fixture });
    expect(tasks(db, TEST_GROUP).map((t) => t.login)).toEqual([
      "alice1@example.com",
      "test-only@example.com",
    ]);
    expect(accountOf(db, "test-only@example.com")).not.toBeNull();
    expect(report.accounts.removed).toBe(0);
  });

  it("says why a login got no entry: no password, or a Shikari from before", async () => {
    const noPassword = await build(entered({}), [
      login("new@example.com", [SKU_R], { password: null }),
    ]);
    expect(noPassword.report.raffles.missingLogin).toEqual([
      "new@example.com (no password on file)",
    ]);
    expect(tasks(noPassword.db, GROUP)).toEqual([]);

    // The fixture as it was before Shikari 5eb2eec8afde: no task.account_id at all.
    const older = await build(entered({}), [login("new@example.com")], { fixture: cleanBackup });
    expect(older.report.raffles.missingLogin).toEqual([
      "new@example.com (this Shikari can't enter with a login alone: update it and export again)",
    ]);
    expect(accountOf(older.db, "new@example.com")).toBeNull();
    expect(older.report.raffles.groups).toEqual([]);
  });

  it("enters a login already in the backup with the accounts section off, and no other", async () => {
    const fixture = withAccountEntries(cleanBackup, { logins: [], test: false });
    const SQL = await sqljs();
    const open = openBackup(SQL, (await fixture()).bytes);
    open.db.run(
      "INSERT INTO account (created_at, username, password, website_id, generic_data, session_data) VALUES ('2026-12-20', 'there@example.com', 'p', 5, '{}', '{}')",
    );
    const { db, report } = await build(
      entered({}),
      [login("there@example.com"), login("missing@example.com")],
      { bytes: open.db.bytes(), opts: { sections: { ...ALL_SECTIONS, accounts: false } } },
    );
    expect(tasks(db, GROUP).map((t) => t.login)).toEqual(["there@example.com"]);
    expect(accountOf(db, "there@example.com")?.password).toBe("p");
    expect(report.raffles.missingLogin).toEqual([
      "missing@example.com (not a login in this backup, and Logins is off)",
    ]);
  });

  it("puts each member's logins after their own profiles, and members with logins alone last", async () => {
    const { db } = await build(entered({ "alice - 2": [SKU_R], "bob - 1": [SKU_R] }), [
      login("zed@example.com", [SKU_R], { ownerId: "999900000000000777", ownerName: "zed" }),
      login("bob.raffle@example.com", [SKU_R], { ownerId: BOB, ownerName: "bob" }),
      login("alice.raffle@example.com"),
    ]);
    expect(tasks(db, GROUP).map((t) => t.profile ?? t.login)).toEqual([
      "alice - 2",
      "alice.raffle@example.com",
      "bob - 1",
      "bob.raffle@example.com",
      "zed@example.com",
    ]);
  });
});

async function openFile(fixture: () => Promise<{ bytes: Uint8Array }>) {
  const SQL = await sqljs();
  return openBackup(SQL, (await fixture()).bytes);
}
