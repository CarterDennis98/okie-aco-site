import { runnableQty } from "@/lib/products/qty";
import {
  ACO_BACKUP,
  ACO_MAIN,
  DEFAULT_CATEGORY,
  PKC_TASK_GROUPS,
  TARGET_ACCOUNT_GROUP,
  TARGET_PROFILE_GROUP,
  TARGET_PROXY_GROUP,
  TARGET_TASK_GROUP,
  VALOR_VERSION,
  groupsNamed,
  isKnownValorVersion,
  newValorProfile,
  updateValorProfile,
  type ValorAccount,
  type ValorBackup,
  type ValorGroup,
  type ValorImap,
  type ValorProduct,
  type ValorProfile,
  type ValorTask,
  type ValorTaskGroup,
} from "@/lib/valor/format";
import {
  SKU_GROUP_DEFAULT_PROXY,
  SKU_GROUP_PREFIX,
  SKU_GROUP_TEMPLATE,
  comboKey,
  groupBySkus,
  isSkuGroupName,
  skuGroupKey,
  skuGroupName,
  type SkuCombo,
} from "@/lib/valor/sku-groups";
import type {
  DesiredMiscProfile,
  DesiredValorInstance,
  DesiredValorProfile,
  KnownValorProfile,
  MiscTaskLine,
  PkcTaskPlan,
  TaskGroupReport,
  ValorBuildOptions,
  ValorMailbox,
  ValorReport,
} from "@/lib/valor/types";

/**
 * Rewrites one Valor instance's backup from the vault, on a copy, CLEAN and IN PLACE -- the
 * Shikari export's rules (lib/shikari/build.ts), on Valor's file.
 *
 * POKÉMON CENTER, on both instances. "ACO Main" comes out holding exactly this instance's
 * main-bot profiles and "ACO Backup" its backup-bot ones. A profile already there keeps its
 * id -- every task holding it points at that. Profiles the vault doesn't put here come out,
 * with their tasks, and the review says why. Their tasks are built one of two ways, as the
 * operator chooses (PkcTaskPlan):
 *
 *   DEFAULT        each of the three task groups (PKC_TASK_GROUPS) holds one task per profile
 *                  of its group: the main-bot profiles' in "PKC ACO - ISP" and "PKC ACO -
 *                  Resi", the backup-bot ones' in "PKC ACO (backup) - Resi". A task already
 *                  there stays exactly as it is, product and settings and all; a new one copies
 *                  the group's own (its proxies, its product, its settings). Every "ACO -
 *                  <SKUs>" group comes out.
 *   SKU SIGN-UPS   an "ACO - <SKUs>" group per combination of SKUs signed up for on Pokémon
 *                  Center Products (sku-groups.ts), holding one task per profile signed up for
 *                  exactly those -- main-bot and backup-bot alike -- watching its SKUs and
 *                  checking out on the proxy list the operator picked for it. A task already
 *                  there keeps its id and settings; a new one copies the group's own, or for a
 *                  new group "PKC ACO - Resi"'s. Groups nobody here is signed up for come out,
 *                  and the three fixed groups lose every ACO task, so no profile runs twice.
 *
 * THE MISCELLANEOUS LINE, on the second instance only (`misc` in the request): "Target" holds
 * the profiles that picked from it and nothing else, "Target"'s logins only theirs, and the
 * IMAP list only the mailboxes their codes arrive at. Each profile's picks go in one task, as
 * Valor takes several -- "12345, 67890" -- with a task per qty when its picks' qtys differ,
 * since a task buys every product it holds at one qty. Every task checks out and monitors on
 * "Target ISP". A profile with no Target password on file and no login in Valor is left
 * out, and named.
 *
 * NEVER TOUCHED: every other group -- the operator's own "PKC Personal", Walmart, Best Buy,
 * Shopify -- the proxies, settings, harvesters and captcha keys, and on the first instance
 * the logins and IMAP list too; and in a group the export does work in, any task for a
 * profile outside its ACO groups. That is checked, not assumed: the build fails rather than
 * hand back a file in which any of it moved.
 */

export class ValorBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValorBuildError";
  }
}

export type ValorBuild = { backup: ValorBackup; report: ValorReport };

