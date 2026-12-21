import { STANDARD_QTY } from "@/lib/products/qty";
import { jsonObject } from "@/lib/shikari/format";
import { checkShikariSchema, hasTaskAccounts, hasTaskOrder } from "@/lib/shikari/schema";
import type { ShikariDb } from "@/lib/shikari/sqlite";
import type { TaskSettings } from "@/lib/shikari/types";

/**
 * Everything the export needs from a backup, read once.
 *
 * Secrets are read too -- card numbers, passwords -- because deciding whether a card
 * CHANGED means comparing it. They stay in the operator's browser memory, like the file
 * they came from, and the summary the page renders carries none of them.
 */

export type SProfileGroup = { id: number; name: string; orderIndex: number };
export type SProfile = {
  id: number;
  name: string;
  email: string;
  groupId: number;
  shippingId: number;
  billingId: number | null;
  cardId: number;
};
export type SAddress = {
  id: number;
  firstName: string;
  lastName: string;
  street: string;
  street2: string;
  city: string;
  state: string;
  zip: string;
  country: string;
  phone: string;
};
export type SCard = {
  id: number;
  number: string;
  expMonth: number | null;
  expYear: number | null;
  cvv: string;
};
export type SAccount = {
  id: number;
  username: string;
  password: string;
  websiteId: number;
  /** Logged in: Shikari holds a session for it, which is what an export must never lose. */
  signedIn: boolean;
};
export type SImap = {
  id: number;
  server: string;
  port: number | null;
  username: string;
  password: string;
  enabled: boolean;
};
export type SProxy = {
  id: number;
  host: string;
  port: number;
  username: string | null;
  password: string | null;
};
export type SProxyGroup = { id: number; name: string; orderIndex: number; proxies: SProxy[] };
export type STaskGroup = { id: number; name: string; orderIndex: number };
/**
 * The text columns stay NULL where Shikari left them NULL. A Wipe Account task's
 * `target_kind` is NULL, not "", and a copy has to say the same thing its original did.
 */
export type STask = {
  id: number;
  groupId: number | null;
  type: string | null;
  flowKey: string | null;
  targetKind: string | null;
  websiteId: number;
  profileId: number | null;
  /**
   * The Target account an ACCOUNT-ONLY entry signs in with (task.account_id): a Draw task with
   * no profile, which is how Shikari enters a raffle-only login. Never set beside a profile.
   * Null on every other task, and on every task of a backup from before it (hasTaskAccounts).
   */
  accountId: number | null;
  browserId: number;
  imapId: number | null;
  genericData: string | null;
  options: string | null;
  state: string | null;
  /** When Shikari last saved it -- null on a task it has never touched. See untouched. */
  updatedAt: string | null;
};
export type SProduct = {
  id: number;
  taskId: number | null;
  method: string;
  data: string;
  qty: number | null;
};
export type SBrowser = {
  id: number;
  proxyGroupId: number | null;
  proxyId: number | null;
  fingerprint: string;
  cookieJarId: number | null;
};

export type ShikariSnapshot = {
  version: string | null;
  /** Target's id in Shikari's own (code-side) website table: 5 in every backup seen. */
  targetWebsiteId: number;
  profileGroups: SProfileGroup[];
  profiles: SProfile[];
  addresses: Map<number, SAddress>;
  cards: Map<number, SCard>;
  accounts: SAccount[];
  imap: SImap[];
  proxyGroups: SProxyGroup[];
  taskGroups: STaskGroup[];
  /**
   * Whether tasks have a place in their group (`order_index`) or are listed by id -- see
   * hasTaskOrder.
   */
  taskOrder: boolean;
  /** Whether a task can sign in with an account and no profile -- see hasTaskAccounts. */
  taskAccounts: boolean;
  /**
   * In the order they were made, by id -- which since drag-and-drop isn't always the order
   * Shikari lists them in. A watchdog matched to a product list by its position here keeps
   * its list however it was dragged.
   */
  tasks: STask[];
  products: SProduct[];
  browsers: Map<number, SBrowser>;
};

const text = (value: unknown): string =>
  value === null || value === undefined ? "" : String(value);
const textOrNull = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);
const intOrNull = (value: unknown): number | null =>
  value === null || value === undefined || value === "" ? null : Number(value);

