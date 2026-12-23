/**
 * Runs the Shikari export's builder against a REAL backup, with no database.
 *
 *   npx tsx scripts/verify-shikari.ts --file "F:/Documents/Okie ACO/shikari-example-backup.bak"
 *   npx tsx scripts/verify-shikari.ts --file <path> --out <path>   # also write the edited copy
 *   npx tsx scripts/verify-shikari.ts --file <path> --misc         # as an instance running the
 *                                                                  # Miscellaneous line
 *
 * The backup itself is never written to; the edited copy goes only where --out says.
 *
 * Three passes:
 *
 *   1. ROUND TRIP. A desired state is read back OUT of the backup -- every profile in its
 *      "Target" profile group, with the card, address, password, mailbox and products it
 *      already has -- and built back in, with every other group at its default choice. What
 *      the vault drives must not change for any profile kept: its row, address, card, login
 *      and mailbox. What may go is the CLEAN-UP, and each part is checked to have gone only
 *      where it should: profiles that aren't "Target"'s, their logins, mailboxes nothing
 *      uses, old wipes, emptied groups. Nothing outside the Target side may change at all.
 *
 *   2. A DROP. The same state with the edits a real export makes -- a changed card, a new
 *      member, a profile moved to another instance, one with no products, 35 products, qty
 *      picks, a swapped proxy list -- checked for what the summary must say, every product's
 *      qty and price limits, the references SQLite enforces, its own integrity check, and the
 *      tables no export may touch.
 *
 *   Every pass also checks "Target - Miscellaneous", the Miscellaneous line's group. By default
 *   the instance doesn't run the line, as a fresh one doesn't: what a profile runs from that
 *   group isn't read back -- the payload wouldn't send it -- and the group must come out
 *   emptied of ours, and kept. With --misc it runs the line: what the group's checkout tasks
 *   run is read back as the line's products, and each profile that picks from it must have one
 *   task there holding just those, on the checkout proxies "Target"'s run on.
 *
 *   And raffles: the entries a backup already has (its Target Draw tasks) are read back as
 *   raffles the site lists, each profile entered in what it enters. The round trip must keep
 *   every profile entered in the same raffles, the ones Shikari has run still run, on tasks the
 *   backup had -- same browser and state; the drop enters more profiles, takes one out, and
 *   lists eleven more raffles, which is more than one group holds; and every file must hold
 *   exactly one entry per profile per raffle, in member order, in "Target Raffles <n>" groups
 *   of up to ten raffles and no more of them than that takes, a profile's on one task per group
 *   -- two while some are still to enter -- set to enter until Shikari has started it and to
 *   check its status from then on, the task and its product rows alike. An entry that WON is
 *   the operator's from there:
 *   its checkout (and anything in "Target Raffle Wins") must come out of every pass exactly as
 *   it went in, with no second entry made for a profile the site still holds as entered.
 *
 *   3. AGAIN. The drop's output exported once more with the same state: a clean backup must
 *      stay as it is -- nothing more to remove, nothing activated or deactivated -- and the
 *      drop's wipes, which nobody has run, must be kept as they are.
 *
 *   4. THE WIPES AND RAFFLES RUN. The same again, after marking the drop's wipes and raffle
 *      tasks as Shikari marks a task it has had: the wipes must all go, and only a profile whose
 *      change is still unconfirmed gets a new one; and each profile's raffles must come together
 *      on one checking task per group, with none lost and none set to enter.
 *
 * This file reads members' cards and passwords. It NEVER prints them: every line of output
 * is a count, a table name or a profile name. Keep it that way.
 */