export function buildValorInstance(
  source: ValorBackup,
  desired: DesiredValorInstance,
  options: ValorBuildOptions,
): ValorBuild {
  const backup = structuredClone(source);
  const report = new ValorBuilder(source, backup, desired, options).run();
  return { backup, report };
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const lower = (value: string | null | undefined) =>
  String(value ?? "")
    .trim()
    .toLowerCase();
const byName = <T extends { name: string }>(a: T, b: T) => collator.compare(a.name, b.name);

/** A task as Valor leaves it when it isn't running: what every task the export writes is set to. */
function idle(task: ValorTask) {
  task.selected = false;
  task.running = false;
  task.status = "Idle";
  task.color = "neutral";
  task.carted = false;
  task.successful = false;
  task.failed = false;
  task.currentProxy = null;
  if ("queueTime" in task) task.queueTime = -1;
  if ("passedQueue" in task) task.passedQueue = false;
}

/**
 * A Target task with nothing to copy, in the shape of the operator's own example tasks
 * (2026-11-10): settings as Valor's task editor leaves them, checkout and monitor on one proxy
 * group, one product entry. Only used when "Target" holds no task to copy from.
 */
function builtInTargetTask(): ValorTask {
  return {
    id: "",
    selected: false,
    running: false,
    status: "Idle",
    color: "neutral",
    queueTime: -1,
    carted: false,
    successful: false,
    failed: false,
    passedQueue: false,
    currentProxy: null,
    type: null,
    mode: "Default",
    proxyGroupID: null,
    queueProxyGroupID: null,
    monitorProxyGroupID: null,
    profile: null,
    profileGroupID: null,
    accountGroupID: null,
    account: null,
    products: [
      {
        sizeRange: [],
        displayedItem: "",
        displayedSize: "",
        monitorInput: "",
        color: "",
        minSizesLoaded: 0,
        minPrice: 0,
        maxPrice: null,
        productQuantity: 1,
        skipIfOOS: false,
      },
    ],
    monitorDelay: 3500,
    retryDelay: 3500,
    config: {
      appMode: false,
      resetAfter: 5,
      waitForDiscountCode: false,
      discountCode: null,
      browser: null,
      maxPickupRadius: 50,
      pickupStoreList: null,
      maxQueueTime: 90,
      reEnterOnFail: false,
      clearAccountInfo: false,
      startOnQueue: false,
      loopCheckout: false,
      disable3DSBypass: false,
      doubleRaffleEntry: false,
      startOnRestock: false,
      autoSwitchMode: false,
      hideCodeWindow: false,
      usePickupPerson: false,
      useRewardCertificate: false,
      preLogin: false,
      requestHCaptcha: false,
      useCircleBalance: false,
      otpLogin: false,
      highStockPreordersOnly: false,
      shippingMethodName: null,
      queueEntryDelay: null,
      extraProduct: null,
    },
    isAutomationTask: false,
    startScheduleTime: null,
    stopScheduleTime: null,
  };
}

/**
 * The settings a group's tasks share -- everything but the task's own id, profile, login,
 * what it watches and its run state -- as one string, to find the shape most of them have.
 */
function settingsOf(task: ValorTask): string {
  const rest: Record<string, unknown> = { ...task };
  for (const key of [
    "id",
    "selected",
    "running",
    "status",
    "color",
    "queueTime",
    "carted",
    "successful",
    "failed",
    "passedQueue",
    "currentProxy",
    "profile",
    "account",
  ])
    delete rest[key];
  rest.products = task.products.map((p) => ({
    ...p,
    displayedItem: undefined,
    monitorInput: undefined,
    productQuantity: undefined,
  }));
  return JSON.stringify(rest);
}

/** The task most of `tasks` look like, first-seen winning a tie; null when there are none. */
function commonest(tasks: ValorTask[]): ValorTask | null {
  const counts = new Map<string, { task: ValorTask; n: number }>();
  let best: { task: ValorTask; n: number } | null = null;
  for (const task of tasks) {
    const key = settingsOf(task);
    const entry = counts.get(key) ?? { task, n: 0 };
    entry.n += 1;
    counts.set(key, entry);
    if (!best || entry.n > best.n) best = entry;
  }
  return best?.task ?? null;
}

/**
 * What the operator's three fixed groups watch between drops, as their instances held it on
 * 2026-12-12: a stand-in, replaced in Valor once a drop's SKUs are known.
 */
const PLACEHOLDER = "placeholder";

/** Says "carter - 1"'s task, or one with no profile, for a review line. */
function taskOwner(b: ValorBackup, task: ValorTask): string {
  return task.profile
    ? `the task for "${task.profile.name}" (${b.profiles.groups[task.profileGroupID ?? ""]?.name ?? "another group"})`
    : "a task with no profile";
}

/** A profile this instance runs, as placed: the vault's, the ACO group, its Valor profile. */
type Placed = { d: DesiredValorProfile; home: ValorGroup; profile: ValorProfile };

/**
 * Points a task at its "ACO - <SKUs>" group's SKUs -- one product watching them all, "SKU1,
 * SKU2" as Valor takes several, at the qty and settings its product had -- checking out on
 * `proxyId`. Answers whether that changed anything.
 */
function aim(task: ValorTask, input: string, proxyId: string): boolean {
  const before = JSON.stringify([task.products, task.proxyGroupID]);
  const product = task.products[0] ?? builtInTargetTask().products[0];
  task.products = [{ ...product, displayedItem: input, monitorInput: input }];
  task.proxyGroupID = proxyId;
  return JSON.stringify([task.products, task.proxyGroupID]) !== before;
}

/** A Target task's products as the review shows them. */
function lineOf(task: ValorTask): MiscTaskLine[] {
  return task.products.map((p) => ({
    skus: String(p.monitorInput ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    qty: Number(p.productQuantity),
  }));
}

/**
 * A profile's picks as tasks: one per qty, each with every TCIN at that qty, in the order its
 * first product comes in the catalog. Most profiles' picks share a qty, so most get one task.
 */
export function tasksFor(products: { sku: string; qty: number }[]): MiscTaskLine[] {
  const byQty = new Map<number, string[]>();
  for (const { sku, qty } of products) {
    const n = runnableQty(qty);
    byQty.set(n, [...(byQty.get(n) ?? []), sku]);
  }
  return [...byQty].map(([qty, skus]) => ({ skus, qty }));
}

class ValorBuilder {
  private readonly report: ValorReport;
  private readonly known: Record<
    "pkc" | "target",
    { byEmail: Map<string, KnownValorProfile>; byName: Map<string, KnownValorProfile> }
  >;
  /**
   * Profile, task and login groups this build rewrites, by id: everything else must not move.
   * Task groups it makes join once made, and ones it takes out stay listed.
   */
  private readonly managed = {
    profiles: new Set<string>(),
    tasks: new Set<string>(),
    accounts: new Set<string>(),
  };
  /** The "ACO - <SKUs>" groups the backup came with, in file order. */
  private skuGroups: ValorTaskGroup[] = [];

  constructor(
    private readonly source: ValorBackup,
    private readonly b: ValorBackup,
    private readonly desired: DesiredValorInstance,
    private readonly options: ValorBuildOptions,
  ) {
    const index = (site: "pkc" | "target") => {
      const mine = desired.known.filter((k) => k.site === site);
      return {
        byEmail: new Map(mine.map((k) => [lower(k.email), k])),
        byName: new Map(mine.map((k) => [lower(k.name), k])),
      };
    };
    this.known = { pkc: index("pkc"), target: index("target") };
    this.report = {
      version: String(b.version),
      pkc: {
        profiles: { added: [], updated: [], moved: [], removed: [], unchanged: 0 },
        main: 0,
        backup: 0,
        mode: desired.pkcTasks.mode,
        taskGroups: [],
        skuGroups: [],
        removedGroups: [],
        idle: [],
      },
      misc: null,
      warnings: [],
    };
    // Settled before anything is touched, so the check at the end compares the same groups
    // in the file as it came in: which groups are this build's depends only on their names.
    this.claimGroups();
  }

  run(): ValorReport {
    if (!isKnownValorVersion(this.b.version)) {
      this.report.warnings.push(
        `This backup is from Valor ${this.b.version}; the export was built against Valor ${VALOR_VERSION}. ` +
          "Load the new file into a spare Valor first.",
      );
    }
    this.syncPkc();
    if (this.desired.misc) this.syncMisc(this.desired.misc);
    this.checkIntegrity();
    return this.report;
  }

  // -------------------------------------------------------------------------
  // Groups
  // -------------------------------------------------------------------------

  /** The one group by that name, or a refusal saying what's wrong with the backup. */
  private one<T extends { name: string }>(
    groups: Record<string, T>,
    name: string,
    what: string,
  ): T {
    const found = groupsNamed(groups, name);
    if (found.length === 1) return found[0];
    throw new ValorBuildError(
      found.length === 0
        ? `This backup has no ${what} named "${name}", so the export can't tell where its profiles go. Nothing was changed.`
        : `This backup has ${found.length} ${what}s named "${name}". Rename all but one in Valor, then export again.`,
    );
  }

  private claimGroups() {
    const { b } = this;
    for (const name of [ACO_MAIN, ACO_BACKUP])
      this.managed.profiles.add(this.one(b.profiles.groups, name, "profile group").id);
    for (const { name } of PKC_TASK_GROUPS) {
      const group = this.one(b.tasks.groups, name, "task group");
      if (group.siteModule !== "PokemonCenter") {
        throw new ValorBuildError(
          `Task group "${group.name}" runs Valor's ${group.siteModule} module, not Pokémon Center's. Nothing was changed.`,
        );
      }
      this.managed.tasks.add(group.id);
    }
    // Every "ACO - <SKUs>" group is the export's, whichever way it builds: rebuilt from the
    // sign-ups, or taken out.
    this.skuGroups = Object.values(b.tasks.groups).filter(
      (group) => group.siteModule === "PokemonCenter" && isSkuGroupName(group.name),
    );
    for (const group of this.skuGroups) this.managed.tasks.add(group.id);
    if (!this.desired.misc) return;
    this.managed.profiles.add(
      this.one(b.profiles.groups, TARGET_PROFILE_GROUP, "profile group").id,
    );
    this.managed.accounts.add(this.one(b.accounts.groups, TARGET_ACCOUNT_GROUP, "login group").id);
    const tasks = this.one(b.tasks.groups, TARGET_TASK_GROUP, "task group");
    if (tasks.siteModule !== "Target") {
      throw new ValorBuildError(
        `Task group "${tasks.name}" runs Valor's ${tasks.siteModule} module, not Target's. Nothing was changed.`,
      );
    }
    this.managed.tasks.add(tasks.id);
    this.one(b.proxies.groups, TARGET_PROXY_GROUP, "proxy group");
  }

  /**
   * Every part of `file` the build may not change, as one string: the sections it never
   * reads, every group it doesn't rewrite, and -- on an instance without the Miscellaneous
   * line -- every login and mailbox. `kept`: the task groups the build rewrote that are in
   * both files, whose own settings must not have moved.
   */
  private untouchedParts(file: ValorBackup, kept: Set<string>): string {
    const outside = <T>(groups: Record<string, T>, mine: Set<string>) =>
      Object.entries(groups).filter(([id]) => !mine.has(id));
    const parts: unknown[] = [];
    for (const [key, value] of Object.entries(file)) {
      if (["tasks", "profiles", "accounts", "imap"].includes(key)) continue;
      parts.push([key, value]);
    }
    parts.push(outside(file.profiles.groups, this.managed.profiles));
    parts.push(outside(file.profiles.lists, this.managed.profiles));
    parts.push(outside(file.tasks.groups, this.managed.tasks));
    parts.push(outside(file.tasks.lists, this.managed.tasks));
    // A rewritten task group's own settings stay: only its counts move. One the build made or
    // took out is its own whole, and the review says so.
    parts.push(
      Object.entries(file.tasks.groups)
        .filter(([id]) => kept.has(id))
        .map(([id, g]) => [id, { ...g, totalAmount: undefined, taskCounts: undefined }]),
    );
    parts.push(outside(file.accounts.groups, this.managed.accounts));
    parts.push(outside(file.accounts.lists, this.managed.accounts));
    if (!this.desired.misc) parts.push(file.imap);
    return JSON.stringify(parts);
  }

  /** Why a profile in the backup isn't one this instance runs, in the review's words. */
  private whyNotHere(site: "pkc" | "target", profile: ValorProfile): string {
    const index = this.known[site];
    const known = index.byEmail.get(lower(profile.email)) ?? index.byName.get(lower(profile.name));
    if (!known) return "not on the site";
    return known.why ?? "a second copy";
  }

  /** Puts `profiles` in a group's list, in that order, and its count to match. */
  private fillGroup(group: ValorGroup, profiles: ValorProfile[]) {
    this.b.profiles.lists[group.id] = Object.fromEntries(profiles.map((p) => [p.id, p]));
    group.totalAmount = profiles.length;
  }

  /** Puts `tasks` in a task group's default list, and its counts to match. */
  private fillTasks(group: ValorTaskGroup, tasks: ValorTask[]) {
    const lists = (this.b.tasks.lists[group.id] ??= {});
    lists[DEFAULT_CATEGORY] = Object.fromEntries(tasks.map((t) => [t.id, t]));
    const counts: Record<string, number> = { ...(group.taskCounts ?? {}) };
    for (const [category, list] of Object.entries(lists))
      counts[category] = Object.keys(list).length;
    group.taskCounts = counts;
    group.totalAmount = Object.values(counts).reduce((sum, n) => sum + n, 0);
  }

  /** A new task in `template`'s shape -- its key order, settings and product -- not running. */
  private newTask(template: ValorTask): ValorTask {
    const task = structuredClone(template);
    task.id = this.options.uuid();
    idle(task);
    return task;
  }

  // -------------------------------------------------------------------------
  // Pokémon Center
  // -------------------------------------------------------------------------

  /**
   * Matches each vault profile to the Valor profile it already is, in either ACO group: by
   * EMAIL first (one per profile in the vault), then by NAME, which catches a changed email.
   * Of two claiming one vault profile, the one already in the right group wins, then the
   * one first in the file.
   */
  private syncPkc() {
    const { b } = this;
    const main = this.one(b.profiles.groups, ACO_MAIN, "profile group");
    const backup = this.one(b.profiles.groups, ACO_BACKUP, "profile group");
    const groupName = new Map([
      [main.id, main.name],
      [backup.id, backup.name],
    ]);
    const pool = [main, backup].flatMap((group) =>
      Object.values(b.profiles.lists[group.id] ?? {}).map((profile) => ({
        profile,
        groupId: group.id,
      })),
    );
    type Entry = (typeof pool)[number];
    const byEmail = new Map<string, Entry[]>();
    const byNameMap = new Map<string, Entry[]>();
    for (const entry of pool) {
      byEmail.set(lower(entry.profile.email), [
        ...(byEmail.get(lower(entry.profile.email)) ?? []),
        entry,
      ]);
      byNameMap.set(lower(entry.profile.name), [
        ...(byNameMap.get(lower(entry.profile.name)) ?? []),
        entry,
      ]);
    }
    const claimed = new Set<string>();
    const pick = (list: Entry[] | undefined, groupId: string) =>
      (list ?? [])
        .filter((e) => !claimed.has(e.profile.id))
        .sort((x, y) => Number(x.groupId !== groupId) - Number(y.groupId !== groupId))[0];

    // Every email match before any name match, so a name can't take a profile another vault
    // profile's email would have claimed.
    const wanted = [
      ...[...this.desired.main].sort(byName).map((d) => ({ d, group: main })),
      ...[...this.desired.backup].sort(byName).map((d) => ({ d, group: backup })),
    ];
    const matchOf = new Map<DesiredValorProfile, Entry>();
    for (const byKey of [
      (d: DesiredValorProfile) => byEmail.get(lower(d.email)),
      (d: DesiredValorProfile) => byNameMap.get(lower(d.name)),
    ]) {
      for (const { d, group } of wanted) {
        if (matchOf.has(d)) continue;
        const entry = pick(byKey(d), group.id);
        if (!entry) continue;
        claimed.add(entry.profile.id);
        matchOf.set(d, entry);
      }
    }

    const report = this.report.pkc.profiles;
    const place = (group: ValorGroup): Placed[] =>
      wanted
        .filter((w) => w.group === group)
        .map(({ d }) => {
          const line = { name: d.name, owner: d.ownerName };
          const entry = matchOf.get(d);
          if (!entry) {
            report.added.push(line);
            return { d, home: group, profile: newValorProfile(d, this.options.uuid()) };
          }
          const fields = updateValorProfile(entry.profile, d);
          if (fields.length > 0) report.updated.push({ ...line, fields });
          if (entry.groupId !== group.id)
            report.moved.push({ ...line, why: `from "${groupName.get(entry.groupId)}"` });
          if (fields.length === 0 && entry.groupId === group.id) report.unchanged += 1;
          return { d, home: group, profile: entry.profile };
        });
    const here = { main: place(main), backup: place(backup) };
    const placed = {
      main: here.main.map((p) => p.profile),
      backup: here.backup.map((p) => p.profile),
    };

    for (const { profile } of pool) {
      if (claimed.has(profile.id)) continue;
      report.removed.push({ name: profile.name, why: this.whyNotHere("pkc", profile) });
    }
    this.fillGroup(main, placed.main);
    this.fillGroup(backup, placed.backup);
    this.report.pkc.main = placed.main.length;
    this.report.pkc.backup = placed.backup.length;

    // Most of what's here belonging to the other instance is the backup for that instance.
    const elsewhere = report.removed.filter((l) => l.why?.startsWith("runs on Instance")).length;
    if (pool.length > 0 && elsewhere > pool.length / 2) {
      this.report.warnings.push(
        `${elsewhere} of this backup's ${pool.length} Pokémon Center profiles run on another instance — ` +
          `check this is Instance ${this.desired.position}'s backup before loading it.`,
      );
    }

    const aco = new Set([main.id, backup.id]);
    const isAco = (task: ValorTask) => task.profileGroupID !== null && aco.has(task.profileGroupID);
    // Read before any group moves: what a group with no task of its own can still copy.
    const skuTemplate = commonest(
      this.skuGroups.flatMap((group) => this.tasksIn(group)).filter(isAco),
    );
    const plan = this.desired.pkcTasks;

    if (plan.mode === "skus") {
      this.syncSkuGroups([...here.main, ...here.backup], plan, isAco, skuTemplate);
      for (const { name } of PKC_TASK_GROUPS)
        this.report.pkc.taskGroups.push(
          this.emptyPkcTasks(this.one(b.tasks.groups, name, "task group"), isAco),
        );
    } else {
      for (const { name, profiles, proxy } of PKC_TASK_GROUPS) {
        const group = this.one(b.tasks.groups, name, "task group");
        const home = profiles === "main" ? main : backup;
        this.report.pkc.taskGroups.push(
          this.syncPkcTasks(group, home, profiles === "main" ? placed.main : placed.backup, aco, {
            task: skuTemplate,
            proxy,
          }),
        );
      }
      for (const group of this.skuGroups) this.removeTaskGroup(group);
    }

    const copied = this.report.pkc.taskGroups.filter((g) => g.copiedFrom !== null);
    if (copied.length > 0) {
      const names = copied.map((g) => `"${g.name}"`);
      const list =
        names.length === 1
          ? names[0]
          : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
      this.report.warnings.push(
        copied.length === 1
          ? `${list} held no ACO task yet, so its new tasks copy the settings of the task already in it. ` +
              "That task stays as it is: delete it in Valor once this file is loaded, if it was only there to copy from."
          : `${list} held no ACO task yet, so their new tasks copy the settings of the task already in each. ` +
              "Those tasks stay as they are: delete them in Valor once this file is loaded, if they were only there to copy from.",
      );
    }
  }

  /**
   * One task per profile of `home` in `group`: each keeps the one it has, and one without
   * gets a copy of the group's own. A task for a profile in another group -- not an ACO one
   * -- is left where it is, after the group's own.
   *
   * A group with no ACO task to copy -- the first export into an instance whose ACO groups
   * are empty -- copies the task it does hold: one the operator added in Valor for a profile
   * of their own, there being no ACO profile yet to give it. Only its settings are taken, not
   * its profile or login; it stays where it is, and the review says to delete it.
   *
   * A group holding no task at all -- as an export from SKU sign-ups leaves the three --
   * copies an "ACO - <SKUs>" group's (`fallback.task`), checking out on the proxy list the
   * group's tasks used (`fallback.proxy`) and watching the placeholder again.
   */
  private syncPkcTasks(
    group: ValorTaskGroup,
    home: ValorGroup,
    profiles: ValorProfile[],
    aco: Set<string>,
    fallback: { task: ValorTask | null; proxy: string },
  ): TaskGroupReport {
    const all = this.tasksIn(group);
    const ours = all.filter((t) => t.profileGroupID !== null && aco.has(t.profileGroupID));
    const theirs = all.filter((t) => !ours.includes(t));
    const borrowed = ours.length === 0 ? commonest(theirs) : null;
    let template = commonest(ours) ?? borrowed;
    if (!template && fallback.task && profiles.length > 0) {
      template = this.refillTemplate(group, fallback.task, fallback.proxy);
    }
    const report: TaskGroupReport = {
      name: group.name,
      added: [],
      removed: [],
      kept: 0,
      renamed: 0,
      untouched: theirs.length,
      after: 0,
      copiedFrom: null,
    };

    const byProfile = new Map<string, ValorTask[]>();
    for (const task of ours) {
      if (task.profileGroupID !== home.id || !task.profile) continue;
      byProfile.set(task.profile.id, [...(byProfile.get(task.profile.id) ?? []), task]);
    }
    const kept = new Set<string>();
    const next: ValorTask[] = [];
    for (const profile of profiles) {
      const task = byProfile.get(profile.id)?.[0];
      if (task?.profile) {
        kept.add(task.id);
        if (task.profile.name !== profile.name) {
          task.profile.name = profile.name;
          report.renamed += 1;
        }
        report.kept += 1;
        next.push(task);
        continue;
      }
      if (!template) {
        throw new ValorBuildError(
          `Task group "${group.name}" has no task to copy its settings from. Add one task to it in Valor, then export again.`,
        );
      }
      const fresh = this.newTask(template);
      fresh.profile = { name: profile.name, id: profile.id };
      fresh.profileGroupID = home.id;
      if (template === borrowed) {
        // Its login, if it had one, is its own profile's: never every ACO task's.
        fresh.account = null;
        fresh.accountGroupID = null;
        report.copiedFrom = taskOwner(this.b, borrowed);
      }
      next.push(fresh);
      report.added.push(profile.name);
    }
    const placed = new Set(profiles.map((p) => p.id));
    for (const task of ours) {
      if (kept.has(task.id)) continue;
      const name = task.profile?.name ?? `task ${task.id}`;
      report.removed.push(
        task.profile && placed.has(task.profile.id) && task.profileGroupID === home.id
          ? `${name} (a second copy)`
          : name,
      );
    }
    this.fillTasks(group, [...next, ...theirs]);
    report.after = next.length + theirs.length;
    return report;
  }

  /**
   * The task a fixed group holding no task at all copies: an "ACO - <SKUs>" group's, on the
   * proxy list the fixed group's tasks checked out on, watching the placeholder again -- as
   * the fixed groups do between drops. Said in a warning, since nothing in the group showed it.
   */
  private refillTemplate(group: ValorTaskGroup, from: ValorTask, proxy: string): ValorTask {
    const template = structuredClone(from);
    template.account = null;
    template.accountGroupID = null;
    const product = template.products[0] ?? builtInTargetTask().products[0];
    template.products = [{ ...product, displayedItem: PLACEHOLDER, monitorInput: PLACEHOLDER }];
    const named = groupsNamed(this.b.proxies.groups, proxy);
    if (named.length === 1) template.proxyGroupID = named[0].id;
    const on = this.b.proxies.groups[template.proxyGroupID ?? ""]?.name;
    this.report.warnings.push(
      `"${group.name}" held no task to copy, so its new tasks copy the "${SKU_GROUP_PREFIX}…" groups' settings, ` +
        `watching "${PLACEHOLDER}" and checking out on ${on ? `"${on}"` : "no proxy list"}` +
        (named.length === 1 ? "" : ` (this backup has no one proxy group named "${proxy}")`) +
        ". Set its SKUs in Valor as before.",
    );
    return template;
  }

  /** A task group's tasks, as its one list holds them. */
  private tasksIn(group: ValorTaskGroup): ValorTask[] {
    return Object.values(this.b.tasks.lists[group.id]?.[DEFAULT_CATEGORY] ?? {});
  }

  /**
   * SKU sign-ups: every ACO task out of one of the three fixed groups, so no profile runs
   * there as well as in its "ACO - <SKUs>" group. A task for anyone else stays as it is.
   */
  private emptyPkcTasks(
    group: ValorTaskGroup,
    isAco: (task: ValorTask) => boolean,
  ): TaskGroupReport {
    const all = this.tasksIn(group);
    const theirs = all.filter((t) => !isAco(t));
    const removed = all.filter(isAco).map((t) => t.profile?.name ?? `task ${t.id}`);
    // Untouched when there's nothing to take out: an emptied group stays byte for byte.
    if (removed.length > 0) this.fillTasks(group, theirs);
    return {
      name: group.name,
      added: [],
      removed,
      kept: 0,
      renamed: 0,
      untouched: theirs.length,
      after: theirs.length,
      copiedFrom: null,
      emptied: true,
    };
  }

  /**
   * SKU sign-ups: an "ACO - <SKUs>" group for each combination this instance's profiles are
   * signed up for, holding a task per profile signed up for exactly those SKUs. A group the
   * backup already has, found by its name, keeps its tasks; one it lacks is made. They come
   * out in page order after the fixed groups. Groups nobody here is signed up for any more
   * come out, tasks and all.
   *
   * What a new task copies: its group's own commonest ACO task; in a new group, the commonest
   * in "PKC ACO - Resi" -- its settings as the operator keeps them -- or once an export has
   * emptied that, in the "ACO - <SKUs>" groups the backup came with. With neither, a task of
   * the operator's own in "PKC ACO - Resi" lends its settings, as a fixed group's does.
   */
  private syncSkuGroups(
    placed: Placed[],
    plan: Extract<PkcTaskPlan, { mode: "skus" }>,
    isAco: (task: ValorTask) => boolean,
    skuTemplate: ValorTask | null,
  ) {
    const { b } = this;
    const { groups: combos, idle } = groupBySkus(
      placed.map((entry) => ({ item: entry, skus: plan.skus[entry.d.key] ?? [] })),
      plan.products.map((p) => p.sku),
    );
    this.report.pkc.idle = idle.map(({ d }) => ({ name: d.name, owner: d.ownerName }));

    const resi = this.one(b.tasks.groups, SKU_GROUP_TEMPLATE, "task group");
    const resiTasks = this.tasksIn(resi);
    const fromResi = commonest(resiTasks.filter(isAco)) ?? skuTemplate;
    const borrowed = fromResi ? null : commonest(resiTasks.filter((t) => !isAco(t)));
    const template = fromResi ?? borrowed;

    // By the SKUs its name lists: of two listing the same, the first in the file is kept.
    const existing = new Map<string, ValorTaskGroup>();
    for (const group of this.skuGroups) {
      const key = skuGroupKey(group.name) ?? group.name;
      if (!existing.has(key)) existing.set(key, group);
    }
    const used = new Set<string>();
    const ordered: ValorTaskGroup[] = [];
    for (const combo of combos) {
      const name = skuGroupName(combo.skus);
      const picked = this.options.skuProxies?.[comboKey(combo.skus)];
      const proxy = this.proxyFor(picked ?? SKU_GROUP_DEFAULT_PROXY, name);
      if (picked === undefined) {
        this.report.warnings.push(
          `"${name}" was signed up for after the page loaded, so its tasks check out on "${proxy.name}". ` +
            "Pick another and export again if that's wrong.",
        );
      }
      let group = existing.get(skuGroupKey(name) ?? name);
      const made = !group;
      if (group) {
        used.add(group.id);
      } else {
        group = {
          ...structuredClone(resi),
          id: this.options.uuid(),
          name,
          selected: false,
          totalAmount: 0,
          taskCounts: {},
        };
        b.tasks.groups[group.id] = group;
        this.managed.tasks.add(group.id);
      }
      ordered.push(group);
      this.report.pkc.skuGroups.push(
        this.fillSkuGroup(group, combo, proxy, made, isAco, { template, borrowed }),
      );
    }
    for (const group of this.skuGroups) if (!used.has(group.id)) this.removeTaskGroup(group);
    this.placeSkuGroups(ordered);

    const lent = this.report.pkc.skuGroups.find((g) => g.copiedFrom !== null);
    if (lent) {
      this.report.warnings.push(
        `No ACO task was left to copy, so the "${SKU_GROUP_PREFIX}…" groups' new tasks copy the settings of ` +
          `${lent.copiedFrom} in "${resi.name}". That task stays as it is.`,
      );
    }
  }

  /** One "ACO - <SKUs>" group's tasks: one per profile in `combo`, kept where it has one. */
  private fillSkuGroup(
    group: ValorTaskGroup,
    combo: SkuCombo<Placed>,
    proxy: ValorGroup,
    made: boolean,
    isAco: (task: ValorTask) => boolean,
    copy: { template: ValorTask | null; borrowed: ValorTask | null },
  ): TaskGroupReport {
    const all = this.tasksIn(group);
    const ours = all.filter(isAco);
    const theirs = all.filter((t) => !isAco(t));
    const template = commonest(ours) ?? copy.template;
    const report: TaskGroupReport = {
      name: group.name,
      added: [],
      removed: [],
      kept: 0,
      renamed: 0,
      untouched: theirs.length,
      after: 0,
      copiedFrom: null,
      skus: combo.skus,
      proxy: proxy.name,
      created: made,
      retargeted: 0,
    };
    // By profile and the group it's in: a main-bot and a backup-bot profile never share one.
    const byProfile = new Map<string, ValorTask[]>();
    for (const task of ours) {
      if (!task.profile) continue;
      const key = `${task.profileGroupID}/${task.profile.id}`;
      byProfile.set(key, [...(byProfile.get(key) ?? []), task]);
    }
    const input = combo.skus.join(", ");
    const kept = new Set<string>();
    const next: ValorTask[] = [];
    for (const { profile, home } of combo.members) {
      const task = byProfile.get(`${home.id}/${profile.id}`)?.[0];
      if (task?.profile) {
        kept.add(task.id);
        if (task.profile.name !== profile.name) {
          task.profile.name = profile.name;
          report.renamed += 1;
        }
        if (aim(task, input, proxy.id)) report.retargeted = (report.retargeted ?? 0) + 1;
        report.kept += 1;
        next.push(task);
        continue;
      }
      if (!template) {
        throw new ValorBuildError(
          `"${SKU_GROUP_TEMPLATE}" has no task to copy the "${SKU_GROUP_PREFIX}…" groups' settings from. ` +
            "Add one task to it in Valor, then export again.",
        );
      }
      const fresh = this.newTask(template);
      fresh.profile = { name: profile.name, id: profile.id };
      fresh.profileGroupID = home.id;
      if (template === copy.borrowed) {
        // Its login, if it had one, is its own profile's: never every ACO task's.
        fresh.account = null;
        fresh.accountGroupID = null;
        report.copiedFrom = taskOwner(this.b, template);
      }
      aim(fresh, input, proxy.id);
      next.push(fresh);
      report.added.push(profile.name);
    }
    for (const task of ours) {
      if (kept.has(task.id)) continue;
      report.removed.push(task.profile?.name ?? `task ${task.id}`);
    }
    this.fillTasks(group, [...next, ...theirs]);
    report.after = next.length + theirs.length;
    return report;
  }

  /** The proxy list picked for a group, or a refusal saying what's wrong with the backup. */
  private proxyFor(name: string, group: string): ValorGroup {
    const found = groupsNamed(this.b.proxies.groups, name);
    if (found.length !== 1) {
      throw new ValorBuildError(
        found.length === 0
          ? `This backup has no proxy group named "${name}" for "${group}". Pick another, or add it in Valor. Nothing was changed.`
          : `This backup has ${found.length} proxy groups named "${name}". Rename all but one in Valor, then export again.`,
      );
    }
    const proxy = found[0];
    const empty = `Proxy group "${proxy.name}" has no proxies, so the tasks on it have none to run on.`;
    if (
      (this.b.proxies.lists[proxy.id] ?? []).length === 0 &&
      !this.report.warnings.includes(empty)
    )
      this.report.warnings.push(empty);
    return proxy;
  }

  /** Takes a task group out, tasks and all, and says so in the review. */
  private removeTaskGroup(group: ValorTaskGroup) {
    const lists = this.b.tasks.lists[group.id] ?? {};
    const tasks = Object.values(lists).reduce((n, list) => n + Object.keys(list).length, 0);
    delete this.b.tasks.groups[group.id];
    delete this.b.tasks.lists[group.id];
    this.report.pkc.removedGroups.push({ name: group.name, tasks });
  }

  /**
   * Puts the "ACO - <SKUs>" groups this build leaves in build order -- the page's -- just after
   * the last of the three fixed groups, where the operator looks for them, rather than after
   * every other site's or where an earlier export left them. Everything else keeps its order.
   */
  private placeSkuGroups(ordered: ValorTaskGroup[]) {
    if (ordered.length === 0) return;
    const ours = new Set(ordered.map((g) => g.id));
    const fixed = new Set(
      PKC_TASK_GROUPS.map(({ name }) => this.one(this.b.tasks.groups, name, "task group").id),
    );
    const reorder = <T>(record: Record<string, T>): Record<string, T> => {
      const rest = Object.entries(record).filter(([id]) => !ours.has(id));
      const moved = ordered
        .filter((g) => g.id in record)
        .map((g): [string, T] => [g.id, record[g.id]]);
      let at = rest.length - 1;
      rest.forEach(([id], i) => {
        if (fixed.has(id)) at = i;
      });
      return Object.fromEntries([...rest.slice(0, at + 1), ...moved, ...rest.slice(at + 1)]);
    };
    this.b.tasks.groups = reorder(this.b.tasks.groups);
    this.b.tasks.lists = reorder(this.b.tasks.lists);
  }

  // -------------------------------------------------------------------------
  // The Miscellaneous line, on Target
  // -------------------------------------------------------------------------

  private syncMisc(misc: DesiredMiscProfile[]) {
    const { b } = this;
    const profileGroup = this.one(b.profiles.groups, TARGET_PROFILE_GROUP, "profile group");
    const accountGroup = this.one(b.accounts.groups, TARGET_ACCOUNT_GROUP, "login group");
    const taskGroup = this.one(b.tasks.groups, TARGET_TASK_GROUP, "task group");
    const proxyGroup = this.one(b.proxies.groups, TARGET_PROXY_GROUP, "proxy group");
    if ((b.proxies.lists[proxyGroup.id] ?? []).length === 0) {
      this.report.warnings.push(
        `Proxy group "${proxyGroup.name}" has no proxies, so the Target tasks have none to run on.`,
      );
    }
    const report: NonNullable<ValorReport["misc"]> = {
      profiles: { added: [], updated: [], removed: [], unchanged: 0 },
      skipped: [],
      accounts: { added: [], updated: [], removed: 0, unchanged: 0 },
      imap: { added: [], updated: [], removed: 0, unchanged: 0, missing: [] },
      tasks: { changed: [], unchanged: 0, untouched: 0, after: 0 },
    };
    this.report.misc = report;

    // Each member's profiles together, members by their first profile's name.
    const members = new Map<string, DesiredMiscProfile[]>();
    for (const d of [...misc].sort(byName))
      members.set(d.ownerId, [...(members.get(d.ownerId) ?? []), d]);
    const people = [...members.values()].flat().filter((d) => d.products.length > 0);

    // --- logins: who can run at all ---
    const accountList = Object.values(b.accounts.lists[accountGroup.id] ?? {});
    const accountFor = new Map<string, ValorAccount>();
    for (const account of accountList) {
      const key = lower(account.email);
      const held = accountFor.get(key);
      // Of two for one email, the one signed in.
      if (!held || (!held.session && account.session)) accountFor.set(key, account);
    }
    const running = people.filter((d) => {
      if (accountFor.has(lower(d.email)) || d.password !== null) return true;
      report.skipped.push({ name: d.name, owner: d.ownerName, why: "no Target password on file" });
      return false;
    });
    if (report.skipped.length > 0) {
      const names = report.skipped.map((l) => l.name);
      this.report.warnings.push(
        `No Target password on file for ${names.slice(0, 5).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}, ` +
          "so they get no Target task. Add the password on the site and export again.",
      );
    }

    const accounts: ValorAccount[] = [];
    const loginOf = new Map<string, ValorAccount>();
    for (const d of running) {
      const existing = accountFor.get(lower(d.email));
      if (existing) {
        if (d.password !== null && existing.password !== d.password) {
          // The password and nothing else: a signed-in session is the login's whole value.
          existing.password = d.password;
          report.accounts.updated.push(existing.email);
        } else {
          report.accounts.unchanged += 1;
        }
        accounts.push(existing);
        loginOf.set(d.key, existing);
        continue;
      }
      const account: ValorAccount = {
        id: this.options.uuid(),
        email: d.email,
        password: d.password as string,
        proxy: null,
        session: false,
        selected: false,
      };
      accounts.push(account);
      loginOf.set(d.key, account);
      report.accounts.added.push(d.email);
    }
    const keptLogins = new Set(accounts.map((a) => a.id));
    report.accounts.removed = accountList.filter((a) => !keptLogins.has(a.id)).length;
    b.accounts.lists[accountGroup.id] = Object.fromEntries(accounts.map((a) => [a.id, a]));
    accountGroup.totalAmount = accounts.length;

    // --- profiles ---
    const pool = Object.values(b.profiles.lists[profileGroup.id] ?? {});
    const byEmail = new Map<string, ValorProfile[]>();
    const byNameMap = new Map<string, ValorProfile[]>();
    for (const p of pool) {
      byEmail.set(lower(p.email), [...(byEmail.get(lower(p.email)) ?? []), p]);
      byNameMap.set(lower(p.name), [...(byNameMap.get(lower(p.name)) ?? []), p]);
    }
    const claimed = new Set<string>();
    const pick = (list: ValorProfile[] | undefined) => (list ?? []).find((p) => !claimed.has(p.id));
    // Every email match before any name match, as on Pokémon Center.
    const matchOf = new Map<string, ValorProfile>();
    for (const byKey of [
      (d: DesiredMiscProfile) => byEmail.get(lower(d.email)),
      (d: DesiredMiscProfile) => byNameMap.get(lower(d.name)),
    ]) {
      for (const d of running) {
        if (matchOf.has(d.key)) continue;
        const found = pick(byKey(d));
        if (!found) continue;
        claimed.add(found.id);
        matchOf.set(d.key, found);
      }
    }
    const profileOf = new Map<string, ValorProfile>();
    for (const d of running) {
      const line = { name: d.name, owner: d.ownerName };
      const existing = matchOf.get(d.key);
      if (!existing) {
        const profile = newValorProfile(d, this.options.uuid());
        profileOf.set(d.key, profile);
        report.profiles.added.push(line);
        continue;
      }
      const fields = updateValorProfile(existing, d);
      if (fields.length > 0) report.profiles.updated.push({ ...line, fields });
      else report.profiles.unchanged += 1;
      profileOf.set(d.key, existing);
    }
    const skipped = new Set(
      people.filter((d) => !running.includes(d)).flatMap((d) => [lower(d.email), lower(d.name)]),
    );
    for (const p of pool) {
      if (claimed.has(p.id)) continue;
      report.profiles.removed.push({
        name: p.name,
        why:
          skipped.has(lower(p.email)) || skipped.has(lower(p.name))
            ? "no Target password on file"
            : this.whyNotHere("target", p),
      });
    }
    this.fillGroup(
      profileGroup,
      running.map((d) => profileOf.get(d.key) as ValorProfile).sort(byName),
    );

    // --- mailboxes ---
    this.syncImap(running, report);

    // --- tasks ---
    const lists = b.tasks.lists[taskGroup.id] ?? {};
    const all = Object.values(lists[DEFAULT_CATEGORY] ?? {});
    const ours = all.filter((t) => t.profileGroupID === profileGroup.id);
    const theirs = all.filter((t) => t.profileGroupID !== profileGroup.id);
    report.tasks.untouched = theirs.length;
    const template = commonest(ours) ?? builtInTargetTask();
    const product: ValorProduct = structuredClone(
      template.products[0] ?? builtInTargetTask().products[0],
    );
    const tasksOf = new Map<string, ValorTask[]>();
    for (const task of ours) {
      if (!task.profile) continue;
      tasksOf.set(task.profile.id, [...(tasksOf.get(task.profile.id) ?? []), task]);
    }

    const next: ValorTask[] = [];
    const reused = new Set<string>();
    for (const d of running) {
      const profile = profileOf.get(d.key) as ValorProfile;
      const login = loginOf.get(d.key) as ValorAccount;
      const before = (tasksOf.get(profile.id) ?? []).flatMap(lineOf);
      const after = tasksFor(d.products);
      const spare = [...(tasksOf.get(profile.id) ?? [])];
      for (const { skus, qty } of after) {
        const task = spare.shift() ?? this.newTask(template);
        reused.add(task.id);
        idle(task);
        task.proxyGroupID = proxyGroup.id;
        task.monitorProxyGroupID = proxyGroup.id;
        task.profile = { name: profile.name, id: profile.id };
        task.profileGroupID = profileGroup.id;
        task.accountGroupID = accountGroup.id;
        task.account = { name: login.email, id: login.id };
        const input = skus.join(", ");
        // Its own product's settings -- price limits, out-of-stock rule -- or the template's.
        const base: ValorProduct = structuredClone(task.products[0] ?? product);
        task.products = [
          { ...base, displayedItem: input, monitorInput: input, productQuantity: qty },
        ];
        next.push(task);
      }
      if (JSON.stringify(before) === JSON.stringify(after)) report.tasks.unchanged += 1;
      else report.tasks.changed.push({ profile: d.name, before, after });
    }
    for (const task of ours) {
      if (reused.has(task.id) || !task.profile) continue;
      // A profile that came out, or picked nothing now: its tasks go with it.
      if (!running.some((d) => profileOf.get(d.key)?.id === task.profile?.id)) {
        const line = report.tasks.changed.find((c) => c.profile === task.profile?.name);
        if (line) line.before.push(...lineOf(task));
        else
          report.tasks.changed.push({
            profile: task.profile.name,
            before: lineOf(task),
            after: [],
          });
      }
    }
    this.fillTasks(taskGroup, [...next, ...theirs]);
    report.tasks.after = next.length;
  }

  /**
   * The IMAP list, cut to the mailboxes these profiles' codes arrive at: the one the site
   * says, with its app password; or, where the site doesn't know, the profile's own inbox if
   * Valor already reads it. Every other mailbox comes out -- the first instance's list is never
   * touched, since it has no Target side to read for.
   */
  private syncImap(running: DesiredMiscProfile[], report: NonNullable<ValorReport["misc"]>) {
    const { b } = this;
    const entries = Object.values(b.imap);
    const byEmail = new Map<string, ValorImap>();
    for (const entry of entries) {
      const key = lower(entry.email);
      const held = byEmail.get(key);
      if (!held || (!held.connected && entry.connected)) byEmail.set(key, entry);
    }
    const needed = new Map<string, ValorMailbox | null>();
    for (const d of running) {
      if (d.mailbox) {
        if (!needed.get(lower(d.mailbox.email))) needed.set(lower(d.mailbox.email), d.mailbox);
      } else if (byEmail.has(lower(d.email)) && !needed.has(lower(d.email))) {
        needed.set(lower(d.email), null);
      } else if (!byEmail.has(lower(d.email))) {
        report.imap.missing.push(`${d.email} (${d.name})`);
      }
    }

    const keep = new Set<string>();
    const added: ValorImap[] = [];
    for (const [email, box] of needed) {
      const existing = byEmail.get(email);
      if (existing) {
        keep.add(existing.id);
        const changed =
          box !== null &&
          (existing.password !== box.password || lower(existing.server) !== lower(box.server));
        if (changed || !existing.enabled) {
          if (box) {
            existing.password = box.password;
            existing.server = box.server;
          }
          existing.enabled = true;
          report.imap.updated.push(existing.email);
        } else {
          report.imap.unchanged += 1;
        }
        continue;
      }
      if (!box) continue;
      added.push({
        id: this.options.uuid(),
        server: box.server,
        email: box.email,
        password: box.password,
        readEmails: 0,
        codesReceived: 0,
        connected: false,
        enabled: true,
        selected: false,
        status: "Idle",
      });
      report.imap.added.push(box.email);
    }
    report.imap.removed = entries.filter((e) => !keep.has(e.id)).length;
    b.imap = Object.fromEntries(
      [...entries.filter((e) => keep.has(e.id)), ...added].map((e) => [e.id, e]),
    );
    if (report.imap.missing.length > 0) {
      const list = report.imap.missing;
      this.report.warnings.push(
        `No mailbox on file for ${list.slice(0, 5).join(", ")}${list.length > 5 ? ` and ${list.length - 5} more` : ""}: ` +
          "Valor can't read their sign-in codes until one is added.",
      );
    }
  }

  // -------------------------------------------------------------------------
  // The last line of defence
  // -------------------------------------------------------------------------

  /**
   * Nothing the export doesn't own moved; every id is unique and keyed by itself; every count
   * matches its list; and no task points at a profile or login that isn't there, unless it
   * already did before. Any of these failing throws: the file is not offered at all.
   */
  private checkIntegrity() {
    const fail = (what: string) => {
      throw new ValorBuildError(
        `The rebuilt backup failed a check (${what}). Nothing was exported.`,
      );
    };
    // The file as it came in is never written to (buildValorInstance hands the builder a
    // copy), so it can be read again here.
    const kept = new Set(
      [...this.managed.tasks].filter(
        (id) => id in this.source.tasks.groups && id in this.b.tasks.groups,
      ),
    );
    if (this.untouchedParts(this.b, kept) !== this.untouchedParts(this.source, kept))
      fail("something outside the export's groups changed");

    const seen = {
      profiles: new Set<string>(),
      tasks: new Set<string>(),
      accounts: new Set<string>(),
    };
    for (const [groupId, list] of Object.entries(this.b.profiles.lists)) {
      for (const [id, profile] of Object.entries(list)) {
        if (profile.id !== id || seen.profiles.has(id))
          fail(`profile ${id} is listed twice or under another id`);
        seen.profiles.add(id);
      }
      const group = this.b.profiles.groups[groupId];
      if (
        group &&
        this.managed.profiles.has(groupId) &&
        group.totalAmount !== Object.keys(list).length
      )
        fail(
          `"${group.name}" counts ${group.totalAmount} profiles but holds ${Object.keys(list).length}`,
        );
    }
    for (const [groupId, lists] of Object.entries(this.b.tasks.lists)) {
      for (const list of Object.values(lists)) {
        for (const [id, task] of Object.entries(list)) {
          if (task.id !== id || seen.tasks.has(id))
            fail(`task ${id} is listed twice or under another id`);
          seen.tasks.add(id);
        }
      }
      const group = this.b.tasks.groups[groupId];
      if (group && this.managed.tasks.has(groupId)) {
        const total = Object.values(lists).reduce((n, l) => n + Object.keys(l).length, 0);
        if (group.totalAmount !== total)
          fail(`"${group.name}" counts ${group.totalAmount} tasks but holds ${total}`);
      }
    }
    for (const [groupId, list] of Object.entries(this.b.accounts.lists)) {
      for (const [id, account] of Object.entries(list)) {
        if (account.id !== id || seen.accounts.has(id))
          fail(`login ${id} is listed twice or under another id`);
        seen.accounts.add(id);
      }
      const group = this.b.accounts.groups[groupId];
      if (
        group &&
        this.managed.accounts.has(groupId) &&
        group.totalAmount !== Object.keys(list).length
      )
        fail(
          `"${group.name}" counts ${group.totalAmount} logins but holds ${Object.keys(list).length}`,
        );
    }
    for (const [id, entry] of Object.entries(this.b.imap))
      if (entry.id !== id) fail(`mailbox ${id} is under another id`);

    // Keyed by task id and what it points at, with its group's name beside, to say where.
    const dangling = (file: ValorBackup) => {
      const problems = new Map<string, string>();
      for (const [groupId, lists] of Object.entries(file.tasks.lists)) {
        const group = file.tasks.groups[groupId]?.name ?? groupId;
        for (const list of Object.values(lists)) {
          for (const task of Object.values(list)) {
            if (task.profile && task.profileGroupID) {
              const profile = file.profiles.lists[task.profileGroupID]?.[task.profile.id];
              if (!profile) problems.set(`${task.id}: profile`, group);
              else if (profile.name !== task.profile.name)
                problems.set(`${task.id}: profile name`, group);
            }
            if (task.account && task.accountGroupID) {
              const account = file.accounts.lists[task.accountGroupID]?.[task.account.id];
              if (!account) problems.set(`${task.id}: login`, group);
            }
          }
        }
      }
      return problems;
    };
    const before = dangling(this.source);
    const introduced = [...dangling(this.b)].filter(([key]) => !before.has(key));
    if (introduced.length > 0) {
      const groups = [...new Set(introduced.map(([, group]) => `"${group}"`))].slice(0, 3);
      fail(
        `${introduced.length} task(s) in ${groups.join(", ")} would point at a profile or login that isn't there`,
      );
    }
  }
}