export const lower = (value: string | null | undefined): string =>
  String(value ?? "")
    .trim()
    .toLowerCase();

// --- what kind of task a row is ------------------------------------------------------
// Matched on both columns: `type` is what Shikari shows ("Checkout") and `flow_key` what it
// runs ("checkout"). Either saying so is enough.

export const isCheckout = (task: STask) =>
  lower(task.type) === "checkout" || lower(task.flowKey) === "checkout";
export const isWatchdog = (task: STask) =>
  lower(task.type) === "watchdog" || lower(task.flowKey) === "watchdog";
export const isRemoteWatchdog = (task: STask) =>
  isWatchdog(task) && lower(task.targetKind) === "remote";
/**
 * A Wipe Account task: type "Wipe Account", flow "wipe_account" in the main instance's 38.
 * Matched on the word rather than the exact spelling, and the export copies whichever one
 * the instance already has rather than writing its own -- see the wipe section of build.ts.
 */
export const isWipe = (task: STask) =>
  /wipe/.test(lower(task.type)) || /wipe/.test(lower(task.flowKey));
/**
 * A raffle task: type "Draw", flow "draw". Matched exactly, not on the word: Walmart's raffle
 * tasks are "Draw Joiner" / "draw_joiner", and never the export's. What one DOES is its mode --
 * see DRAW_ENTRY.
 */
export const isDraw = (task: STask) =>
  lower(task.type) === "draw" || lower(task.flowKey) === "draw";

/**
 * What a Draw task does. Shikari keeps it twice, the same word in both places: the task's
 * `target_kind`, which is the task type its own list shows, and its product row's
 * `target_method`.
 *
 *   drawing_entry     "Enter drawing": signs in and enters the drawing for its TCIN
 *   drawing_status    "Check drawing status": signs in and reads how the entry did
 *   drawing_checkout  a win's checkout: the one whose product row has a qty
 *
 * The first two are a raffle ENTRY, which the export builds, keeps and switches from one to the
 * other. A win's checkout is the operator's own -- a winner's entry, moved into "Target Raffle
 * Wins" and switched over by hand (both in the 2026-12-12 backup were) -- and never the
 * export's to move, rewrite or take out.
 */
export const DRAW_ENTRY = "drawing_entry";
export const DRAW_STATUS = "drawing_status";
export const DRAW_CHECKOUT = "drawing_checkout";

export type DrawMode = typeof DRAW_ENTRY | typeof DRAW_STATUS;

const ENTRY_MODES = new Set<string>([DRAW_ENTRY, DRAW_STATUS]);

/**
 * Whether a Draw task is a raffle entry -- entering, or checking how it went -- going by both
 * places Shikari says so: its own kind, and every product row's method (`methods`). The two may
 * disagree between themselves (exports before 2026-12-12 left over 700 entries on
 * "drawing_status" with a "drawing_entry" product), but a task saying anything else anywhere
 * -- a win's checkout, a kind no backup has shown yet -- isn't one, and is left exactly as it
 * is.
 */
export function isDrawEntry(task: STask, methods: string[]): boolean {
  return (
    isDraw(task) &&
    ENTRY_MODES.has(lower(task.targetKind)) &&
    methods.every((method) => ENTRY_MODES.has(lower(method)))
  );
}

/**
 * Whether Shikari has ever started a task. It keeps what it picks up on the way in under
 * `state` -- `px` and `ffid` on every one of the 1,241 Draw tasks in the 2026-12-12 backup,
 * each of which had been run -- and a task the export makes starts with "{}".
 *
 * Anything there that isn't an empty object counts as started: when in doubt a task is left
 * checking its status, never sent to enter twice.
 */
export function neverStarted(task: STask): boolean {
  const state = task.state?.trim() ?? "";
  if (state === "" || state === "null") return true;
  try {
    const parsed: unknown = JSON.parse(state);
    return (
      parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      Object.keys(parsed).length === 0
    );
  } catch {
    return false;
  }
}

/**
 * Whether Shikari has never done anything with a task: not started it, stopped it, or had it
 * edited. It stamps `updated_at` every time it saves a task, and the export makes tasks without
 * one and never stamps a wipe. In the 2026-12-12 backup every task with no stamp -- 37, all made
 * by exports -- also had an empty state and an empty cookie jar, while every one that had run
 * carried a stamp. Both have to say so: a stamp, or anything in `state`, and Shikari has had it.
 */