import { readFileSync, writeFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { MAX_QTY, defaultQtyFor, runnableQty } from "../src/lib/products/qty";
import { buildInstance } from "../src/lib/shikari/build";
import { diffTables, forbiddenChanges, tableHashes, type TableDiff } from "../src/lib/shikari/diff";
import {
  MISC_GROUP,
  PAUSED_PROFILE_GROUP,
  RAFFLES_PER_TASK,
  TARGET_GROUP,
  UPDATES_GROUP,
  WINS_GROUP,
  currentTaskSettings,
  findGroup,
  groupsToClear,
  isCheckout,
  isRaffleGroupName,
  isTargetGroupName,
  isWatchdog,
  raffleGroupNumber,
  readSnapshot,
  summarize,
  targetGroups,
  type STask,
  type ShikariSnapshot,
} from "../src/lib/shikari/snapshot";
import { backupBytes, openBackup, ShikariDb } from "../src/lib/shikari/sqlite";
import type {
  BuildOptions,
  BuildReport,
  DesiredInstance,
  DesiredProfile,
  DesiredRaffleLogin,
  ShikariAddress,
  TaskSettings,
} from "../src/lib/shikari/types";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const FILE = flag("file") ?? "F:/Documents/Okie ACO/shikari-example-backup.bak";
const OUT = flag("out");
/** Whether the instance runs the Miscellaneous line: its "Miscellaneous tasks" box. */
const MISC = args.includes("--misc");

let failures = 0;
function check(ok: boolean, label: string) {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures += 1;
}

const lower = (value: string | null | undefined) => String(value ?? "").toLowerCase();

/** The login a profile signs in with, by the builder's rule: one with a session, then the oldest. */
function loginFor(s: ShikariSnapshot, email: string) {
  return s.accounts
    .filter((a) => a.websiteId === s.targetWebsiteId && lower(a.username) === lower(email))
    .sort((a, b) => Number(b.signedIn) - Number(a.signedIn) || a.id - b.id)[0];
}

const ENTERING = "drawing_entry";
const CHECKING = "drawing_status";

/**
 * A backup's Target Draw tasks, each as what the builder must take it for -- worked out here
 * from the columns themselves, not with the builder's own test. An ENTRY enters a drawing or
 * checks on one, by its task and by every product row it has, outside the wins group; anything
 * else is a WIN's checkout, the operator's, which no export may change. `fresh` is one Shikari
 * hasn't started: nothing in its state yet. An ACCOUNT-ONLY one (Shikari 5eb2eec8afde) has no
 * profile: `login` is the address it signs in with, "" on a profile's.
 */
function drawTasks(db: ShikariDb) {
  const s = readSnapshot(db);
  const wins = findGroup(s.taskGroups, WINS_GROUP)?.id ?? null;
  const email = new Map(s.profiles.map((p) => [p.id, lower(p.email)]));
  const username = new Map(s.accounts.map((a) => [a.id, lower(a.username)]));
  const group = new Map(s.taskGroups.map((g) => [g.id, g.name]));
  return s.tasks
    .filter(
      (t) =>
        (lower(t.type) === "draw" || lower(t.flowKey) === "draw") &&
        t.websiteId === s.targetWebsiteId,
    )
    .map((t) => {
      const products = s.products.filter((x) => x.taskId === t.id);
      const modes = [lower(t.targetKind), ...products.map((x) => lower(x.method))];
      return {
        id: t.id,
        profileId: t.profileId,
        email: email.get(t.profileId ?? -1) ?? "",
        accountId: t.profileId === null ? t.accountId : null,
        login: t.profileId === null ? (username.get(t.accountId ?? -1) ?? "") : "",
        imapId: t.imapId,
        group: t.groupId === null ? null : (group.get(t.groupId) ?? null),
        kind: lower(t.targetKind),
        products,
        entry:
          (wins === null || t.groupId !== wins) &&
          modes.every((mode) => mode === ENTERING || mode === CHECKING),
        fresh: ["", "{}", "null"].includes((t.state ?? "").replace(/\s+/g, "")),
      };
    });
}

/** A win's checkout tasks and their product rows, every column: for "exactly as it was". */
function winRows(db: ShikariDb, ids: number[]): string {
  const list = ids.join(",") || "-1";
  return [
    rows(db, `SELECT * FROM task WHERE id IN (${list}) ORDER BY id`),
    rows(db, `SELECT * FROM target_product WHERE task_id IN (${list}) ORDER BY id`),
  ].join("\n");
}

/**
 * The raffle-only logins an earlier export entered, read back: each account-only entry in a
 * raffle's own group (never the wins group) signing in with a login no Target-group profile
 * has. Those signing in with a profile's login -- the operator's own tests, like "TEST -
 * Account Only Raffle"'s -- are theirs, and not read back. Whose a login is the backup doesn't
 * say: it's taken for the member whose entry comes just before it in its group, as the export
 * puts each member's logins after their profiles, or just after it, for one at the top.
 */
function raffleLoginsFromBackup(
  db: ShikariDb,
  s: ShikariSnapshot,
  profiles: DesiredProfile[],
): DesiredRaffleLogin[] {
  if (!s.taskAccounts) return [];
  const profileEmails = new Set(
    s.profiles
      .filter((p) => isTargetGroupName(s.profileGroups.find((g) => g.id === p.groupId)?.name))
      .map((p) => lower(p.email)),
  );
  const ownerOf = new Map(profiles.map((d) => [lower(d.email), d]));
  const imap = new Map(s.imap.map((m) => [m.id, m]));
  const accounts = new Map(s.accounts.map((a) => [a.id, a]));
  const draws = new Map(drawTasks(db).map((t) => [t.id, t]));
  const found = new Map<string, DesiredRaffleLogin>();
  for (const g of s.taskGroups) {
    if (!isRaffleGroupName(g.name) || findGroup([g], WINS_GROUP)) continue;
    const listed = db
      .values(
        `SELECT id FROM task WHERE task_group_id = ? ORDER BY ${s.taskOrder ? "order_index, " : ""}id`,
        [g.id],
      )
      .map(([id]) => draws.get(Number(id)))
      .filter((t) => t !== undefined && t.entry);
    listed.forEach((t, i) => {
      if (!t?.login || profileEmails.has(t.login)) return;
      const near = [...listed.slice(0, i).reverse(), ...listed.slice(i + 1)];
      const owner = near.map((n) => ownerOf.get(n?.email ?? "")).find(Boolean);
      const box = t.imapId === null ? undefined : imap.get(t.imapId);
      const login = found.get(t.login) ?? {
        key: `backup-login-${t.accountId}`,
        ownerId: owner?.ownerId ?? `login ${t.login}`,
        ownerName: owner?.ownerName ?? t.login,
        email: accounts.get(t.accountId ?? -1)?.username ?? t.login,
        password: accounts.get(t.accountId ?? -1)?.password ?? null,
        mailbox: box
          ? {
              server: box.server,
              port: box.port ?? 993,
              username: box.username,
              password: box.password,
            }
          : null,
        raffles: [],
      };
      login.raffles = [...new Set([...login.raffles, ...t.products.map((x) => x.data)])];
      found.set(t.login, login);
    });
  }
  return [...found.values()];
}

/**
 * The desired state the backup already describes, for the profiles the export may touch: a
 * product's qty is a pick of the member's wherever it isn't the standard qty. What a profile
 * runs from MISC_GROUP is the Miscellaneous line's: read back as the line's products when the
 * instance runs the line, and left out when it doesn't, as the payload leaves it out.
 */
function desiredFromBackup(
  db: ShikariDb,
  s: ShikariSnapshot,
  standardQty: number,
  runsLine: boolean,
): DesiredInstance {
  const groups = targetGroups(s);
  const misc = findGroup(s.taskGroups, MISC_GROUP);
  // Each profile's checkout tasks, oldest first, wherever they are -- MISC_GROUP's too.
  const tasks = new Map<number, STask[]>();
  for (const t of s.tasks) {
    if (!isCheckout(t) || t.websiteId !== s.targetWebsiteId || t.profileId === null) continue;
    tasks.set(t.profileId, [...(tasks.get(t.profileId) ?? []), t]);
  }
  const inMisc = new Set(
    s.tasks.filter((t) => isCheckout(t) && t.groupId === misc?.id).map((t) => t.id),
  );
  // The line's products, as far as a backup can tell: whatever its group's checkout tasks run.
  const line = new Set(s.products.filter((x) => inMisc.has(x.taskId ?? -1)).map((x) => x.data));
  // Each profile's raffles, as the site would list them: the TCINs its Draw tasks hold. A
  // win's checkout counts too -- the site goes on holding a winner as entered, which is just
  // what must not get that profile a second entry.
  const enteredIn = new Map<number, string[]>();
  for (const t of drawTasks(db)) {
    if (t.profileId === null) continue;
    const skus = t.products.map((x) => x.data);
    enteredIn.set(t.profileId, [...new Set([...(enteredIn.get(t.profileId) ?? []), ...skus])]);
  }
  const imap = new Map(s.imap.map((m) => [m.id, m]));
  const toAddress = (id: number | null): ShikariAddress | null => {
    const a = id === null ? undefined : s.addresses.get(id);
    return a
      ? {
          firstName: a.firstName,
          lastName: a.lastName,
          street: a.street,
          street2: a.street2,
          city: a.city,
          state: a.state,
          zip: a.zip,
          country: a.country,
          phone: a.phone,
        }
      : null;
  };

  // The running profiles: the "Target" group, not the parked ones. The vault holds one
  // profile per email, so of two with one email only the one the builder would claim counts:
  // the one with a checkout task, then the older.
  const byEmail = new Map<string, (typeof s.profiles)[number]>();
  for (const p of s.profiles) {
    if (p.groupId !== groups.profiles?.id) continue;
    const held = byEmail.get(lower(p.email));
    if (!held || (!tasks.has(held.id) && tasks.has(p.id))) byEmail.set(lower(p.email), p);
  }
  const profiles: DesiredProfile[] = [];
  for (const p of [...byEmail.values()].sort((x, y) => x.id - y.id)) {
    const card = s.cards.get(p.cardId);
    const all = tasks.get(p.id) ?? [];
    // The tasks whose picks the payload would send: MISC_GROUP's only where the line runs.
    const own = runsLine ? all : all.filter((t) => !inMisc.has(t.id));
    const task = own.at(-1) ?? all.at(-1);
    const box = task?.imapId != null ? imap.get(task.imapId) : undefined;
    // Members are told apart by the name their profiles start with ("shockereyes - 6").
    const member = p.name.replace(/\s*-\s*\d+$/, "");
    profiles.push({
      key: `backup-${p.id}`,
      ownerId: lower(member),
      ownerName: member,
      name: p.name,
      email: p.email,
      shipping: toAddress(p.shippingId)!,
      billing: p.billingId === p.shippingId ? null : toAddress(p.billingId),
      card: {
        number: card?.number ?? "",
        expMonth: card?.expMonth ?? 0,
        expYear: card?.expYear ?? 0,
        cvv: card?.cvv ?? "",
      },
      password: loginFor(s, p.email)?.password ?? null,
      mailbox: box
        ? {
            server: box.server,
            port: box.port ?? 993,
            username: box.username,
            password: box.password,
          }
        : null,
      skus: [
        ...new Set(
          own.flatMap((t) => s.products.filter((x) => x.taskId === t.id).map((x) => x.data)),
        ),
      ],
      qty: Object.fromEntries(
        own.flatMap((t) =>
          s.products
            .filter((x) => x.taskId === t.id && x.qty !== null && x.qty !== standardQty)
            .map((x) => [x.data, x.qty as number]),
        ),
      ),
      raffles: enteredIn.get(p.id) ?? [],
      pending: null,
    });
  }
  const raffleLogins = raffleLoginsFromBackup(db, s, profiles);
  const skus = [...new Set(profiles.flatMap((p) => p.skus))];
  const raffles = [
    ...new Set([...profiles.flatMap((p) => p.raffles), ...raffleLogins.flatMap((l) => l.raffles)]),
  ];
  const wanted = new Set(profiles.map((p) => p.key));
  return {
    position: 1,
    profiles,
    // Everything in a Target group, as the site would know it: ours, or switched off.
    known: s.profiles
      .filter((p) => isTargetGroupName(s.profileGroups.find((g) => g.id === p.groupId)?.name))
      .map((p) => ({
        name: p.name,
        email: p.email,
        why: wanted.has(`backup-${p.id}`) ? null : ("inactive" as const),
      })),
    // A backup records no limits: every product reads as having none, so its standard holds.
    products: skus.map((sku) => ({
      sku,
      name: sku,
      setName: "",
      misc: line.has(sku),
      maxQty: null,
    })),
    raffles: raffles.map((sku) => ({ sku, name: `raffle ${sku}` })),
    raffleLogins,
    knownLogins: raffleLogins.map((l) => ({ email: l.email, why: null })),
    misc: {
      runs: runsLine,
      picked: profiles.filter((d) => {
        const id = Number(d.key.replace("backup-", ""));
        return (tasks.get(id) ?? []).some(
          (t) => inMisc.has(t.id) && s.products.some((x) => x.taskId === t.id),
        );
      }).length,
    },
  };
}

function seeded(seed = 7) {
  let state = seed;
  return () => (state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

function printDiff(diffs: TableDiff[]) {
  for (const d of diffs.filter((x) => x.added + x.removed + x.changed > 0)) {
    console.log(
      `    ${d.table.padEnd(16)} ${d.before} -> ${d.after}   +${d.added} ~${d.changed} -${d.removed}`,
    );
  }
}

/** Rows as JSON, for "exactly the same before and after". */
function rows(db: ShikariDb, sql: string, params: (string | number)[] = []): string {
  return JSON.stringify(db.values(sql, params));
}

/**
 * Everything the export must not touch, as one string: profiles in groups that aren't
 * Target or are kept, every other site's login, and every non-Target task.
 */
function untouchable(db: ShikariDb, s: ShikariSnapshot, keptGroups: number[]): string {
  const outside = s.profileGroups
    .filter((g) => !isTargetGroupName(g.name) || keptGroups.includes(g.id))
    .map((g) => g.id);
  const list = outside.length > 0 ? outside.join(",") : "-1";
  return [
    rows(db, `SELECT * FROM profile WHERE profile_group_id IN (${list}) ORDER BY id`),
    rows(db, "SELECT * FROM account WHERE website_id <> ? ORDER BY id", [s.targetWebsiteId]),
    rows(db, "SELECT * FROM task WHERE website_id <> ? ORDER BY id", [s.targetWebsiteId]),
  ].join("\n");
}

function buildFrom(
  SQL: Awaited<ReturnType<typeof initSqlJs>>,
  bytes: Uint8Array,
  desired: DesiredInstance,
  options: BuildOptions,
) {
  const open = openBackup(SQL, bytes);
  const baseline = tableHashes(open.db);
  const started = Date.now();
  const report = buildInstance(open.db, desired, options);
  const ms = Date.now() - started;
  return { open, report, ms, diff: diffTables(baseline, tableHashes(open.db)) };
}

function describe(report: BuildReport) {
  if (report.taskGroup) {
    console.log(
      `  task group: "${report.taskGroup.name}"` +
        (report.taskGroup.renamedFrom ? ` (renamed from "${report.taskGroup.renamedFrom}")` : "") +
        (report.taskGroup.created ? " (created)" : ""),
    );
  }
  const p = report.profiles;
  const moved = report.checkout.changed.filter((c) =>
    c.other.some((o) => o.startsWith("moved in")),
  );
  console.log(
    `  profiles: ${p.added.length} new, ${p.activated.length} activated, ${p.updated.length} updated, ` +
      `${p.deactivated.length} deactivated, ${p.removed.length} removed, ${p.unchanged} unchanged`,
  );
  const reasons = new Map<string, number>();
  for (const line of [...p.deactivated, ...p.removed]) {
    const key = `${line.group} / ${line.why}`;
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
  }
  for (const [reason, count] of reasons) console.log(`    out: ${reason} × ${count}`);
  console.log(`  kept: ${p.kept.map((k) => `${k.group} (${k.count}, ${k.why})`).join("; ")}`);
  console.log(
    `  logins -${report.accounts.removed} ~${report.accounts.updated.length} +${report.accounts.added.length}; ` +
      `mailboxes -${report.imap.removed}; strays -${report.strays}; ` +
      `groups removed: ${[...report.groupsRemoved.profile, ...report.groupsRemoved.task].join(", ") || "none"}`,
  );
  console.log(
    `  checkout +${report.checkout.added.length} ~${report.checkout.changed.length} (${moved.length} moved in) ` +
      `-${report.checkout.removed.length} =${report.checkout.unchanged} untouched ${report.checkout.untouched.length}; ` +
      `watchdogs ${report.watchdogs.before.length} -> ${report.watchdogs.after.length}, remote ${report.watchdogs.remote.after}; ` +
      `wipes +${report.wipes.added.length} =${report.wipes.kept.length} kept -${report.wipes.removed} ` +
      `(template: ${report.wipes.template})`,
  );
  if (report.misc) {
    const m = report.misc;
    console.log(
      `  "${m.name}" (${m.runs ? "runs the line" : "emptied"}${m.created ? ", created" : ""}): ` +
        `checkout +${m.checkout.added.length} ~${m.checkout.changed.length} -${m.checkout.removed.length} ` +
        `=${m.checkout.unchanged} untouched ${m.checkout.untouched.length}; ` +
        `watchdogs ${m.watchdogs.before.length} -> ${m.watchdogs.after.length}, ` +
        `remote ${m.watchdogs.remote.before} -> ${m.watchdogs.remote.after}`,
    );
  }
  for (const g of report.raffles.groups) {
    console.log(
      `  raffles "${g.name}"${g.created ? " (created)" : ""}${g.renamedFrom ? ` (renamed from "${g.renamedFrom}")` : ""}, ` +
        `${g.raffles.length} of them: +${g.added.length} ~${g.changed.length} -${g.removed.length} =${g.unchanged}, ` +
        `${g.merged} folded into another; ` +
        `${g.entering} to enter, ${g.checking} checking (${g.switched} switched); ` +
        `${g.won.length} won, ${g.untouched.length} untouched`,
    );
  }
  // What was changed about the entries named as changed, tallied: "mailbox × 3".
  const whats = new Map<string, number>();
  for (const what of report.raffles.groups.flatMap((g) => g.changed.flatMap((c) => c.what))) {
    whats.set(what, (whats.get(what) ?? 0) + 1);
  }
  if (whats.size > 0) {
    console.log(`    entries changed: ${[...whats].map(([w, n]) => `${w} × ${n}`).join("; ")}`);
  }
  for (const g of report.raffles.removed) {
    console.log(`  raffle group "${g.name}" taken out: ${g.why} (${g.tasks} tasks)`);
  }
  if (report.raffles.template)
    console.log(`  raffle entries' template: ${report.raffles.template}`);
  if (report.raffles.loginTemplate)
    console.log(`  raffle-only entries' template: ${report.raffles.loginTemplate}`);
  if (report.raffles.missingLogin.length > 0)
    console.log(`  raffle-only logins given no entry: ${report.raffles.missingLogin.length}`);
  for (const warning of report.warnings) console.log(`  warning: ${warning}`);
}

/** The checks every rebuilt file must pass, whatever went into it. */
function checkFile(
  SQL: Awaited<ReturnType<typeof initSqlJs>>,
  original: { db: ShikariDb; wal: boolean },
  built: ReturnType<typeof buildFrom>,
  desired: DesiredInstance,
  settings: TaskSettings,
) {
  const db = built.open.db;
  check(forbiddenChanges(built.diff).length === 0, "untouchable tables untouched");

  // Every product on a checkout task of ours at the qty picked for it, or the standard one,
  // with no price limits -- in either group.
  const ourRows = db.all<{
    email: string;
    sku: string;
    qty: number | null;
    min_price: number | null;
    max_price: number | null;
  }>(
    `SELECT p.email, tp.target_data AS sku, tp.qty, tp.min_price, tp.max_price
       FROM target_product tp JOIN task t ON t.id = tp.task_id
       JOIN profile p ON p.id = t.profile_id
      WHERE lower(t.flow_key) = 'checkout' AND t.website_id = ?`,
    [readSnapshot(db).targetWebsiteId],
  );
  const byEmail = new Map(desired.profiles.map((d) => [lower(d.email), d]));
  const limits = new Map(desired.products.map((p) => [p.sku, p.maxQty]));
  const products = ourRows.filter((r) => byEmail.has(lower(r.email)));
  const wrongQty = products.filter((r) => {
    const d = byEmail.get(lower(r.email))!;
    return (
      r.qty !== runnableQty(d.qty[r.sku], defaultQtyFor(limits.get(r.sku), settings.checkoutQty))
    );
  });
  const picked = products.filter((r) => byEmail.get(lower(r.email))!.qty[r.sku] !== undefined);
  check(
    wrongQty.length === 0,
    `every product of ours at its qty (${picked.length} picked, ${products.length - picked.length} standard ${settings.checkoutQty})`,
  );
  check(
    products.every((r) => r.min_price === null && r.max_price === null),
    "no price limits on a product of ours",
  );

  // Clean: "Target" holds this instance's profiles and nothing else, and no paused group.
  const s = readSnapshot(db);
  const target = findGroup(s.profileGroups, TARGET_GROUP);
  const inTarget = s.profiles.filter((p) => p.groupId === target?.id);
  const wanted = new Set(desired.profiles.map((d) => lower(d.email)));
  check(
    inTarget.length === desired.profiles.length &&
      inTarget.every((p) => wanted.has(lower(p.email))),
    `"${TARGET_GROUP}" holds exactly the ${desired.profiles.length} desired profiles`,
  );
  const paused = findGroup(s.profileGroups, PAUSED_PROFILE_GROUP);
  check(
    !paused || !s.profiles.some((p) => p.groupId === paused.id),
    "nothing left parked in a paused group",
  );

  // Logins: one per profile of ours; none for a profile that is gone.
  const remaining = new Set(
    s.profiles
      .filter((p) => {
        const group = s.profileGroups.find((g) => g.id === p.groupId);
        const runsTarget = s.tasks.some(
          (t) => t.profileId === p.id && t.websiteId === s.targetWebsiteId,
        );
        return isTargetGroupName(group?.name) || runsTarget;
      })
      .map((p) => lower(p.email)),
  );
  // A raffle-only login has no profile: what uses it is the account-only entry signing in.
  const signedInWith = new Set(s.tasks.map((t) => t.accountId).filter((id) => id !== null));
  const strayLogins = s.accounts.filter(
    (a) =>
      a.websiteId === s.targetWebsiteId &&
      !remaining.has(lower(a.username)) &&
      !signedInWith.has(a.id),
  );
  check(
    strayLogins.length === 0,
    "no Target login without a Target profile or an account-only entry to use it",
  );
  const twins = inTarget.filter(
    (p) =>
      s.accounts.filter(
        (a) => a.websiteId === s.targetWebsiteId && lower(a.username) === lower(p.email),
      ).length > 1,
  );
  check(twins.length === 0, "each desired profile has one Target login, not two");

  // Mailboxes: none that nothing could use.
  const used = new Set(s.tasks.map((t) => t.imapId).filter((id) => id !== null));
  const emails = new Set(s.profiles.map((p) => lower(p.email)));
  const strayBoxes = s.imap.filter((m) => !used.has(m.id) && !emails.has(lower(m.username)));
  const ours = new Set(
    desired.profiles.flatMap((d) => (d.mailbox ? [lower(d.mailbox.username)] : [])),
  );
  check(
    strayBoxes.every((m) => ours.has(lower(m.username))),
    "no mailbox left that nothing uses",
  );

  // Old wipes: none for our profiles outside "Target - Profile Updates".
  const updates = findGroup(s.taskGroups, UPDATES_GROUP);
  const ids = new Set(inTarget.map((p) => p.id));
  check(
    !s.tasks.some(
      (t) =>
        /wipe/i.test(`${t.type} ${t.flowKey}`) &&
        t.profileId !== null &&
        ids.has(t.profileId) &&
        t.groupId !== updates?.id,
    ),
    "no old wipe left for a profile of ours",
  );

  check(
    built.report.watchdogs.after.every((w) => w.skus.length <= 30),
    "no watchdog over 30 products",
  );

  // MISC_GROUP: on an instance that doesn't run the line, emptied of ours -- watchdogs and
  // checkout tasks -- and kept, or never made; on one that does, one task per profile that
  // picks from the line, holding just those picks, on the checkout proxies.
  const miscGroup = findGroup(s.taskGroups, MISC_GROUP);
  const hadMisc = findGroup(readSnapshot(original.db).taskGroups, MISC_GROUP);
  const inMisc = s.tasks.filter((t) => miscGroup !== undefined && t.groupId === miscGroup.id);
  const oursById = new Map(inTarget.map((p) => [p.id, p]));
  if (!desired.misc.runs) {
    check(
      Boolean(hadMisc) === Boolean(miscGroup) &&
        !inMisc.some((t) => isWatchdog(t) || (t.profileId !== null && oursById.has(t.profileId))),
      hadMisc
        ? `"${MISC_GROUP}" emptied of ours and kept (${inMisc.length} others' tasks left)`
        : `no "${MISC_GROUP}" made`,
    );
  } else {
    const line = new Set(desired.products.filter((x) => x.misc).map((x) => x.sku));
    const picks = (d: DesiredProfile) =>
      d.skus
        .filter((sku) => line.has(sku))
        .sort()
        .join(",");
    const pickers = desired.profiles.filter((d) => picks(d) !== "");
    const tasks = inMisc.filter(
      (t) => isCheckout(t) && t.profileId !== null && oursById.has(t.profileId),
    );
    const taskOf = new Map(tasks.map((t) => [lower(oursById.get(t.profileId!)!.email), t]));
    const runs = (taskId: number) =>
      s.products
        .filter((x) => x.taskId === taskId)
        .map((x) => x.data)
        .sort()
        .join(",");
    check(
      tasks.length === pickers.length &&
        pickers.every((d) => {
          const task = taskOf.get(lower(d.email));
          return task !== undefined && runs(task.id) === picks(d);
        }),
      `"${MISC_GROUP}": one task per profile that picks from the line, holding just those (${pickers.length})`,
    );
    const proxies = settings.checkoutProxyGroupId;
    check(
      proxies === null || tasks.every((t) => s.browsers.get(t.browserId)?.proxyGroupId === proxies),
      `"${MISC_GROUP}"'s checkout tasks on the proxies "${TARGET_GROUP}"'s run on`,
    );
  }

  // In order, as Shikari lists the group -- by each task's place, or by id before tasks had
  // one: the watchdogs at the top, then each member's checkout tasks together.
  const ownerOf = new Map([
    ...desired.profiles.map((d) => [lower(d.email), d.ownerId] as const),
    ...desired.raffleLogins.map((l) => [lower(l.email), l.ownerId] as const),
  ]);
  const emailOf = new Map(s.profiles.map((p) => [p.id, lower(p.email)]));
  for (const [name, taskGroup] of [
    [TARGET_GROUP, findGroup(s.taskGroups, TARGET_GROUP)],
    ...(desired.misc.runs && miscGroup ? [[MISC_GROUP, miscGroup] as const] : []),
  ] as const) {
    const position = new Map(
      db
        .values(
          `SELECT id FROM task WHERE task_group_id = ? ORDER BY ${s.taskOrder ? "order_index, " : ""}id`,
          [taskGroup?.id ?? -1],
        )
        .map(([id], i) => [Number(id), i]),
    );
    const listed = s.tasks
      .filter((t) => t.groupId === taskGroup?.id && t.websiteId === s.targetWebsiteId)
      .sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
    if (s.taskOrder) {
      check(
        db.get<{ apart: number }>(
          "SELECT COUNT(DISTINCT order_index) = COUNT(*) AS apart FROM task WHERE task_group_id = ?",
          [taskGroup?.id ?? -1],
        )?.apart === 1,
        `each task in "${name}" on a place of its own`,
      );
    }
    const lastWatchdog = listed.map(isWatchdog).lastIndexOf(true);
    check(
      lastWatchdog < listed.findIndex(isCheckout) || !listed.some(isCheckout),
      `the ${listed.filter(isWatchdog).length} watchdogs at the top of "${name}"`,
    );
    const owners = listed
      .filter(isCheckout)
      .map((t) => ownerOf.get(emailOf.get(t.profileId ?? -1) ?? "") ?? "?");
    const runs = owners.filter((owner, i) => i === 0 || owners[i - 1] !== owner).length;
    check(
      runs === new Set(owners).size,
      `each member's checkout tasks in "${name}" together (${new Set(owners).size} members)`,
    );
  }

  // Raffles. A win's checkout is the operator's: whatever the backup held for a profile still
  // here is in this file exactly as it was, the task and its product rows.
  const wins = drawTasks(original.db).filter((t) => !t.entry && byEmail.has(t.email));
  const winIds = wins.map((t) => t.id);
  check(
    winRows(db, winIds) === winRows(original.db, winIds),
    `every win's checkout left exactly as it was (${wins.length})`,
  );
  // Exactly one entry per desired profile per raffle it's entered in -- unless that entry won,
  // and is now its checkout -- and none for anything else; one per raffle-only login per raffle
  // the same way, on a Shikari that can enter with a login alone. (Every login here has a
  // password to sign in with.) Each with no qty: nothing is bought.
  const draws = drawTasks(db).filter((t) => byEmail.has(t.email));
  const loginEmails = new Set(desired.raffleLogins.map((l) => lower(l.email)));
  const loginEntries = drawTasks(db).filter((t) => t.entry && loginEmails.has(t.login));
  const entries = [...draws.filter((t) => t.entry), ...loginEntries];
  const won = new Set(
    draws.filter((t) => !t.entry).flatMap((t) => t.products.map((x) => `${t.email}|${x.data}`)),
  );
  const pairs = (list: { email: string; raffles: string[] }[]) =>
    list.flatMap((d) => d.raffles.map((sku) => `${lower(d.email)}|${sku}`));
  const want = [
    ...pairs(desired.profiles).filter((pair) => !won.has(pair)),
    ...pairs(s.taskAccounts ? desired.raffleLogins : []),
  ].map((pair) => `${pair}:null`);
  const who = (t: (typeof entries)[number]) => t.email || t.login;
  const have = entries.flatMap((t) => t.products.map((x) => `${who(t)}|${x.data}:${x.qty}`));
  check(
    JSON.stringify([...want].sort()) === JSON.stringify([...have].sort()),
    `one entry per profile and raffle-only login per raffle (${want.length} on ${entries.length} tasks; ${won.size} more won, and are checkouts)`,
  );
  // In numbered groups of up to ten raffles, each raffle in one, and as few as that takes
  // without splitting a group up: no two would fit in one.
  const inGroup = new Map<string, Set<string>>();
  for (const t of entries) {
    const held = inGroup.get(t.group ?? "none") ?? new Set<string>();
    for (const x of t.products) held.add(x.data);
    inGroup.set(t.group ?? "none", held);
  }
  const sizes = [...inGroup.values()].map((held) => held.size).sort((a, b) => a - b);
  check(
    [...inGroup.keys()].every((name) => raffleGroupNumber(name) !== null) &&
      sizes.every((n) => n <= RAFFLES_PER_TASK) &&
      sizes.reduce((n, size) => n + size, 0) ===
        new Set([...inGroup.values()].flatMap((held) => [...held])).size,
    `every raffle in one group of up to ${RAFFLES_PER_TASK} (${[...inGroup].map(([name, held]) => `${name}: ${held.size}`).join(", ") || "none"})`,
  );
  check(
    sizes.length < 2 || sizes[0] + sizes[1] > RAFFLES_PER_TASK,
    `no more groups than they need (${sizes.length})`,
  );
  // One task per entrant per group, or two while some of its raffles are still to enter.
  const lanes = entries.map((t) => `${who(t)}|${t.group}|${t.fresh}`);
  check(
    new Set(lanes).size === lanes.length &&
      entries.every((t) => t.products.length > 0 && t.products.length <= RAFFLES_PER_TASK),
    `one task per entrant per group for the raffles entered, and one for those still to enter`,
  );
  const fresh = entries.filter((t) => t.fresh).length;
  check(
    entries.every((t) => {
      const mode = t.fresh ? ENTERING : CHECKING;
      return t.kind === mode && t.products.every((x) => lower(x.method) === mode);
    }),
    `every task enters until Shikari has started it, then checks its status -- task and product rows alike (${fresh} to enter, ${entries.length - fresh} checking)`,
  );
  for (const name of inGroup.keys()) {
    const group = findGroup(s.taskGroups, name);
    if (!group) continue;
    // Who each entry is: its profile's address, or the login an account-only one signs in with.
    const address = s.taskAccounts
      ? "COALESCE(p.email, (SELECT a.username FROM account a WHERE a.id = t.account_id))"
      : "p.email";
    const listed = db
      .values(
        `SELECT ${address} FROM task t LEFT JOIN profile p ON p.id = t.profile_id
          WHERE t.task_group_id = ? AND ${address} IS NOT NULL
          ORDER BY ${s.taskOrder ? "t.order_index, " : ""}t.id`,
        [group.id],
      )
      .map(([email]) => ownerOf.get(lower(String(email))) ?? "?");
    const runs = listed.filter((owner, i) => i === 0 || listed[i - 1] !== owner).length;
    check(
      runs === new Set(listed).size,
      `each member's entries in "${name}" together (${listed.length} tasks)`,
    );
    if (s.taskOrder) {
      check(
        db.get<{ apart: number }>(
          "SELECT COUNT(DISTINCT order_index) = COUNT(*) AS apart FROM task WHERE task_group_id = ?",
          [group.id],
        )?.apart === 1,
        `each task in "${name}" on a place of its own`,
      );
    }
  }

  const out = backupBytes(built.open);
  check(out[18] === 2 && out[19] === 2 ? original.wal : !original.wal, "journal mode preserved");
  // Reopened exactly as the export page would open it -- a copy, never `out` itself.
  const reopened = openBackup(SQL, out).db;
  check(
    reopened.get<{ integrity_check: string }>("PRAGMA integrity_check")?.integrity_check === "ok",
    "integrity_check ok",
  );
  const fkBefore = original.db.all("PRAGMA foreign_key_check").length;
  check(
    reopened.all("PRAGMA foreign_key_check").length <= fkBefore,
    `no new broken references (${fkBefore} were already there)`,
  );
  check(
    readSnapshot(reopened).profileGroups.filter((g) => findGroup([g], TARGET_GROUP)).length === 1,
    `exactly one "${TARGET_GROUP}" profile group`,
  );
  reopened.close();
  return out;
}

async function main() {
  const SQL = await initSqlJs();
  const bytes = new Uint8Array(readFileSync(FILE));

  const original = openBackup(SQL, bytes);
  const snapshot = readSnapshot(original.db);
  const summary = summarize(snapshot);
  console.log(`Backup: ${FILE}`);
  console.log(`  Shikari ${snapshot.version}, ${original.wal ? "WAL" : "rollback"} journal`);
  console.log(
    `  ${snapshot.profiles.length} profiles, ${snapshot.accounts.length} accounts (${snapshot.accounts.filter((a) => a.signedIn).length} signed in), ` +
      `${snapshot.imap.length} mailboxes, ${snapshot.proxyGroups.reduce((sum, g) => sum + g.proxies.length, 0)} proxies, ${snapshot.tasks.length} tasks`,
  );
  const target = targetGroups(snapshot);
  console.log(
    `  export works in: profiles "${target.profiles?.name}" + "${target.paused?.name}" (${target.candidates.size}), tasks "${target.tasks?.name}"`,
  );
  const clear = groupsToClear(summary, {});
  console.log(
    `  groups: ${summary.profileGroups
      .map(
        (g) =>
          `${g.name} [${g.role}${clear.includes(g.id) ? ", clear" : ""}] ${snapshot.profiles.filter((p) => p.groupId === g.id).length}p/${g.tasks}t`,
      )
      .join("; ")}`,
  );
  const settings = currentTaskSettings(snapshot);
  console.log(`  current settings: ${JSON.stringify(settings)}`);
  const kept = summary.profileGroups
    .filter((g) => g.role === "other" && !clear.includes(g.id))
    .map((g) => g.id);
  const before = untouchable(original.db, snapshot, kept);

  const desired = desiredFromBackup(original.db, snapshot, settings.checkoutQty, MISC);
  console.log(
    `  desired (read back): ${desired.profiles.length} profiles, ${desired.products.length} products, ` +
      `${desired.raffles.length} raffles (${desired.profiles.filter((p) => p.raffles.length > 0).length} profiles entered); ` +
      `the Miscellaneous line ${MISC ? "runs here" : "doesn't run here"} ` +
      `(${desired.misc.picked} profiles ran it from "${MISC_GROUP}")`,
  );
  // Profiles that ran the line and nothing else: with the line off, they stop running here.
  const lineOnly = new Set(
    MISC
      ? []
      : desired.profiles
          .filter((d) => d.skus.length === 0)
          .filter((d) => {
            const id = Number(d.key.replace("backup-", ""));
            const misc = findGroup(snapshot.taskGroups, MISC_GROUP);
            return snapshot.tasks.some(
              (t) =>
                t.profileId === id &&
                t.groupId === misc?.id &&
                snapshot.products.some((x) => x.taskId === t.id),
            );
          })
          .map((d) => d.name),
  );
  // The entries the backup has, by task id: what the round trip must keep, task for task. What
  // each one does -- enter, or check -- is the export's to set, and checked on every file.
  const ENTRY_ROWS = `SELECT t.id, t.profile_id, ${snapshot.taskAccounts ? "t.account_id, " : ""}t.browser_id,
            t.state, t.generic_data, t.options
       FROM task t WHERE (lower(t.type) = 'draw' OR lower(t.flow_key) = 'draw') AND t.website_id = ?
      ORDER BY t.id`;
  const entryRows = (db: ShikariDb) =>
    db.values(ENTRY_ROWS, [snapshot.targetWebsiteId ?? -1]).map((row) => JSON.stringify(row));
  const entriesBefore = new Set(entryRows(original.db));
  // Who is entered in what, and whether Shikari has run it: what bringing raffles together on
  // fewer tasks must not change. Of two copies of one, that either has run.
  const standing = (db: ShikariDb) => {
    const found = new Map<string, boolean>();
    for (const t of drawTasks(db)) {
      if (!t.entry) continue;
      for (const x of t.products) {
        const key = `${t.email || t.login}|${x.data}`;
        found.set(key, (found.get(key) ?? false) || !t.fresh);
      }
    }
    return JSON.stringify([...found].sort(([a], [b]) => (a < b ? -1 : 1)));
  };
  const drawsBefore = drawTasks(original.db);
  const entriesHad = drawsBefore.filter((t) => t.entry);
  console.log(
    `  raffle entries: ${entriesHad.length} (${entriesHad.filter((t) => t.fresh).length} Shikari hasn't started; ` +
      `${entriesHad.filter((t) => t.kind !== CHECKING).length} set to enter on the task, ` +
      `${entriesHad.filter((t) => t.products.some((x) => lower(x.method) !== CHECKING)).length} on a product row); ` +
      `${drawsBefore.length - entriesHad.length} win checkouts`,
  );
  // Each win, as "<the profile's key>|<the raffle's TCIN>": its profile has no entry there.
  const wonBy = new Set(
    drawsBefore
      .filter((t) => !t.entry)
      .flatMap((t) => t.products.map((x) => `backup-${t.profileId}|${x.data}`)),
  );
  const ours = new Set(desired.profiles.map((d) => d.key));
  const entersIn = (d: DesiredProfile) => d.raffles.filter((sku) => !wonBy.has(`${d.key}|${sku}`));

  const base: BuildOptions = {
    sections: {
      profiles: true,
      accounts: true,
      imap: true,
      proxies: true,
      tasks: true,
      misc: MISC,
      wipes: true,
      raffles: true,
    },
    removeProfileGroups: clear,
    proxyLists: [],
    tasks: settings,
    now: new Date(),
    random: seeded(),
  };

  // What must come through a round trip untouched: our profiles' rows, addresses, cards and
  // logins, and the mailboxes their tasks use.
  const ids = desired.profiles.map((d) => Number(d.key.replace("backup-", "")));
  const list = ids.join(",") || "-1";
  const vaultRows = (db: ShikariDb) =>
    [
      rows(db, `SELECT * FROM profile WHERE id IN (${list}) ORDER BY id`),
      rows(
        db,
        `SELECT * FROM address WHERE id IN (SELECT shipping_address_id FROM profile WHERE id IN (${list})
           UNION SELECT billing_address_id FROM profile WHERE id IN (${list})) ORDER BY id`,
      ),
      rows(
        db,
        `SELECT * FROM credit_card WHERE id IN (SELECT credit_card_id FROM profile WHERE id IN (${list})) ORDER BY id`,
      ),
      rows(
        db,
        `SELECT * FROM account WHERE id IN (${desired.profiles.map((d) => loginFor(snapshot, d.email)?.id ?? -1).join(",") || "-1"}) ORDER BY id`,
      ),
      rows(
        db,
        `SELECT * FROM imap_account WHERE id IN (SELECT imap_account_id FROM task WHERE profile_id IN (${list})) ORDER BY id`,
      ),
    ].join("\n");
  const vaultBefore = vaultRows(original.db);

  // --- 1. round trip -------------------------------------------------------
  console.log("\n1. Round trip");
  const trip = buildFrom(SQL, bytes, desired, base);
  console.log(`  built in ${trip.ms} ms`);
  printDiff(trip.diff);
  describe(trip.report);
  check(
    vaultRows(trip.open.db) === vaultBefore,
    "our profiles, addresses, cards, logins, mailboxes unchanged",
  );
  check(
    trip.report.profiles.updated.length === 0 &&
      trip.report.profiles.added.length === 0 &&
      trip.report.profiles.activated.length === 0,
    "no profile reported new, updated or activated",
  );
  check(trip.report.accounts.updated.length === 0, "no password reported changed");
  check(trip.report.checkout.added.length === 0, "no checkout task added");
  check(
    trip.report.checkout.changed.every((c) => c.added.length === 0 && c.removed.length === 0),
    `no checkout task's products changed (${trip.report.checkout.changed.length} only moved or re-grouped)`,
  );
  check(
    trip.report.profiles.deactivated.every(
      (l) => l.why?.startsWith("a second copy") || lineOnly.has(l.name),
    ),
    `only second copies deactivated, and profiles that ran only the line (${trip.report.profiles.deactivated.length}; ${lineOnly.size} ran only the line)`,
  );
  const tripMisc = trip.report.misc;
  check(
    !MISC ||
      !tripMisc ||
      (tripMisc.checkout.added.length === 0 &&
        tripMisc.checkout.removed.length === 0 &&
        tripMisc.checkout.changed.every((c) => c.added.length === 0 && c.removed.length === 0)),
    `"${MISC_GROUP}" kept task for task (${tripMisc?.checkout.changed.length ?? 0} only moved or re-proxied)`,
  );
  check(
    untouchable(trip.open.db, snapshot, kept) === before,
    "nothing outside the Target side touched",
  );
  check(
    trip.report.checkout.changed.every((c) => c.qty.length === 0),
    "no product's qty changed",
  );
  check(
    trip.report.raffles.groups.every((g) => g.added.length === 0 && g.removed.length === 0),
    `nobody given a raffle task or losing one (${trip.report.raffles.groups.length} raffle groups)`,
  );
  check(
    standing(trip.open.db) === standing(original.db),
    "everyone entered in the raffles they were, and what Shikari has run still counted as run",
  );
  const entriesAfter = entryRows(trip.open.db);
  check(
    entriesAfter.every((row) => entriesBefore.has(row)),
    `every raffle task one the backup had: same profile or login, browser, state and options (${entriesBefore.size} -> ${entriesAfter.length})`,
  );
  // An entry Shikari has run and that still says "enter", in either place, is switched over --
  // and only those are: one already checking, task and product row, isn't touched.
  const keptIds = new Set(drawTasks(trip.open.db).map((t) => t.id));
  const toSwitch = entriesHad.filter(
    (t) =>
      keptIds.has(t.id) &&
      !t.fresh &&
      (t.kind !== CHECKING || t.products.some((x) => lower(x.method) !== CHECKING)),
  ).length;
  const switched = trip.report.raffles.groups.reduce((n, g) => n + g.switched, 0);
  check(
    switched === toSwitch,
    `${toSwitch} entries Shikari has run switched to checking their status (reported: ${switched})`,
  );
  const named = trip.report.raffles.groups.reduce((n, g) => n + g.won.length, 0);
  check(
    named === [...wonBy].filter((win) => ours.has(win.split("|")[0])).length,
    `every win's checkout named on its group's line (${named})`,
  );
  checkFile(SQL, original, trip, desired, settings);
  trip.open.db.close();

  // --- 2. a drop -----------------------------------------------------------
  console.log("\n2. A drop");
  const edited = structuredClone(desired);
  const [first, second] = edited.profiles;
  if (first) {
    first.card = { ...first.card, number: "4012888888881881", expYear: first.card.expYear + 1 };
    first.pending = { fields: ["card"] };
  }
  const idle = second && second.skus.length > 0 ? second.name : null;
  if (second) second.skus = []; // switched everything off
  const extra = Array.from({ length: 35 }, (_, i) => String(96000000 + i));
  edited.products.push(
    ...extra.map((sku) => ({ sku, name: sku, setName: "Synthetic", misc: false, maxQty: null })),
  );
  for (const p of edited.profiles.slice(2, 12)) p.skus = [...p.skus, ...extra];
  // One profile taken off this instance -- Instance 2 runs it now.
  const [moved] = edited.profiles.splice(3, 1);
  if (moved) {
    const entry = edited.known.find((k) => k.name === moved.name);
    if (entry) Object.assign(entry, { why: "member", instance: 2 });
  }
  // Qty picks: one product at 1 on one profile; everything at 4 on another -- which a member
  // may pick past any product's limit; and a 12, past the most a member can pick, on a third.
  const qtyOne = edited.profiles[2];
  const qtyAll = edited.profiles[4];
  const qtyOver = edited.profiles[6];
  if (qtyOne?.skus[0]) qtyOne.qty = { ...qtyOne.qty, [qtyOne.skus[0]]: 1 };
  if (qtyAll) qtyAll.qty = Object.fromEntries(qtyAll.skus.map((sku) => [sku, 4]));
  if (qtyOver?.skus[0]) qtyOver.qty = { ...qtyOver.qty, [qtyOver.skus[0]]: 12 };
  if (first) {
    edited.profiles.push({
      ...structuredClone(first),
      key: "new-member",
      name: "verify-new - 1",
      email: "verify-new-1@example.invalid",
      mailbox: {
        server: "imap.example.invalid",
        port: 993,
        username: "verify-new@example.invalid",
        password: "x",
      },
      pending: null,
    });
    edited.known.push({ name: "verify-new - 1", email: "verify-new-1@example.invalid", why: null });
  }
  // Raffles: one profile already entered withdraws, and a few are entered in the eleven the site
  // lists now -- the new member is entered wherever the profile it copies is.
  const withdrawn = edited.profiles.find(
    (p) => p !== first && p !== second && entersIn(p).length > 0,
  );
  // Where it has an entry to take out: a win's checkout stays where the operator put it.
  const withdrewFrom = withdrawn ? entersIn(withdrawn) : [];
  if (withdrawn) withdrawn.raffles = [];
  // A raffle-only login of the first member's, entered in a raffle the backup already has.
  const RAFFLE_LOGIN = "verify-raffle-only@example.invalid";
  const loginRaffle = edited.raffles[0];
  if (first && loginRaffle) {
    edited.raffleLogins.push({
      key: "verify-raffle-only",
      ownerId: first.ownerId,
      ownerName: first.ownerName,
      email: RAFFLE_LOGIN,
      password: "x",
      mailbox: {
        server: "imap.example.invalid",
        port: 993,
        username: "verify-raffle@example.invalid",
        password: "x",
      },
      raffles: [loginRaffle.sku],
    });
    edited.knownLogins.push({ email: RAFFLE_LOGIN, why: null });
  }
  const newRaffles = Array.from({ length: RAFFLES_PER_TASK + 1 }, (_, i) => String(96100000 + i));
  edited.raffles.push(...newRaffles.map((sku) => ({ sku, name: `Synthetic raffle ${sku}` })));
  // Three already in a raffle, whose task there may have run, and three more.
  const others = edited.profiles.filter((p) => p !== first && p !== second && p !== withdrawn);
  const newEntrants = [
    ...new Set([
      ...others.filter((p) => entersIn(p).length > 0).slice(0, 3),
      ...others.slice(3, 6),
    ]),
  ];
  for (const p of newEntrants) p.raffles = [...p.raffles, ...newRaffles];

  // The list the checkout tasks use, swapped for one 10% shorter.
  const swapped =
    snapshot.proxyGroups.find((g) => g.id === settings.checkoutProxyGroupId) ??
    snapshot.proxyGroups.find((g) => g.proxies.length > 1000) ??
    snapshot.proxyGroups.at(-1)!;
  const swap = Array.from({ length: Math.floor(swapped.proxies.length * 0.9) }, (_, i) => ({
    host: "proxy.example.invalid",
    port: 10000 + (i % 50000),
    username: `u${i}`,
    password: `p${i}`,
  }));

  const dropOptions = { ...base, proxyLists: [{ groupId: swapped.id, proxies: swap }] };
  const drop = buildFrom(SQL, bytes, edited, dropOptions);
  console.log(`  built in ${drop.ms} ms`);
  printDiff(drop.diff);
  describe(drop.report);
  console.log(
    `  proxies ${swapped.name} ${drop.report.proxies[0]?.before} -> ${drop.report.proxies[0]?.after}, ${drop.report.proxies[0]?.browsersMoved} browsers re-pinned`,
  );
  const p = drop.report.profiles;
  check(
    p.updated.some((l) => l.name === first?.name && l.fields?.includes("card")),
    "changed card reported as updated",
  );
  check(
    p.added.some((l) => l.name === "verify-new - 1"),
    "new profile reported as new",
  );
  check(
    !moved ||
      p.deactivated.some((l) => l.name === moved.name && l.why === "runs on Shikari 2") ||
      p.removed.some((l) => l.name === moved.name && l.why === "runs on Shikari 2"),
    "profile moved to another instance taken out, with where it went",
  );
  check(
    !moved || drop.report.checkout.removed.some((t) => t.profile === moved.name),
    "and its checkout task removed",
  );
  check(
    !idle ||
      p.deactivated.some(
        (l) =>
          l.name === idle &&
          l.why === (second?.raffles.length ? "entered in raffles only" : "picked no products"),
      ),
    "profile with no products reported as deactivated",
  );
  // How a file stands for one entrant: the raffles its tasks hold, by whether they've been run.
  // Whose each is, by address -- none for an account-only task signing in with a full profile's
  // login, which is the operator's own ("TEST - Account Only Raffle").
  const raffleOnly = new Set(edited.raffleLogins.map((l) => lower(l.email)));
  const entrant = (t: { email: string; login: string }) =>
    t.email || (raffleOnly.has(t.login) ? t.login : "");
  const dropDraws = drawTasks(drop.open.db).filter((t) => t.entry);
  const heldBy = (email: string, run: boolean) =>
    dropDraws
      .filter((t) => entrant(t) === lower(email) && t.fresh !== run)
      .flatMap((t) => t.products.map((x) => x.data));
  check(
    newEntrants.every((p) => newRaffles.every((sku) => heldBy(p.email, false).includes(sku))),
    `${newRaffles.length} new raffles set to enter for each of ${newEntrants.length} profiles`,
  );
  check(
    newEntrants.every((p) => {
      const had = new Set(
        entriesHad
          .filter((t) => t.email === lower(p.email) && !t.fresh)
          .flatMap((t) => t.products.map((x) => x.data)),
      );
      return [...had].every((sku) => heldBy(p.email, true).includes(sku));
    }),
    "and the raffles they were in already go on checking, not entered again",
  );
  check(
    !withdrawn ||
      withdrewFrom.every(
        (sku) => ![true, false].some((run) => heldBy(withdrawn.email, run).includes(sku)),
      ),
    `an entry withdrawn (${withdrawn?.name ?? "none"}) taken out`,
  );
  check(
    !moved || !dropDraws.some((t) => t.email === lower(moved.email)),
    "the moved profile's entries went with it",
  );
  check(
    !first ||
      first.raffles.every((sku) => heldBy("verify-new-1@example.invalid", false).includes(sku)),
    "the new member entered where the profile it copies is",
  );
  if (first && loginRaffle) {
    const label = `${RAFFLE_LOGIN} (raffle only)`;
    if (snapshot.taskAccounts) {
      const task = drop.open.db.get<{ profile_id: number | null; box: string | null }>(
        `SELECT t.profile_id, m.username AS box FROM task t JOIN account a ON a.id = t.account_id
           LEFT JOIN imap_account m ON m.id = t.imap_account_id
          WHERE a.username = ? AND a.website_id = ?`,
        [RAFFLE_LOGIN, snapshot.targetWebsiteId],
      );
      check(
        heldBy(RAFFLE_LOGIN, false).includes(loginRaffle.sku) &&
          drop.report.raffles.groups.some((g) => g.added.some((l) => l.startsWith(RAFFLE_LOGIN))) &&
          task?.profile_id === null &&
          task.box === "verify-raffle@example.invalid",
        "a raffle-only login entered with an account-only entry, reading its mailbox",
      );
      check(drop.report.accounts.added.includes(label), "and a login made for it to sign in with");
      // Shaped like the backup's own account-only entries, where it has any to copy.
      const shape = drawsBefore.some((t) => t.login !== "") ? "copied" : "profile";
      check(
        drop.report.raffles.loginTemplate === shape,
        `its entry shaped ${shape === "copied" ? "like the backup's own account-only entries" : "like a profile's"} (${drop.report.raffles.loginTemplate})`,
      );
    } else {
      check(
        drop.report.raffles.missingLogin.some((l) => l.startsWith(`${RAFFLE_LOGIN} (this Shikari`)),
        "a raffle-only login given no entry: this Shikari can't enter with a login alone",
      );
    }
  }
  check(
    !moved ||
      !drop.open.db.get("SELECT 1 FROM account WHERE website_id = ? AND lower(username) = ?", [
        snapshot.targetWebsiteId,
        lower(moved.email),
      ]),
    "its login removed with it",
  );
  check(
    untouchable(drop.open.db, snapshot, kept) === before,
    "nothing outside the Target side touched",
  );
  if (drop.report.wipes.added.length > 0) {
    const wipe = drop.open.db.get<{
      type: string | null;
      flow_key: string | null;
      target_kind: string | null;
      proxy_group_id: number | null;
    }>(
      `SELECT t.type, t.flow_key, t.target_kind, b.proxy_group_id
         FROM task t JOIN task_group g ON g.id = t.task_group_id JOIN browser b ON b.id = t.browser_id
        WHERE g.name = ? LIMIT 1`,
      [UPDATES_GROUP],
    );
    check(Boolean(wipe), `a wipe was made in "${UPDATES_GROUP}" (${drop.report.wipes.template})`);
    check(
      wipe?.type === "Wipe Account" &&
        wipe.flow_key === "wipe_account" &&
        wipe.target_kind === null,
      "the wipe has Shikari's shape (target_kind NULL, not '')",
    );
    check(
      wipe?.proxy_group_id === null ||
        snapshot.proxyGroups.some((g) => g.id === wipe?.proxy_group_id),
      "the wipe's browser is in a proxy group that exists",
    );
  }
  // A wipe for every profile the drop added, or whose card, address or login it changed, and
  // every one with an unconfirmed change -- and no other.
  const dueWipes = new Set([
    ...drop.report.profiles.added.map((line) => line.name),
    ...drop.report.profiles.updated
      .filter((line) =>
        (line.fields ?? []).some((f) => f !== "profile name" && !f.startsWith("moved from")),
      )
      .map((line) => line.name),
    ...edited.profiles.filter((p) => p.pending).map((p) => p.name),
  ]);
  const madeWipes = drop.report.wipes.added.map((line) => line.name);
  check(
    madeWipes.length === dueWipes.size && madeWipes.every((name) => dueWipes.has(name)),
    `a wipe for each profile added, changed or unconfirmed, and no other (${madeWipes.join(", ") || "none"})`,
  );
  const qtyChanges = drop.report.checkout.changed.flatMap((t) =>
    t.qty.map((q) => ({ profile: t.profile, ...q })),
  );
  const qtyChanged = (name: string | undefined, to: number) =>
    qtyChanges.some((q) => q.profile === name && q.to === to);
  check(
    !qtyOne?.skus[0] || qtyChanged(qtyOne.name, 1),
    `a qty of 1 picked on ${qtyOne?.name} reported on its task`,
  );
  check(
    !qtyAll?.skus.length || qtyChanged(qtyAll.name, 4),
    `a qty of 4 on everything ${qtyAll?.name} runs reported`,
  );
  check(
    !qtyOver?.skus[0] || qtyChanged(qtyOver.name, MAX_QTY),
    `${qtyOver?.name}'s 12 runs at ${MAX_QTY}, the most a member can pick`,
  );
  check(
    qtyChanges.every((q) => q.to !== null && q.to >= 1 && q.to <= MAX_QTY),
    `no product of ours set past ${MAX_QTY}, or to none`,
  );
  const out = checkFile(SQL, original, drop, edited, settings);
  drop.open.db.close();

  // --- 3. again --------------------------------------------------------------
  console.log("\n3. Again, on the drop's output");
  const again = buildFrom(SQL, out, edited, { ...dropOptions, proxyLists: [] });
  printDiff(again.diff);
  describe(again.report);
  const a = again.report;
  check(
    a.profiles.added.length +
      a.profiles.updated.length +
      a.profiles.activated.length +
      a.profiles.deactivated.length +
      a.profiles.removed.length ===
      0,
    "no profile changes the second time",
  );
  check(
    a.accounts.removed + a.imap.removed + a.strays === 0 &&
      a.groupsRemoved.profile.length + a.groupsRemoved.task.length === 0,
    "nothing left to clean up",
  );
  // Kept: the drop's new wipes, and any the backup held that Shikari hadn't run yet either.
  check(
    a.wipes.added.length === 0 &&
      a.wipes.removed === 0 &&
      a.wipes.kept.map((line) => line.name).join("|") ===
        [...drop.report.wipes.kept, ...drop.report.wipes.added].map((line) => line.name).join("|"),
    `the drop's wipes, not run yet, kept as they were (${a.wipes.kept.length})`,
  );
  const aMisc = a.misc
    ? a.misc.checkout.added.length + a.misc.checkout.changed.length + a.misc.checkout.removed.length
    : 0;
  check(
    a.checkout.added.length + a.checkout.changed.length + a.checkout.removed.length + aMisc === 0,
    `no checkout task changes the second time, in either group`,
  );
  check(
    a.raffles.groups.every(
      (g) =>
        !g.created &&
        !g.renamedFrom &&
        g.added.length + g.changed.length + g.removed.length + g.merged + g.switched === 0,
    ) && a.raffles.removed.length === 0,
    `no raffle entry changes the second time (${a.raffles.groups.reduce((n, g) => n + g.unchanged, 0)} entries)`,
  );
  // The entries the drop made haven't been run, so they still have a drawing to enter.
  const stillEntering = a.raffles.groups.reduce((n, g) => n + g.entering, 0);
  check(
    stillEntering === drop.report.raffles.groups.reduce((n, g) => n + g.entering, 0),
    `entries nobody has run yet still set to enter (${stillEntering})`,
  );

  // --- 4. the wipes run -------------------------------------------------------
  console.log("\n4. Again, once Shikari has run the wipes and the raffles");
  const updates = findGroup(readSnapshot(again.open.db).taskGroups, UPDATES_GROUP);
  // What Shikari does to a task it starts: stamps the row, and keeps what it picked up.
  const ran = updates
    ? again.open.db.run(
        `UPDATE task SET updated_at = '2026-12-12 20:00:00.000000', state = '{"ffid": "run"}'
          WHERE task_group_id = ?`,
        [updates.id],
      )
    : 0;
  const entering = drawTasks(again.open.db).filter((t) => t.entry && t.fresh);
  again.open.db.run(
    `UPDATE task SET updated_at = '2026-12-12 20:00:00.000000', state = '{"ffid": "run"}'
      WHERE id IN (${entering.map((t) => t.id).join(",") || "-1"})`,
  );
  const afterRun = buildFrom(SQL, backupBytes(again.open), edited, {
    ...dropOptions,
    proxyLists: [],
  });
  describe(afterRun.report);
  const ofOurs = (db: ShikariDb) => {
    const emails = new Set([...edited.profiles, ...edited.raffleLogins].map((x) => lower(x.email)));
    return drawTasks(db).filter((t) => t.entry && emails.has(entrant(t)));
  };
  const together = ofOurs(afterRun.open.db);
  const held = (list: typeof together) =>
    JSON.stringify(
      list.flatMap((t) => t.products.map((x) => `${t.email || t.login}|${x.data}`)).sort(),
    );
  check(
    held(together) === held(ofOurs(again.open.db)),
    "nobody's raffles lost or doubled by bringing them together",
  );
  check(
    together.every((t) => !t.fresh && t.kind === CHECKING) &&
      new Set(together.map((t) => `${t.email || t.login}|${t.group}`)).size === together.length,
    `every raffle entered and checking, one task per entrant per group (${together.length})`,
  );
  again.open.db.close();
  const w = afterRun.report.wipes;
  const sorted = (names: string[]) => [...names].sort().join("|");
  const stillUnconfirmed = edited.profiles.filter((p) => p.pending).map((p) => p.name);
  check(
    w.removed === ran && w.kept.length === 0,
    `every wipe Shikari has run cleared (${w.removed} of ${ran})`,
  );
  check(
    sorted(w.added.map((line) => line.name)) === sorted(stillUnconfirmed) &&
      (w.added.length === 0 || w.template === "copied"),
    `a new one only where a change is still unconfirmed (${w.added.map((line) => line.name).join(", ") || "none"})`,
  );
  afterRun.open.db.close();

  if (OUT) {
    writeFileSync(OUT, out);
    console.log(`\nEdited copy written to ${OUT}`);
  }

  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