export function untouched(task: STask): boolean {
  return task.updatedAt === null && neverStarted(task);
}

/**
 * The group names the export works with. Looked up by `groupKey`, so "Target - Paused" and
 * "Target Paused" are one group: the instances spell them differently, and a near-miss would
 * mean a second, empty group created beside the real one.
 */
export const TARGET_GROUP = "Target";
export const UPDATES_GROUP = "Target - Profile Updates";
export const PAUSED_PROFILE_GROUP = "Target - Paused";

/**
 * The task group the Miscellaneous line's picks run from (see MISC_LINE), apart from everything
 * else in "Target": its drops come at their own times, so its tasks are started and stopped on
 * their own. Built like "Target" on an instance set to run the line (Sections.misc), emptied
 * on one that leaves it to Valor; taken out never, so it's there for the next drop.
 */
export const MISC_GROUP = "Target - Miscellaneous";

/** A group name with case, spaces and punctuation ignored: "Target - Paused" -> "targetpaused". */
export function groupKey(name: string | null | undefined): string {
  return lower(name).replace(/[^a-z0-9]/g, "");
}

/**
 * Raffle task groups: one per raffle, named for its product's TCIN -- "Target Raffle
 * 1012850572". By SKU rather than product name because Shikari's task_group.name is a
 * VARCHAR(25), and "Target - Raffle - " leaves no room for a name; a TCIN also never changes,
 * so neither does the group.
 *
 * A group whose name starts that way, however it's spelled -- "Target - Raffle", set up by hand
 * -- is a raffle group too: the export finds a raffle's group by its name, or failing that by
 * the TCIN its entries are for, and takes a group out once no raffle on the site needs it.
 *
 * WINS_GROUP starts that way as well, and is no raffle's: see there.
 */
export const RAFFLE_GROUP = "Target Raffle";

/**
 * Where the operator checks out the entries that won: a winner's Draw task is moved in here
 * from its raffle's group and switched to a checkout (DRAW_CHECKOUT), by hand. The group and
 * everything in it are theirs -- never claimed for a raffle, renamed or taken out, and no task
 * in it is an entry, whatever it says it does: one moved in and not yet switched over is on
 * its way to being a checkout, not something to move back.
 */
export const WINS_GROUP = "Target Raffle Wins";

/** "Target Raffle 1012850572"; "Raffle 1012850572" for a TCIN too long to fit the 25. */
export function raffleGroupName(sku: string): string {
  const name = `${RAFFLE_GROUP} ${sku}`;
  return name.length <= 25 ? name : `Raffle ${sku}`.slice(0, 25);
}

export function isRaffleGroupName(name: string | null | undefined): boolean {
  return groupKey(name).startsWith(groupKey(RAFFLE_GROUP));
}

export function findGroup<T extends { name: string }>(groups: T[], name: string): T | undefined {
  return groups.find((g) => groupKey(g.name) === groupKey(name));
}

/**
 * A profile group on the Target side, by its name: "Target - Secondary", "Crisp Target".
 * Profiles belong to no retailer in Shikari -- one row serves every site -- so the name the
 * operator gave the group is the only thing that says whose side it is on.
 */
export function isTargetGroupName(name: string | null | undefined): boolean {
  return groupKey(name).includes("target");
}

export type TargetGroups = {
  /** The profile group whose profiles the export runs: "Target". Null until there is one. */
  profiles: SProfileGroup | null;
  /**
   * Where profiles not being run used to be parked, by hand or by earlier exports. Null when
   * there is none. A clean export empties it -- what isn't running isn't kept -- and takes
   * it out.
   */
  paused: SProfileGroup | null;
  /** Ids of every profile in those two: the only profiles the export ever matches. */
  candidates: Set<number>;
  /**
   * The task group the export rebuilds as "Target": the one already called that, or failing
   * that the one holding most of the Target profiles' checkout tasks -- "Target - All
   * Products" on the main instance -- never MISC_GROUP, which is a group of its own. Null
   * when there are no such tasks to go by.
   */
  tasks: STaskGroup | null;
};

/**
 * Which groups are the export's, in a backup it didn't build.
 *
 * ONLY THE "Target" PROFILE GROUP (and its paused group) is ever matched against the vault.
 * One instance holds Walmart profiles too -- 131 of whose emails, and 141 of whose names, are
 * the same as a Target profile's, because members reuse both across retailers -- along with
 * other runners' profiles ("Crisp Target") and deliberately parked ones ("Target -
 * Secondary"). Matching across all of them would rewrite a member's Walmart profile with
 * their Target card, or delete somebody else's member. Another Target group is cleared out
 * only when the operator says so (see defaultGroupChoice); anything not Target, never.
 */
export function targetGroups(snapshot: ShikariSnapshot): TargetGroups {
  const profiles = findGroup(snapshot.profileGroups, TARGET_GROUP) ?? null;
  const paused = findGroup(snapshot.profileGroups, PAUSED_PROFILE_GROUP) ?? null;
  const candidates = new Set(
    snapshot.profiles
      .filter((p) => p.groupId === profiles?.id || p.groupId === paused?.id)
      .map((p) => p.id),
  );

  const named = findGroup(snapshot.taskGroups, TARGET_GROUP);
  if (named) return { profiles, paused, candidates, tasks: named };

  const misc = findGroup(snapshot.taskGroups, MISC_GROUP);
  const counts = new Map<number, number>();
  for (const task of snapshot.tasks) {
    if (!isCheckout(task) || task.websiteId !== snapshot.targetWebsiteId) continue;
    if (task.groupId === null || task.profileId === null || !candidates.has(task.profileId))
      continue;
    if (task.groupId === misc?.id) continue;
    counts.set(task.groupId, (counts.get(task.groupId) ?? 0) + 1);
  }
  const groups = new Map(snapshot.taskGroups.map((g) => [g.id, g]));
  const [best] = [...counts].sort(
    ([a, m], [b, n]) =>
      n - m || (groups.get(a)?.orderIndex ?? 0) - (groups.get(b)?.orderIndex ?? 0),
  );
  return { profiles, paused, candidates, tasks: best ? (groups.get(best[0]) ?? null) : null };
}

export function readSnapshot(db: ShikariDb): ShikariSnapshot {
  const schema = checkShikariSchema(db);

  const profiles = db.all("SELECT * FROM profile ORDER BY id").map((r) => ({
    id: Number(r.id),
    name: text(r.name),
    email: text(r.email),
    groupId: Number(r.profile_group_id),
    shippingId: Number(r.shipping_address_id),
    billingId: intOrNull(r.billing_address_id),
    cardId: Number(r.credit_card_id),
  }));

  const addresses = new Map<number, SAddress>();
  for (const r of db.all("SELECT * FROM address")) {
    addresses.set(Number(r.id), {
      id: Number(r.id),
      firstName: text(r.first_name),
      lastName: text(r.last_name),
      street: text(r.street),
      street2: text(r.street_2),
      city: text(r.city),
      state: text(r.state),
      zip: text(r.zip_code),
      country: text(r.country),
      phone: text(r.phone_number),
    });
  }

  const cards = new Map<number, SCard>();
  for (const r of db.all("SELECT * FROM credit_card")) {
    cards.set(Number(r.id), {
      id: Number(r.id),
      number: text(r.card_number),
      expMonth: intOrNull(r.expire_month),
      expYear: intOrNull(r.expire_year),
      cvv: text(r.cvv),
    });
  }

  const accounts = db
    .all(
      // A session is the thing to protect, so it is worth knowing which accounts have one.
      `SELECT id, username, password, website_id,
              (cookie_jar_id IS NOT NULL OR mobile_cookie_jar_id IS NOT NULL
               OR session_data NOT IN ('', '{}')) AS signed_in
         FROM account ORDER BY id`,
    )
    .map((r) => ({
      id: Number(r.id),
      username: text(r.username),
      password: text(r.password),
      websiteId: Number(r.website_id),
      signedIn: Number(r.signed_in) === 1,
    }));

  const imap = db.all("SELECT * FROM imap_account ORDER BY id").map((r) => ({
    id: Number(r.id),
    server: text(r.imap_server),
    port: intOrNull(r.port),
    username: text(r.username),
    password: text(r.password),
    enabled: Number(r.is_enabled) === 1,
  }));

  const proxiesByGroup = new Map<number, SProxy[]>();
  for (const r of db.all(
    "SELECT id, proxy_group_id, host, port, username, password FROM proxy ORDER BY id",
  )) {
    const group = Number(r.proxy_group_id);
    const list = proxiesByGroup.get(group) ?? [];
    list.push({
      id: Number(r.id),
      host: text(r.host),
      port: Number(r.port),
      username: r.username === null ? null : text(r.username),
      password: r.password === null ? null : text(r.password),
    });
    proxiesByGroup.set(group, list);
  }
  const proxyGroups = db
    .all("SELECT id, name, order_index FROM proxy_group ORDER BY order_index, id")
    .map((r) => ({
      id: Number(r.id),
      name: text(r.name),
      orderIndex: Number(r.order_index),
      proxies: proxiesByGroup.get(Number(r.id)) ?? [],
    }));

  const tasks = db.all("SELECT * FROM task ORDER BY id").map((r) => ({
    id: Number(r.id),
    groupId: intOrNull(r.task_group_id),
    type: textOrNull(r.type),
    flowKey: textOrNull(r.flow_key),
    targetKind: textOrNull(r.target_kind),
    websiteId: Number(r.website_id),
    profileId: intOrNull(r.profile_id),
    // Absent before Shikari 5eb2eec8afde, which reads as null: no task had one.
    accountId: intOrNull(r.account_id),
    browserId: Number(r.browser_id),
    imapId: intOrNull(r.imap_account_id),
    genericData: textOrNull(r.generic_data),
    options: textOrNull(r.options),
    state: textOrNull(r.state),
    updatedAt: textOrNull(r.updated_at),
  }));

  const browsers = new Map<number, SBrowser>();
  for (const r of db.all(
    "SELECT id, proxy_group_id, proxy_id, fingerprint_name, cookie_jar_id FROM browser",
  )) {
    browsers.set(Number(r.id), {
      id: Number(r.id),
      proxyGroupId: intOrNull(r.proxy_group_id),
      proxyId: intOrNull(r.proxy_id),
      fingerprint: text(r.fingerprint_name),
      cookieJarId: intOrNull(r.cookie_jar_id),
    });
  }

  return {
    version: schema.version,
    // From the tasks that watch TCINs, which only Target has: an instance running Walmart
    // has checkout tasks for both, and could have more of Walmart's.
    targetWebsiteId:
      mostCommon(tasks.filter((t) => lower(t.targetKind) === "tcins").map((t) => t.websiteId)) ?? 5,
    profileGroups: db
      .all("SELECT id, name, order_index FROM profile_group ORDER BY order_index, id")
      .map((r) => ({
        id: Number(r.id),
        name: text(r.name),
        orderIndex: Number(r.order_index),
      })),
    profiles,
    addresses,
    cards,
    accounts,
    imap,
    proxyGroups,
    taskGroups: db
      .all("SELECT id, name, order_index FROM task_group ORDER BY order_index, id")
      .map((r) => ({
        id: Number(r.id),
        name: text(r.name),
        orderIndex: Number(r.order_index),
      })),
    taskOrder: hasTaskOrder(db),
    taskAccounts: hasTaskAccounts(db),
    tasks,
    products: db
      .all("SELECT id, task_id, target_method, target_data, qty FROM target_product ORDER BY id")
      .map((r) => ({
        id: Number(r.id),
        taskId: intOrNull(r.task_id),
        method: text(r.target_method),
        data: text(r.target_data),
        qty: intOrNull(r.qty),
      })),
    browsers,
  };
}

/** The value that appears most, first-seen winning a tie; null for an empty list. */
export function mostCommon<T>(values: T[]): T | null {
  const counts = new Map<T, number>();
  let best: T | null = null;
  let most = 0;
  for (const value of values) {
    const n = (counts.get(value) ?? 0) + 1;
    counts.set(value, n);
    if (n > most) {
      most = n;
      best = value;
    }
  }
  return best;
}

/** A watchdog's check interval, from its options. */
export function checkInterval(task: STask): number | null {
  const value = jsonObject(task.options).check_interval;
  return typeof value === "number" ? value : null;
}

// ---------------------------------------------------------------------------
// What the operator sees on upload
// ---------------------------------------------------------------------------

export type BackupSummary = {
  version: string | null;
  /** The groups an export works in, as this backup has them -- see targetGroups. */
  target: {
    profileGroup: string | null;
    pausedGroup: string | null;
    taskGroup: string | null;
    /** Target profiles the export can match: the "Target" group and its paused group. */
    candidates: number;
  };
  counts: {
    profiles: number;
    accounts: number;
    signedIn: number;
    imap: number;
    proxies: number;
    tasks: number;
  };
  profileGroups: SummaryProfileGroup[];
  /** Profiles grouped by the member name they start with. */
  users: { name: string; profiles: { name: string; group: string }[] }[];
  proxyGroups: { id: number; name: string; count: number }[];
  taskGroups: {
    id: number;
    name: string;
    kinds: { kind: string; count: number }[];
    watchdogs: { remote: boolean; skus: number; interval: number | null }[];
    /** Distinct products across the group's checkout tasks. */
    checkoutSkus: number;
  }[];
};

/**
 * A profile group as the instance setup shows it:
 *
 *   target   "Target": keeps exactly this instance's active profiles
 *   paused   its paused group: emptied, then taken out
 *   other    another Target group ("Target - Secondary", "Crisp Target"): kept or cleared,
 *            the operator's choice -- see defaultGroupChoice
 *   outside  not Target at all ("Walmart"): never touched
 */
export type SummaryProfileGroup = {
  id: number;
  name: string;
  count: number;
  role: "target" | "paused" | "other" | "outside";
  /** Tasks that use the group's profiles, on any site: what "in use" means. */
  tasks: number;
};

/**
 * What an export does with another Target group unless told otherwise: clear it out when
 * nothing runs its profiles ("Target - Secondary", parked past the cap), keep it when
 * something does ("Crisp Target", another runner's, run from "MNs Target").
 */
export function defaultGroupChoice(group: SummaryProfileGroup): "keep" | "remove" {
  return group.role === "other" && group.tasks === 0 ? "remove" : "keep";
}

/** The operator's saved choice for a group, by name, or its default. Only "other" groups have one. */
export function groupChoice(
  group: SummaryProfileGroup,
  saved: Record<string, "keep" | "remove">,
): "keep" | "remove" {
  if (group.role !== "other") return "keep";
  return saved[groupKey(group.name)] ?? defaultGroupChoice(group);
}

/** The ids an export is told to clear, for one backup and one instance's saved choices. */
export function groupsToClear(
  summary: BackupSummary,
  saved: Record<string, "keep" | "remove">,
): number[] {
  return summary.profileGroups.filter((g) => groupChoice(g, saved) === "remove").map((g) => g.id);
}

/**
 * "azndeptrai - 6" -> "azndeptrai", "Target 11" -> "Target". The separator is required, so
 * a member whose name merely ends in digits ("kennethm321") keeps them.
 */
export function userOf(profileName: string): string {
  return profileName.replace(/(?:\s*-\s*|\s+)\d+$/, "").trim() || profileName;
}

export function summarize(snapshot: ShikariSnapshot): BackupSummary {
  const groupName = new Map(snapshot.profileGroups.map((g) => [g.id, g.name]));
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

  const users = new Map<string, { name: string; group: string }[]>();
  for (const profile of snapshot.profiles) {
    const user = userOf(profile.name);
    const list = users.get(user) ?? [];
    list.push({ name: profile.name, group: groupName.get(profile.groupId) ?? "—" });
    users.set(user, list);
  }

  const productsByTask = new Map<number, string[]>();
  for (const product of snapshot.products) {
    if (product.taskId === null) continue;
    productsByTask.set(product.taskId, [
      ...(productsByTask.get(product.taskId) ?? []),
      product.data,
    ]);
  }

  const target = targetGroups(snapshot);
  const groupOf = new Map(snapshot.profiles.map((p) => [p.id, p.groupId]));
  const tasksByGroup = new Map<number, number>();
  for (const task of snapshot.tasks) {
    const group = task.profileId === null ? undefined : groupOf.get(task.profileId);
    if (group !== undefined) tasksByGroup.set(group, (tasksByGroup.get(group) ?? 0) + 1);
  }
  const role = (g: SProfileGroup): SummaryProfileGroup["role"] =>
    g.id === target.profiles?.id
      ? "target"
      : g.id === target.paused?.id
        ? "paused"
        : isTargetGroupName(g.name)
          ? "other"
          : "outside";

  return {
    version: snapshot.version,
    target: {
      profileGroup: target.profiles?.name ?? null,
      pausedGroup: target.paused?.name ?? null,
      taskGroup: target.tasks?.name ?? null,
      candidates: target.candidates.size,
    },
    counts: {
      profiles: snapshot.profiles.length,
      accounts: snapshot.accounts.length,
      signedIn: snapshot.accounts.filter((a) => a.signedIn).length,
      imap: snapshot.imap.length,
      proxies: snapshot.proxyGroups.reduce((sum, g) => sum + g.proxies.length, 0),
      tasks: snapshot.tasks.length,
    },
    profileGroups: snapshot.profileGroups.map((g) => ({
      id: g.id,
      name: g.name,
      count: snapshot.profiles.filter((p) => p.groupId === g.id).length,
      role: role(g),
      tasks: tasksByGroup.get(g.id) ?? 0,
    })),
    users: [...users.entries()]
      .map(([name, profiles]) => ({
        name,
        profiles: profiles.sort((a, b) => collator.compare(a.name, b.name)),
      }))
      .sort((a, b) => collator.compare(a.name, b.name)),
    proxyGroups: snapshot.proxyGroups
      // Shikari's built-in "localhost" group (id -1) is no list anybody uploaded.
      .filter((g) => g.id >= 0)
      .map((g) => ({ id: g.id, name: g.name, count: g.proxies.length })),
    taskGroups: snapshot.taskGroups.map((group) => {
      const tasks = snapshot.tasks.filter((t) => t.groupId === group.id);
      const kinds = new Map<string, number>();
      for (const task of tasks) {
        const kind = isRemoteWatchdog(task)
          ? "Remote watchdog"
          : task.type || task.flowKey || "Task";
        kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
      }
      return {
        id: group.id,
        name: group.name,
        kinds: [...kinds.entries()].map(([kind, count]) => ({ kind, count })),
        watchdogs: tasks.filter(isWatchdog).map((task) => ({
          remote: isRemoteWatchdog(task),
          skus: productsByTask.get(task.id)?.length ?? 0,
          interval: checkInterval(task),
        })),
        checkoutSkus: new Set(
          tasks.filter(isCheckout).flatMap((t) => productsByTask.get(t.id) ?? []),
        ).size,
      };
    }),
  };
}

/**
 * The watchdogs on each product list, one per check interval, in ms. Two since 2026-10-06:
 * lists were set up by hand with a third at 5555, which an export now takes out.
 */
export const WATCHDOG_INTERVALS = [3333, 4444];

/**
 * The task settings the page pre-fills, so the operator only ever edits what they mean to
 * change: proxy groups as the backup has them now -- what "leave it as it is" means -- the
 * site's standard qty, and the standard watchdog layout, which an export brings every backup
 * to.
 *
 * The standard qty is the site's, not read from the backup: once members pick their own,
 * the qty most of a backup's products run at is theirs, and taking it for the standard would
 * hand their pick to everyone who made none.
 */
export function currentTaskSettings(snapshot: ShikariSnapshot): TaskSettings {
  const target = targetGroups(snapshot).tasks;
  const inTarget = snapshot.tasks.filter((t) => target && t.groupId === target.id);
  const checkouts = inTarget.filter(isCheckout);
  const watchdogs = inTarget.filter((t) => isWatchdog(t) && !isRemoteWatchdog(t));
  // A browser can point at a proxy group that has since been deleted -- 71 on the main
  // instance do -- and a setting that names one would move every browser into nothing.
  const live = new Set(snapshot.proxyGroups.map((g) => g.id));
  const browserGroup = (task: STask) => {
    const id = snapshot.browsers.get(task.browserId)?.proxyGroupId ?? null;
    return id !== null && live.has(id) ? id : null;
  };
  return {
    checkoutQty: STANDARD_QTY,
    checkoutProxyGroupId: mostCommon(checkouts.map(browserGroup).filter((id) => id !== null)),
    watchdogProxyGroupId: mostCommon(watchdogs.map(browserGroup).filter((id) => id !== null)),
    watchdogIntervals: [...WATCHDOG_INTERVALS],
    skusPerWatchdog: 30,
    remoteWatchdogs: Math.max(1, inTarget.filter(isRemoteWatchdog).length),
  };
}
