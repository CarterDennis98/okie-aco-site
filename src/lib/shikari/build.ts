import { defaultQtyFor, runnableQty } from "@/lib/products/qty";
import { freshDeviceData } from "@/lib/shikari/device";
import { jsonObject, pyJson, shikariTime } from "@/lib/shikari/format";
import { checkShikariSchema } from "@/lib/shikari/schema";
import {
  DRAW_CHECKOUT,
  DRAW_ENTRY,
  DRAW_STATUS,
  MISC_GROUP,
  RAFFLES_PER_TASK,
  TARGET_GROUP,
  UPDATES_GROUP,
  WINS_GROUP,
  checkInterval,
  findGroup,
  groupKey,
  isCheckout,
  isDraw,
  isDrawEntry,
  isRaffleGroupName,
  isRemoteWatchdog,
  isTargetGroupName,
  isWatchdog,
  isWipe,
  lower,
  mostCommon,
  neverStarted,
  raffleGroupName,
  raffleGroupNumber,
  readSnapshot,
  targetGroups,
  untouched,
  type DrawMode,
  type SAccount,
  type SAddress,
  type SProfile,
  type STask,
  type ShikariSnapshot,
  type TargetGroups,
} from "@/lib/shikari/snapshot";
import type { ShikariDb, SqlParam } from "@/lib/shikari/sqlite";
import type {
  AbsentReason,
  BuildOptions,
  BuildReport,
  CheckoutReport,
  DesiredInstance,
  DesiredProfile,
  DesiredRaffleLogin,
  KnownProfile,
  QtyChange,
  RaffleGroupReport,
  ShikariAddress,
  ShikariMailbox,
  TaskChange,
  WatchdogReport,
  WatchList,
} from "@/lib/shikari/types";

/**
 * Rewrites one Shikari instance's backup from the vault: IN PLACE, and CLEAN.
 *
 * IN PLACE. Every row the vault has an opinion about is updated where it stands, keeping
 * its id, so everything that hangs off it survives the export:
 *
 *   - an ACCOUNT keeps its logged-in session and cookie jars -- only its password moves;
 *   - a CHECKOUT TASK keeps its browser, fingerprint, sticky proxy, preload state and
 *     mailbox -- only its product list moves;
 *   - a PROXY keeps its id when its list is swapped, so every browser pinned to "the 23rd
 *     proxy in Resi" is pinned to the new 23rd one, not left pointing at nothing.
 *
 * CLEAN. On the Target side the file comes out holding this instance's active profiles and
 * what they need, and nothing else:
 *
 *   - the "Target" profile group keeps only the profiles this instance runs. Everything else
 *     in it and in its paused group -- switched off, on the other bot, another runner's,
 *     never heard of -- is deleted, with its tasks;
 *   - other Target groups go too when the operator says so ("Target - Secondary");
 *   - Target logins no remaining profile signs in with are deleted, with their sessions, and
 *     mailboxes no profile or task reads codes from;
 *   - so are Wipe Account tasks Shikari has run, addresses and cards nothing points at, and
 *     groups the export emptied.
 *
 * The report names every one of those, with the reason, before anything is downloaded.
 *
 * IN ORDER. The "Target" task group comes out laid out the way it is built by hand: the
 * watchdogs at the top, then each member's checkout tasks together. Shikari lists a group by
 * each task's place in it (by task id before drag-and-drop), so that is done by handing the
 * group's own places back out -- see orderGroupTasks.
 *
 * APART. On an instance set to run the Miscellaneous line (Sections.misc), its picks run from a
 * task group of their own, "Target - Miscellaneous", built by the same rules and on the same
 * proxy groups as "Target": its own watchdogs on its own products, laid out the same way. A
 * profile that picked from both has a checkout task in each, its picks split between them;
 * one that picked from the line alone has its task there and none in "Target". On an
 * instance that doesn't run the line, the payload sends none of it and the group is emptied,
 * not taken out: Valor runs the line, and Shikari holds no task for it. Valor's export builds
 * the line either way, so which bot runs a drop of it is the operator's call.
 *
 * RAFFLES. A Draw task holds up to ten raffles since 2026-12-23 (RAFFLES_PER_TASK), so the site's
 * raffles go in task groups of up to ten, "Target Raffles 1" and on, as many as they need -- and
 * each holds one Draw task per profile entered in any of them, in member order, like "Target",
 * with the TCIN of each it's entered in as its products. Two members in different raffles of a
 * group just have different products. A profile in raffles from two groups has a task in each.
 *
 * Which group a raffle is in is read from the backup, not worked out afresh: it stays where its
 * entries are, a new one takes the first place free, and groups come together once all of theirs
 * fit in one (packRaffles) -- as the groups of one raffle each from before do, "Target Raffle
 * <TCIN>", and one set up by hand, "Target - Raffle". An entry kept keeps its browser, session
 * and state, like a checkout task. A raffle deleted from the site comes off every task, and a
 * group no raffle needs goes once empty. The main instance gets the entries of each member's
 * first five profiles and a backup the rest, because the profiles it runs are those.
 *
 * A RAFFLE-ONLY login (DesiredInstance.raffleLogins: an email and a password, no profile) is
 * entered the same way, by an ACCOUNT-ONLY Draw task -- the login and no profile, which Shikari
 * learned on 2026-12-20 (hasTaskAccounts) -- after its member's profiles in the group.
 * Its login is an account row like a profile's, kept from the clean-up. An account-only entry
 * the export answers for is one in a raffle group, or a raffle-only login's the site knows,
 * anywhere; any other -- the operator's "TEST - Account Only Raffle", signing in with full
 * profiles' logins -- is left as it is. And a raffle-only login that has become a profile
 * hands its entry on: the profile takes the task over, kept where it has got to.
 *
 * An entry's MODE follows where it has got to, since the backups are rebuilt daily while
 * raffles run: a new entry is made to "Enter drawing", and stays so until Shikari has started
 * it; one Shikari has run is switched to "Check drawing status" -- see drawMode. So the day a
 * raffle is new its entries enter, and from the next export on they check. That mode is the
 * whole task's, so raffles still to enter never go on a task that has run: a profile has a
 * second task in the group for them, until it has run too and the two are one again. A WIN'S
 * CHECKOUT is a Draw task too -- a winner's entry, moved
 * into "Target Raffle Wins" and switched over by hand -- and is never the export's: it isn't
 * moved back, rewritten or taken out, and its profile gets no second entry beside it.
 *
 * PER PRODUCT. Each product row on a checkout task carries the qty its member picked for that
 * product on that profile -- past the product's posted limit if they chose so, never past the
 * most they can pick, 10 -- or where they picked none, the standard qty, or the product's
 * limit where that's lower. And Shikari's default price limits, none. The site sets no price
 * limit, so one set by hand comes off.
 *
 * WHAT IS NEVER TOUCHED: anything that isn't Target. One instance runs Walmart from the same
 * database, and 131 of its emails and 141 of its names are also a Target profile's -- so a
 * profile outside the Target groups is never matched or deleted, no other site's login or
 * task is, and a profile any other site's task uses stays wherever it is. Other Target groups
 * something is running ("Crisp Target", another runner's) are kept unless the operator says
 * otherwise. Harvesters, the licence and settings are never read.
 *
 * New rows copy the shape of rows the backup already has -- a new checkout task copies the
 * instance's own checkout tasks, a new watchdog its own watchdogs, a wipe its own Wipe
 * Account tasks -- rather than a shape written down here, because the backup is the
 * authority on what this Shikari version expects. The built-in shapes (from the reference
 * backups) are only the fallback for an instance that has none to copy.
 *
 * Runs in ONE TRANSACTION on a copy of the uploaded file: it either all applies or the copy
 * is thrown away, and the original bytes are never written to. The returned report is what
 * the operator reviews before anything is downloaded -- and since it is the log of what
 * this exact run did to this exact copy, the review cannot disagree with the file.
 */

export class BuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BuildError";
  }
}

export function buildInstance(
  db: ShikariDb,
  desired: DesiredInstance,
  options: BuildOptions,
): BuildReport {
  const schema = checkShikariSchema(db);
  if (!schema.ok) {
    throw new BuildError(
      `This backup isn't in a format the export knows (${schema.problems.slice(0, 4).join("; ")}). ` +
        "Shikari may have updated -- nothing was changed.",
    );
  }
  return db.transaction(() => new InstanceBuilder(db, desired, options).run());
}

// ---------------------------------------------------------------------------
// Built-in shapes, for an instance with nothing to copy. From the reference backups.
// ---------------------------------------------------------------------------

const DEFAULT_CHECKOUT_OPTIONS = {
  auto_loop_checkout: false,
  login_method: "password",
  apply_circle_offers: false,
  bypass_threshold: false,
  save_cc_to_account: true,
  ignore_low_stock: false,
};

/** A watchdog's settings, every one unset but the card rule -- as Shikari writes them. */
const DEFAULT_WATCHDOG_DATA: Record<string, unknown> = {
  atc_method: null,
  solve_method: null,
  checkout_flow: null,
  "site-password": null,
  "continuous-captcha-solving": null,
  apply_circle_offers: null,
  allow_third_party_sellers: null,
  save_cc_to_account: true,
  use_saved_paypal: null,
  require_sms_verified: null,
  ignore_low_stock: null,
  bypass_threshold: null,
  fallback_proxy_group_id: null,
  membership_type: null,
  login_method: null,
  phone_verification_method: null,
};

const DEFAULT_WATCHDOG_STATE_KEYS = [
  "atc_method",
  "solve_method",
  "checkout_flow",
  "site-password",
  "continuous-captcha-solving",
  "allow_third_party_sellers",
  "use_saved_paypal",
  "require_sms_verified",
  "fallback_proxy_group_id",
  "phone_verification_method",
];

/**
 * A Wipe Account task as Shikari writes one -- all 38 on the main instance are this: no
 * settings, no target kind, no products, no mailbox. Used when the backup has none to copy,
 * which is any backup whose wipes have all been run and cleared (the 2026-12-12 main instance
 * had none at all).
 */
const DEFAULT_WIPE = {
  type: "Wipe Account",
  flowKey: "wipe_account",
  targetKind: null,
  genericData: "{}",
  options: "{}",
};

/** Why a profile the site knows isn't on this instance, as the report says it. */
const ABSENT: Record<AbsentReason, string> = {
  inactive: "switched off",
  runner: "another runner's",
  error: "flagged with a profile error",
  main: "runs on the main bot",
  backup: "runs on a backup bot",
  member: "member not on this instance",
};

/**
 * A raffle entry as Shikari wrote the five in the 2026-11-19 backup: type "Draw", flow "draw",
 * no generic data, password login. Used when the backup has no entry to copy. Its mode is
 * never part of the shape: a new entry always enters (DRAW_ENTRY).
 */
const DEFAULT_DRAW = {
  type: "Draw",
  flowKey: "draw",
  genericData: "{}",
  options: pyJson({ login_method: "password" }),
};

/** Shikari's own colours for its groups; the new one matches the old "Target Wipe" green. */
const TARGET_COLOR = "#D81B60";
const UPDATES_COLOR = "#0B8043";
const MISC_COLOR = "#039BE5";
/** The orange the hand-made "Target - Raffle" group was given. */
const RAFFLE_COLOR = "#F09300";

/**
 * Products are watched by TCIN, the method of every checkout task and watchdog in a backup. A
 * Draw task's row says what the task does instead -- its mode, see DRAW_ENTRY.
 */
const TARGET_METHOD = "tcins";

/**
 * A product's price limits as Shikari leaves them when none is set: NULL, no limit. Every
 * product row in every backup seen holds these, the 6,200 Shikari wrote itself included --
 * the last of them in the 2026-11-04 backup, taken after Shikari f2b6d8e4a1c9 put both in its
 * task editor beside each product's qty. The site never sets one, so every row the export
 * writes or keeps has them.
 */
const MIN_PRICE = null;
const MAX_PRICE = null;

/** SQLite's bound-parameter ceiling is far above this; batches keep each statement modest. */
const BATCH = 500;

/** Names, listed in a warning, before "and N more". */
const LISTED = 5;

// ---------------------------------------------------------------------------

type ProfileMatch = {
  /** Desired profile key -> the Shikari profile that becomes it. */
  matched: Map<string, SProfile>;
  /**
   * Every other profile the export answers for -- the rest of "Target" and its paused group,
   * and everything in a group being cleared -- with why it isn't this instance's.
   */
  others: { profile: SProfile; why: string }[];
  /** The ones in `others` that are a second copy of a profile already claimed. */
  duplicates: Set<number>;
  /** Shikari ids of every profile the export answers for: claimed, or in `others`. */
  managed: Set<number>;
};

/** A profile of ours that isn't this instance's, and what became of it. */
type Departure = { profile: SProfile; why: string; deleted: boolean };

/**
 * Who a raffle entry is for: a profile (`profileId`), or a raffle-only login (`accountId`, the
 * account row it signs in with) -- never both, as Shikari's own CHECK has it -- and the mailbox
 * it reads codes from.
 */
type Entrant = {
  profileId: number | null;
  accountId: number | null;
  mailbox: ShikariMailbox | null;
};

/** Why a raffle-only login the site knows isn't on this instance, for the review. */
const AWAY: Record<AbsentReason, string> = {
  inactive: "switched off",
  runner: "another runner's",
  error: "flagged",
  main: "on the main bot",
  backup: "on a backup bot",
  member: "its member isn't on this instance",
};

/** How the review names a raffle-only login: by its email, since it has no profile name. */
const loginName = (email: string, note?: string) =>
  note ? `${email} (raffle only, ${note})` : `${email} (raffle only)`;

/** What a new raffle entry is made like, its mode aside: see drawTemplate. */
type DrawShape = {
  type: string | null;
  flowKey: string | null;
  genericData: string | null;
  options: string;
  proxyGroupId: number | null;
};

/**
 * What an entry does next: enter its drawings until Shikari has started it, and check how they
 * did from then on -- every raffle on it alike, since a task has one mode for all of them.
 *
 * "Started" and not "entered", because a backup can't say whether an entry went in -- only
 * that Shikari ran the task (neverStarted). That is the line the operator asked for: the
 * backups are rebuilt daily, an entry made in one export is run that day, and by the next
 * export it should be checking its status. Holding the ones that have NOT run is what makes a
 * second export before the tasks were started safe, and a raffle listed before it opens:
 * nothing is switched to checking an entry it never made. It also mends an entry an older
 * export made checking from the start (they copied the mode of the backup's first Draw task),
 * as long as it hasn't run.
 */
const drawMode = (task: STask): DrawMode => (neverStarted(task) ? DRAW_ENTRY : DRAW_STATUS);

/** A profile or raffle-only login of ours entered in raffles here, and what the backup has for it. */
type RaffleEntrant = {
  who: Entrant;
  label: string;
  /** The raffles the site has it entered in, by TCIN. */
  raffles: Set<string>;
  /** Its entries, oldest first: its own, then any it had as a raffle-only login. */
  tasks: STask[];
  /** Its wins' checkouts, and the raffles they hold. */
  checkouts: STask[];
  won: Set<string>;
};

/** Raffles that go in one task group together: the group they're in already, or none yet. */
type RaffleLot = { skus: string[]; group: { id: number; name: string } | null };

type ClaimedGroup = { id: number; name: string; created: boolean; renamedFrom: string | null };

/**
 * Splits the raffles into lots of up to RAFFLES_PER_TASK, a task group each -- as few as will do
 * without splitting a group up.
 *
 * The backups are rebuilt daily while raffles come and go, so a raffle stays with the ones it's
 * with: moving one away from a group would leave an entrant's task there holding entries for
 * two, and only one of them can have it. Groups come together whole, each in the first one it
 * fits in, which is how the single-raffle groups of before 2026-12-23 become one; and a raffle
 * with no group yet takes the first free place, a new group being made once there are none. No
 * two lots that come out would fit in one, so the next export finds nothing to move.
 */
function packRaffles(
  skus: string[],
  groups: { id: number; name: string }[],
  homes: Map<string, number>,
): RaffleLot[] {
  const lots: RaffleLot[] = [];
  const withRoom = (n: number) => lots.find((lot) => lot.skus.length + n <= RAFFLES_PER_TASK);
  // More than a group's worth in one, which only a group filled by hand can have, is left over.
  const over: string[] = [];
  for (const group of groups) {
    const here = skus.filter((sku) => homes.get(sku) === group.id);
    if (here.length === 0) continue;
    const together = here.slice(0, RAFFLES_PER_TASK);
    over.push(...here.slice(RAFFLES_PER_TASK));
    const lot = withRoom(together.length);
    if (lot) lot.skus.push(...together);
    else lots.push({ skus: together, group });
  }
  for (const sku of skus) {
    if (homes.has(sku) && !over.includes(sku)) continue;
    const lot = withRoom(1);
    if (lot) lot.skus.push(sku);
    else lots.push({ skus: [sku], group: null });
  }
  for (const lot of lots) lot.skus.sort((a, b) => skus.indexOf(a) - skus.indexOf(b));
  return lots;
}

/** "alice - 1 (a second copy)", and "x@y.com (raffle only, a second copy)" for one with a note. */
const withNote = (label: string, note: string) =>
  label.endsWith(")") ? `${label.slice(0, -1)}, ${note})` : `${label} (${note})`;

/**
 * A task group the tasks section builds checkout tasks and watchdogs in, and which picks run
 * from it: "Target" every one but the Miscellaneous line's, MISC_GROUP those -- or none, on an
 * instance that doesn't run the line, which empties it.
 */
type TaskGroupPlan = {
  id: number;
  /** As the report names it. */
  name: string;
  /** The TCINs a profile runs from this group, in catalog order. */
  skusOf: (d: DesiredProfile) => string[];
  checkout: CheckoutReport;
  watchdogs: WatchdogReport;
  /**
   * What a new watchdog copies when the group has none of its own: for MISC_GROUP, the
   * "Target" group's. Null, the built-in shape.
   */
  borrow: { watchdog: STask | null; remote: STask | null };
  /**
   * Whether its remote watchdogs stay when it runs nothing. "Target"'s do; MISC_GROUP between
   * drops of its line is left holding nothing.
   */
  keepsRemote: boolean;
  /** Each running profile's checkout task in it, by desired key. */
  taskByKey: Map<string, number>;
  /** Every TCIN its checkout tasks run, repeats and all. */
  running: string[];
  /** Its tasks in the order orderGroupTasks lays them out, once they are synced. */
  order: number[];
};

class InstanceBuilder {
  private readonly s: ShikariSnapshot;
  private readonly groups: TargetGroups;
  private readonly now: string;
  private readonly report: BuildReport;
  /** Desired profile key -> its Shikari profile id, once matched or created. */
  private readonly profileIdByKey = new Map<string, number>();
  /** Lowercased mailbox address -> its imap_account id. */
  private readonly imapIdByMailbox = new Map<string, number>();
  private readonly sticky: StickyProxies;
  private readonly addressRefs = new Map<number, Set<number>>();
  private readonly cardRefs = new Map<number, Set<number>>();
  private readonly fkBefore: Set<string>;
  /**
   * Proxy groups that exist. Browsers can point at deleted ones -- 71 do on the main
   * instance, all 38 of its Wipe Account browsers among them -- and copying one of those
   * onto a new browser would be a broken reference the export introduced.
   */
  private readonly liveProxyGroups: Set<number>;
  /** Other Target profile groups being cleared out, by id. */
  private readonly removing: Set<number>;
  /** Profiles with a Target checkout task, before: the ones set up to run. */
  private readonly withCheckout = new Set<number>();
  /** Profiles with a Target checkout task that had products, before: the ones running. */
  private readonly runningBefore = new Set<number>();
  private readonly knownByEmail: Map<string, KnownProfile>;
  private readonly knownByName: Map<string, KnownProfile>;
  /**
   * The Target login each of this instance's profiles signs in with, by account id -- and each
   * of its raffle-only logins.
   */
  private readonly logins = new Set<number>();
  /** Each raffle-only login's account row, by desired key, once found or made. */
  private readonly raffleAccountByKey = new Map<string, number>();
  // What happened to each profile, sorted into the report's lists once the build is done:
  // whether a profile was activated or deactivated depends on its tasks, which come later.
  private readonly created = new Set<string>();
  private readonly changed = new Map<string, string[]>();
  private readonly movedFrom = new Map<string, string>();
  private readonly departures: Departure[] = [];
  /** Target tasks other than checkouts and wipes that went with a deleted profile, by type. */
  private readonly otherTasks: string[] = [];
  /** The "Target" profile group, once found or made. */
  private targetProfileGroupId: number | null = null;
  /** The task group this export rebuilds as "Target", once claimed. */
  private targetTaskGroupId: number | null = null;
  /** MISC_GROUP, once found or made. */
  private miscTaskGroupId: number | null = null;
  /** The task groups the tasks section builds in: "Target", then MISC_GROUP if it's needed. */
  private plans: TaskGroupPlan[] = [];
  /** Each raffle's task group, once claimed or made, and its entries in member order. */
  private readonly raffleGroups: { id: number; order: number[] }[] = [];
  /** "Target - Profile Updates", once the wipes are in it, and its wipes in member order. */
  private wipeGroup: { id: number; order: number[] } | null = null;
  /** A task's id now -> the id the backup gave it, for each task orderGroupTasks moved. */
  private readonly renumbered = new Map<number, number>();

  constructor(
    private readonly db: ShikariDb,
    private readonly desired: DesiredInstance,
    private readonly options: BuildOptions,
  ) {
    this.s = readSnapshot(db);
    this.groups = targetGroups(this.s);
    this.now = shikariTime(options.now);
    this.sticky = new StickyProxies(db);
    this.fkBefore = foreignKeyProblems(db);
    this.liveProxyGroups = new Set(this.s.proxyGroups.map((g) => g.id));
    for (const p of this.s.profiles) {
      for (const id of [p.shippingId, p.billingId])
        if (id !== null) ref(this.addressRefs, id, p.id);
      ref(this.cardRefs, p.cardId, p.id);
    }
    const stocked = new Set(this.s.products.map((p) => p.taskId));
    for (const task of this.s.tasks) {
      if (!this.isTargetCheckout(task) || task.profileId === null) continue;
      this.withCheckout.add(task.profileId);
      if (stocked.has(task.id)) this.runningBefore.add(task.profileId);
    }
    this.knownByEmail = new Map(desired.known.map((k) => [lower(k.email), k]));
    this.knownByName = new Map(desired.known.map((k) => [lower(k.name), k]));
    this.report = {
      version: this.s.version,
      taskGroup: null,
      profiles: {
        added: [],
        updated: [],
        activated: [],
        deactivated: [],
        removed: [],
        unchanged: 0,
        duplicates: [],
        kept: [],
      },
      accounts: { added: [], updated: [], unchanged: 0, noPassword: [], removed: 0 },
      imap: { added: [], updated: [], unchanged: 0, removed: 0 },
      strays: 0,
      groupsRemoved: { profile: [], task: [] },
      proxies: [],
      checkout: {
        added: [],
        removed: [],
        changed: [],
        unchanged: 0,
        untouched: [],
        noProducts: [],
        missingProfile: [],
      },
      watchdogs: { before: [], after: [], remote: { before: 0, after: 0 } },
      misc: null,
      wipes: { added: [], kept: [], removed: 0, template: null },
      raffles: {
        groups: [],
        removed: [],
        missingProfile: [],
        missingLogin: [],
        template: null,
        loginTemplate: null,
      },
      warnings: [],
    };
    this.removing = this.groupsToClear();
  }

  /** Desired profiles in name order, so every list in the report reads the same way. */
  private get people(): DesiredProfile[] {
    const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
    return [...this.desired.profiles].sort((a, b) => collator.compare(a.name, b.name));
  }

  /**
   * Desired profiles as the task lists read: each member's together, members by their first
   * profile's name, and each member's profiles in name order -- the order every page of the
   * site lists them in (see bot-split).
   */
  private get byMember(): DesiredProfile[] {
    const members = new Map<string, DesiredProfile[]>();
    for (const d of this.people) push(members, d.ownerId, d);
    return [...members.values()].flat();
  }

  /** Raffle-only logins in email order, so every list in the report reads the same way. */
  private get raffleLogins(): DesiredRaffleLogin[] {
    const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
    return [...this.desired.raffleLogins].sort((a, b) => collator.compare(a.email, b.email));
  }

  /** A Target checkout task -- website matters: Walmart has checkout tasks too. */
  private isTargetCheckout(task: STask): boolean {
    return isCheckout(task) && task.websiteId === this.s.targetWebsiteId;
  }

  private groupName(id: number | null | undefined): string {
    return this.s.profileGroups.find((g) => g.id === id)?.name ?? `group ${id}`;
  }

  run(): BuildReport {
    const { sections } = this.options;
    const match = this.matchProfiles();

    if (sections.profiles) {
      this.syncProfiles(match);
    } else {
      for (const [key, profile] of match.matched) this.profileIdByKey.set(key, profile.id);
      for (const other of match.others) this.departures.push({ ...other, deleted: false });
    }
    if (sections.accounts) this.syncAccounts();
    this.syncRaffleAccounts(sections.accounts);
    this.syncImap(sections.imap);
    if (sections.proxies) this.syncProxies();
    if (sections.tasks) this.syncTargetTasks(match);
    if (sections.raffles) this.syncRaffles(match);
    if (sections.wipes) this.syncWipes();

    // The clean-up: what nothing on the Target side uses any more, now that the rest is done.
    if (sections.accounts) this.pruneLogins();
    if (sections.imap) this.pruneMailboxes();
    if (sections.profiles) this.pruneStrays();
    this.dropEmptiedGroups();
    // Last of the edits: in a backup from before drag-and-drop it renumbers tasks, and
    // everything above finds them by the id the backup gave them.
    for (const plan of this.plans) this.orderGroupTasks(plan.id, plan.order);
    for (const group of this.raffleGroups) this.orderGroupTasks(group.id, group.order);
    if (this.wipeGroup) this.orderGroupTasks(this.wipeGroup.id, this.wipeGroup.order);

    this.sortProfiles();
    this.checkIntegrity();
    return this.report;
  }

  private warnList(names: string[], say: (list: string) => string) {
    if (names.length === 0) return;
    const shown = names.slice(0, LISTED).join(", ");
    this.report.warnings.push(
      say(names.length > LISTED ? `${shown} and ${names.length - LISTED} more` : shown),
    );
  }

  // -------------------------------------------------------------------------
  // Profiles
  // -------------------------------------------------------------------------

  /**
   * The other Target groups the operator chose to clear, checked: the export's own two are
   * cleared regardless, and a group that isn't Target is refused -- a Walmart group can't be
   * emptied from a Target export, whatever the request says. Only with the profiles section
   * on, since clearing a group is deleting its profiles.
   */
  private groupsToClear(): Set<number> {
    const ids = new Set<number>();
    if (!this.options.sections.profiles) return ids;
    for (const id of this.options.removeProfileGroups) {
      const group = this.s.profileGroups.find((g) => g.id === id);
      if (!group || id === this.groups.profiles?.id || id === this.groups.paused?.id) continue;
      if (!isTargetGroupName(group.name)) {
        this.report.warnings.push(`"${group.name}" isn't a Target group, so it was left as it is.`);
        continue;
      }
      ids.add(id);
    }
    return ids;
  }

  /**
   * Which Shikari profile each vault profile is -- looking ONLY in the "Target" profile
   * group and its paused group. See targetGroups for why nothing else is ever a candidate.
   *
   * By EMAIL first: it is unique per retailer in the vault, and it is what the profile's
   * account is keyed on in Shikari too. By NAME as the fallback, which is what catches a
   * member who changed their Target email -- the profile keeps its row and takes the new
   * address. Where two Shikari profiles claim one vault profile, the one with a Target
   * checkout task wins (it is the one being run), then one not parked, then the older.
   *
   * Everything else in those two groups is not this instance's, and is listed with the
   * reason: the site says why for every profile it holds, and one it has never heard of is
   * said to be that.
   */
  private matchProfiles(): ProfileMatch {
    const { candidates, paused } = this.groups;
    const inScope = this.s.profiles.filter((p) => candidates.has(p.id));
    const byEmail = new Map<string, SProfile[]>();
    const byName = new Map<string, SProfile[]>();
    for (const profile of inScope) {
      push(byEmail, lower(profile.email), profile);
      push(byName, lower(profile.name), profile);
    }
    const claimed = new Set<number>();
    const rank = (p: SProfile) =>
      (this.withCheckout.has(p.id) ? 0 : 2) + (paused && p.groupId === paused.id ? 1 : 0);
    const pick = (list: SProfile[] | undefined) =>
      (list ?? [])
        .filter((p) => !claimed.has(p.id))
        .sort((a, b) => rank(a) - rank(b) || a.id - b.id)[0];

    const matched = new Map<string, SProfile>();
    const unmatched: DesiredProfile[] = [];
    for (const d of this.people) {
      const profile = pick(byEmail.get(lower(d.email))) ?? pick(byName.get(lower(d.name)));
      if (!profile) {
        unmatched.push(d);
        continue;
      }
      claimed.add(profile.id);
      matched.set(d.key, profile);
    }

    // A vault profile that only exists in some other Target group being kept -- another
    // runner's, say -- gets a new profile in "Target", and that is worth saying: it may mean
    // the member is now set up twice. One in a group being cleared is gone either way.
    const elsewhere = this.s.profiles.filter(
      (p) =>
        !candidates.has(p.id) &&
        !this.removing.has(p.groupId) &&
        isTargetGroupName(this.groupName(p.groupId)),
    );
    this.warnList(
      unmatched.flatMap((d) => {
        const other = elsewhere.find(
          (p) => lower(p.email) === lower(d.email) || lower(p.name) === lower(d.name),
        );
        return other ? [`${d.name} (in "${this.groupName(other.groupId)}")`] : [];
      }),
      (list) =>
        `Not in "${TARGET_GROUP}" but in another Target group, so added to "${TARGET_GROUP}" as new: ${list}. ` +
        "Check the old one isn't running too.",
    );

    const wantedByEmail = new Map(this.desired.profiles.map((d) => [lower(d.email), d]));
    const wantedByName = new Map(this.desired.profiles.map((d) => [lower(d.name), d]));
    const others: ProfileMatch["others"] = [];
    const duplicates = new Set<number>();
    const managed = new Set<number>(claimed);
    for (const profile of inScope) {
      if (claimed.has(profile.id)) continue;
      managed.add(profile.id);
      const copyOf =
        wantedByEmail.get(lower(profile.email)) ?? wantedByName.get(lower(profile.name));
      if (copyOf) {
        duplicates.add(profile.id);
        others.push({ profile, why: `a second copy of ${copyOf.name}` });
      } else {
        others.push({ profile, why: this.whyNotHere(profile) });
      }
    }
    for (const profile of this.s.profiles) {
      if (!this.removing.has(profile.groupId)) continue;
      managed.add(profile.id);
      others.push({ profile, why: this.whyNotHere(profile) });
    }
    return { matched, others, duplicates, managed };
  }

  /** Why a profile in the backup isn't one this instance runs, in the report's words. */
  private whyNotHere(profile: SProfile): string {
    const known =
      this.knownByEmail.get(lower(profile.email)) ?? this.knownByName.get(lower(profile.name));
    if (!known) return "not on the site";
    if (known.instance !== undefined && known.instance !== this.desired.position)
      return `runs on Shikari ${known.instance}`;
    return known.why ? ABSENT[known.why] : "not on this instance";
  }

  private syncProfiles(match: ProfileMatch) {
    const groupId = this.targetProfileGroup();
    for (const d of this.people) {
      const existing = match.matched.get(d.key);
      if (!existing) {
        this.profileIdByKey.set(d.key, this.insertProfile(d, groupId));
        this.created.add(d.key);
        continue;
      }
      this.profileIdByKey.set(d.key, existing.id);
      const { fields, movedFrom } = this.updateProfile(existing, d, groupId);
      if (fields.length > 0) this.changed.set(d.key, fields);
      if (movedFrom) this.movedFrom.set(d.key, movedFrom);
    }

    const blocked: string[] = [];
    for (const { profile, why } of match.others) {
      if (match.duplicates.has(profile.id)) this.report.profiles.duplicates.push(profile.name);
      const deleted = this.removeProfile(profile);
      if (!deleted) blocked.push(`${profile.name} (in "${this.groupName(profile.groupId)}")`);
      this.departures.push({ profile, why, deleted });
    }
    this.warnList(
      blocked,
      (list) => `Used by a task for another site, so left where they are: ${list}.`,
    );
  }

  private targetProfileGroup(): number {
    this.targetProfileGroupId ??=
      this.groups.profiles?.id ?? this.ensureGroup("profile_group", TARGET_GROUP);
    return this.targetProfileGroupId;
  }

  /**
   * Deletes a profile that isn't this instance's, with every Target task that uses it --
   * checkout, wipe, whatever group it sits in -- and the address and card rows it leaves
   * unused. Not when a task for ANOTHER site uses it: deleting the profile would leave that
   * task pointing at nothing, and the export never touches another site's tasks. Answers
   * whether it was deleted.
   */
  private removeProfile(profile: SProfile): boolean {
    const tasks = this.db.all<{
      id: number;
      type: string | null;
      flow_key: string | null;
      target_kind: string | null;
      website_id: number;
    }>("SELECT id, type, flow_key, target_kind, website_id FROM task WHERE profile_id = ?", [
      profile.id,
    ]);
    if (tasks.some((t) => Number(t.website_id) !== this.s.targetWebsiteId)) return false;

    for (const task of tasks) {
      const kind = { type: task.type, flowKey: task.flow_key } as STask;
      if (!this.deleteTask(task.id)) continue;
      if (isWipe(kind)) this.report.wipes.removed += 1;
      // A win's checkout is nobody's to report but this list's: said by what it is.
      else if (isDraw(kind) && lower(task.target_kind) === DRAW_CHECKOUT)
        this.otherTasks.push("Draw (a win's checkout)");
      // A raffle entry is the raffle section's to report, under its group -- when it runs.
      else if (isDraw(kind) && this.options.sections.raffles) continue;
      else if (!isCheckout(kind)) this.otherTasks.push(task.type || task.flow_key || "task");
    }
    this.db.run("DELETE FROM profile WHERE id = ?", [profile.id]);
    this.dropAddressIfUnused(profile.shippingId, profile.id);
    if (profile.billingId !== null && profile.billingId !== profile.shippingId)
      this.dropAddressIfUnused(profile.billingId, profile.id);
    this.dropCardIfUnused(profile.cardId, profile.id);
    return true;
  }

  /**
   * Sorts every profile into the report's lists, once nothing else will change: whether a
   * profile is RUNNING -- has a Target checkout task with products to check out, in either
   * group -- is the difference between activated and updated, and deactivated and removed.
   */
  private sortProfiles() {
    const report = this.report.profiles;
    const running = new Set(
      this.db
        .all<{ id: number }>(
          `SELECT DISTINCT t.profile_id AS id FROM task t
            WHERE t.website_id = ? AND t.profile_id IS NOT NULL
              AND (lower(t.type) = 'checkout' OR lower(t.flow_key) = 'checkout')
              AND EXISTS (SELECT 1 FROM target_product p WHERE p.task_id = t.id)`,
          [this.s.targetWebsiteId],
        )
        .map((r) => Number(r.id)),
    );
    const idle = (d: DesiredProfile) =>
      d.skus.length > 0
        ? "no task"
        : d.raffles.length > 0
          ? "entered in raffles only"
          : "picked no products";

    for (const d of this.people) {
      const id = this.profileIdByKey.get(d.key);
      if (id === undefined) continue;
      const line = { name: d.name, owner: d.ownerName };
      const now = running.has(id);
      if (this.created.has(d.key)) {
        report.added.push(now ? line : { ...line, why: idle(d) });
        continue;
      }
      const was = this.runningBefore.has(id);
      const moved = this.movedFrom.get(d.key);
      const fields = [...(this.changed.get(d.key) ?? [])];
      if (!was && now) {
        report.activated.push({
          ...line,
          why: moved
            ? `was in "${moved}"`
            : this.withCheckout.has(id)
              ? "had no products"
              : "had no checkout task",
        });
      } else if (moved) {
        fields.push(`moved from "${moved}"`);
      }
      if (was && !now) report.deactivated.push({ ...line, why: idle(d) });
      if (fields.length > 0) report.updated.push({ ...line, fields });
      else if (was === now) report.unchanged += 1;
    }

    for (const { profile, why, deleted } of this.departures) {
      const line = { name: profile.name, why, group: this.groupName(profile.groupId) };
      const was = this.runningBefore.has(profile.id);
      if (deleted) (was ? report.deactivated : report.removed).push(line);
      else if (was && !running.has(profile.id)) report.deactivated.push(line);
    }

    // The groups left as they were, so the review can say why each one was.
    const before = new Map<number, number>();
    for (const profile of this.s.profiles)
      before.set(profile.groupId, (before.get(profile.groupId) ?? 0) + 1);
    const groupOf = new Map(this.s.profiles.map((p) => [p.id, p.groupId]));
    const used = new Set(
      this.s.tasks.flatMap((t) => {
        const group = t.profileId === null ? undefined : groupOf.get(t.profileId);
        return group === undefined ? [] : [group];
      }),
    );
    for (const group of this.s.profileGroups) {
      const count = before.get(group.id) ?? 0;
      if (count === 0 || this.removing.has(group.id)) continue;
      if (group.id === this.groups.profiles?.id || group.id === this.groups.paused?.id) continue;
      report.kept.push({
        group: group.name,
        count,
        why: !isTargetGroupName(group.name)
          ? "not Target"
          : used.has(group.id)
            ? "in use"
            : "kept by choice",
      });
    }

    const tally = new Map<string, number>();
    for (const type of this.otherTasks) tally.set(type, (tally.get(type) ?? 0) + 1);
    if (tally.size > 0) {
      this.report.warnings.push(
        `Also took out ${this.otherTasks.length} other Target task${this.otherTasks.length === 1 ? "" : "s"} ` +
          `of profiles that came out: ${[...tally].map(([type, n]) => `${type} ×${n}`).join(", ")}.`,
      );
    }
  }

  private insertProfile(d: DesiredProfile, groupId: number): number {
    const shippingId = this.insertAddress(d.shipping);
    const billingId = d.billing ? this.insertAddress(d.billing) : shippingId;
    const cardId = this.db.insert(
      `INSERT INTO credit_card (created_at, updated_at, card_number, expire_month, expire_year, cvv)
       VALUES (?, NULL, ?, ?, ?, ?)`,
      [this.now, d.card.number, d.card.expMonth, d.card.expYear, d.card.cvv],
    );
    const id = this.db.insert(
      `INSERT INTO profile (created_at, updated_at, name, email, shipping_address_id,
                            billing_address_id, credit_card_id, profile_group_id)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`,
      [this.now, d.name, d.email, shippingId, billingId, cardId, groupId],
    );
    ref(this.addressRefs, shippingId, id);
    ref(this.addressRefs, billingId, id);
    ref(this.cardRefs, cardId, id);
    return id;
  }

  /**
   * Brings one Shikari profile in line with the vault. Answers what changed, by name, and
   * the group it was moved out of -- kept apart, since a profile moved back from the paused
   * group is ACTIVATED, which the report says on its own line rather than as an edit.
   */
  private updateProfile(
    profile: SProfile,
    d: DesiredProfile,
    groupId: number,
  ): { fields: string[]; movedFrom: string | null } {
    const fields: string[] = [];
    let shippingId = profile.shippingId;
    let billingId = profile.billingId;
    let cardId = profile.cardId;
    // Rows this profile stops pointing at, checked for orphaning only once the profile row
    // itself has been rewritten -- before that, the database still says it uses them.
    const released: number[] = [];

    // --- shipping ---
    const shipping = this.s.addresses.get(shippingId);
    const shipChanges = shipping ? addressChanges(shipping, d.shipping) : ["shipping address"];
    if (shipChanges.length > 0) {
      fields.push(...shipChanges);
      // Shared with ANOTHER profile -- never seen, but a row two profiles point at must not
      // be edited out from under the other one. Its own billing pointing here is fine.
      if (!shipping || this.sharedWithOthers(this.addressRefs, shippingId, profile.id)) {
        const next = this.insertAddress(d.shipping);
        if (billingId === shippingId && !d.billing) billingId = next;
        this.moveRef(this.addressRefs, shippingId, next, profile.id);
        shippingId = next;
      } else {
        this.updateAddress(shippingId, d.shipping);
      }
    }

    // --- billing ---
    // Shikari stores "billing is shipping" as both columns pointing at one row.
    if (!d.billing) {
      if (billingId !== shippingId) {
        fields.push("billing address (now the shipping address)");
        const old = billingId;
        billingId = shippingId;
        if (old !== null) {
          this.moveRef(this.addressRefs, old, shippingId, profile.id);
          released.push(old);
        }
      }
    } else if (billingId === null || billingId === shippingId) {
      fields.push("billing address");
      billingId = this.insertAddress(d.billing);
      ref(this.addressRefs, billingId, profile.id);
    } else {
      const billing = this.s.addresses.get(billingId);
      const billChanges = billing ? addressChanges(billing, d.billing) : ["address"];
      if (billChanges.length > 0) {
        fields.push(...billChanges.map((field) => `billing ${field}`));
        if (!billing || this.sharedWithOthers(this.addressRefs, billingId, profile.id)) {
          const next = this.insertAddress(d.billing);
          this.moveRef(this.addressRefs, billingId, next, profile.id);
          billingId = next;
        } else {
          this.updateAddress(billingId, d.billing);
        }
      }
    }

    // --- card ---
    const card = this.s.cards.get(cardId);
    const cardChanges: string[] = [];
    if (!card || card.number.replace(/\D/g, "") !== d.card.number) cardChanges.push("card");
    if (!card || card.expMonth !== d.card.expMonth || card.expYear !== d.card.expYear)
      cardChanges.push("card expiry");
    if (!card || card.cvv.trim() !== d.card.cvv) cardChanges.push("CVV");
    if (cardChanges.length > 0) {
      fields.push(...cardChanges);
      const values = [d.card.number, d.card.expMonth, d.card.expYear, d.card.cvv];
      if (!card || this.sharedWithOthers(this.cardRefs, cardId, profile.id)) {
        const next = this.db.insert(
          `INSERT INTO credit_card (created_at, updated_at, card_number, expire_month, expire_year, cvv)
           VALUES (?, NULL, ?, ?, ?, ?)`,
          [this.now, ...values],
        );
        this.moveRef(this.cardRefs, cardId, next, profile.id);
        cardId = next;
      } else {
        this.db.run(
          `UPDATE credit_card SET card_number = ?, expire_month = ?, expire_year = ?, cvv = ?, updated_at = ?
           WHERE id = ?`,
          [...values, this.now, cardId],
        );
      }
    }

    // --- the profile row itself ---
    if (profile.name !== d.name) fields.push("profile name");
    if (lower(profile.email) !== lower(d.email)) fields.push("email");
    const movedFrom = profile.groupId === groupId ? null : this.groupName(profile.groupId);

    if (fields.length > 0 || movedFrom) {
      this.db.run(
        `UPDATE profile SET name = ?, email = ?, shipping_address_id = ?, billing_address_id = ?,
                            credit_card_id = ?, profile_group_id = ?, updated_at = ?
         WHERE id = ?`,
        [d.name, d.email, shippingId, billingId, cardId, groupId, this.now, profile.id],
      );
    }
    for (const id of released) this.dropAddressIfUnused(id, profile.id);
    return { fields, movedFrom };
  }

  private insertAddress(a: ShikariAddress): number {
    return this.db.insert(
      `INSERT INTO address (created_at, updated_at, first_name, last_name, street, street_2,
                            city, state, zip_code, country, phone_number)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [this.now, ...addressValues(a)],
    );
  }

  private updateAddress(id: number, a: ShikariAddress) {
    this.db.run(
      `UPDATE address SET first_name = ?, last_name = ?, street = ?, street_2 = ?, city = ?,
                          state = ?, zip_code = ?, country = ?, phone_number = ?, updated_at = ?
       WHERE id = ?`,
      [...addressValues(a), this.now, id],
    );
  }

  private sharedWithOthers(refs: Map<number, Set<number>>, id: number, profileId: number) {
    return [...(refs.get(id) ?? [])].some((owner) => owner !== profileId);
  }

  private moveRef(refs: Map<number, Set<number>>, from: number, to: number, profileId: number) {
    refs.get(from)?.delete(profileId);
    ref(refs, to, profileId);
  }

  private dropAddressIfUnused(id: number, profileId: number) {
    this.addressRefs.get(id)?.delete(profileId);
    const inUse = this.db.get(
      "SELECT 1 FROM profile WHERE shipping_address_id = ? OR billing_address_id = ? LIMIT 1",
      [id, id],
    );
    if (!inUse) this.db.run("DELETE FROM address WHERE id = ?", [id]);
  }

  private dropCardIfUnused(id: number, profileId: number) {
    this.cardRefs.get(id)?.delete(profileId);
    if (!this.db.get("SELECT 1 FROM profile WHERE credit_card_id = ? LIMIT 1", [id])) {
      this.db.run("DELETE FROM credit_card WHERE id = ?", [id]);
    }
  }

  // -------------------------------------------------------------------------
  // Accounts and mailboxes
  // -------------------------------------------------------------------------

  /**
   * One Target login per profile, with the vault's password.
   *
   * A login can be on file twice, differing only in capitals: 57 profiles on the main
   * instance have an older "Name@..." beside a newer "name@..." that an import added. The
   * older one is the one Shikari signs in with -- all 57 hold their session there, and not
   * one on the newer -- so the login a profile keeps, and whose password is updated, is the
   * one with a session, then the oldest. The other is left for pruneLogins.
   */
  private syncAccounts() {
    const report = this.report.accounts;
    const website = this.s.targetWebsiteId;
    const byUser = new Map<string, SAccount[]>();
    for (const account of this.s.accounts)
      if (account.websiteId === website) push(byUser, lower(account.username), account);
    for (const list of byUser.values())
      list.sort((a, b) => Number(b.signedIn) - Number(a.signedIn) || a.id - b.id);

    for (const d of this.people) {
      const account = byUser.get(lower(d.email))?.[0];
      if (account) this.logins.add(account.id);
      if (d.password === null) {
        report.noPassword.push(d.name);
        continue;
      }
      if (!account) {
        const id = this.db.insert(
          `INSERT INTO account (created_at, updated_at, username, password, website_id,
                                generic_data, session_data, cookie_jar_id, mobile_cookie_jar_id)
           VALUES (?, NULL, ?, ?, ?, '{}', '{}', NULL, NULL)`,
          [this.now, d.email, d.password, website],
        );
        byUser.set(lower(d.email), [
          { id, username: d.email, password: d.password, websiteId: website, signedIn: false },
        ]);
        this.logins.add(id);
        report.added.push(d.email);
      } else if (account.password !== d.password) {
        // The password column and nothing else: the session beside it is the account's
        // whole value to the bot, and Shikari logs back in with the new password on its own
        // if the old session dies.
        this.db.run("UPDATE account SET password = ?, updated_at = ? WHERE id = ?", [
          d.password,
          this.now,
          account.id,
        ]);
        account.password = d.password;
        report.updated.push(d.email);
      } else {
        report.unchanged += 1;
      }
    }
  }

  /**
   * The logins of this instance's raffle-only logins: an account row each, as a profile's login
   * has, for its account-only entries to sign in with. Always finds which row each one is, and
   * writes -- adds a missing one, moves a changed password, as syncAccounts does -- only when the
   * accounts section is on. Kept from pruneLogins either way.
   *
   * Nothing at all on a backup whose Shikari can't enter with a login alone: there'd be nothing
   * to use the row, and the raffles say why each login got no entry (unenterable).
   */
  private syncRaffleAccounts(write: boolean) {
    if (!this.s.taskAccounts) return;
    const report = this.report.accounts;
    const website = this.s.targetWebsiteId;
    const byUser = new Map<string, SAccount[]>();
    for (const account of this.s.accounts)
      if (account.websiteId === website) push(byUser, lower(account.username), account);
    for (const list of byUser.values())
      list.sort((a, b) => Number(b.signedIn) - Number(a.signedIn) || a.id - b.id);

    for (const login of this.raffleLogins) {
      const account = byUser.get(lower(login.email))?.[0];
      if (account) {
        this.logins.add(account.id);
        this.raffleAccountByKey.set(login.key, account.id);
      }
      if (!write) continue;
      if (login.password === null) {
        report.noPassword.push(loginName(login.email));
        continue;
      }
      if (!account) {
        const id = this.db.insert(
          `INSERT INTO account (created_at, updated_at, username, password, website_id,
                                generic_data, session_data, cookie_jar_id, mobile_cookie_jar_id)
           VALUES (?, NULL, ?, ?, ?, '{}', '{}', NULL, NULL)`,
          [this.now, login.email, login.password, website],
        );
        this.logins.add(id);
        this.raffleAccountByKey.set(login.key, id);
        report.added.push(loginName(login.email));
      } else if (account.password !== login.password) {
        // The password and nothing else, as for a profile's login: its session is its value.
        this.db.run("UPDATE account SET password = ?, updated_at = ? WHERE id = ?", [
          login.password,
          this.now,
          account.id,
        ]);
        account.password = login.password;
        report.updated.push(loginName(login.email));
      } else {
        report.unchanged += 1;
      }
    }
  }

  /**
   * Why a raffle-only login can't be entered here, or null when it can: it needs a Shikari that
   * enters with a login alone, and an account row to sign in with.
   */
  private unenterable(login: DesiredRaffleLogin): string | null {
    if (!this.s.taskAccounts) {
      return "this Shikari can't enter with a login alone: update it and export again";
    }
    if (this.raffleAccountByKey.has(login.key)) return null;
    return login.password === null
      ? "no password on file"
      : "not a login in this backup, and Logins is off";
  }

  /**
   * Deletes every Target login no profile left on the Target side signs in with, and the
   * saved session that goes with it -- a login for a profile that came out, or for one
   * deleted long ago (336 on the main instance), or the unused twin of a profile's own.
   *
   * Kept: the login of each of this instance's profiles (see syncAccounts) and raffle-only
   * logins (syncRaffleAccounts), EVERY login whose address is a remaining Target profile's that
   * the export doesn't run -- another runner's, in a group being kept -- capitals and all,
   * since which of those Shikari signs in with is not the export's to judge, and every login a
   * task left signs in with (task.account_id): deleting one would leave its account-only task
   * signing in with nothing, since Shikari's key empties the column rather than refuse. Other
   * sites' logins are never looked at.
   */
  private pruneLogins() {
    const website = this.s.targetWebsiteId;
    const ours = new Set(this.profileIdByKey.values());
    const signedInWith = new Set(
      this.s.taskAccounts
        ? this.db
            .all<{ id: number }>(
              "SELECT DISTINCT account_id AS id FROM task WHERE account_id IS NOT NULL",
            )
            .map((r) => Number(r.id))
        : [],
    );
    const onTarget = new Set(
      this.db
        .all<{ id: number }>(
          "SELECT DISTINCT profile_id AS id FROM task WHERE website_id = ? AND profile_id IS NOT NULL",
          [website],
        )
        .map((r) => Number(r.id)),
    );
    const theirs = new Set<string>();
    for (const p of this.db.all<{ id: number; email: string | null; group_name: string | null }>(
      `SELECT p.id, p.email, g.name AS group_name
         FROM profile p LEFT JOIN profile_group g ON g.id = p.profile_group_id`,
    )) {
      if (ours.has(Number(p.id))) continue;
      if (isTargetGroupName(p.group_name) || onTarget.has(Number(p.id))) theirs.add(lower(p.email));
    }

    for (const account of this.db.all<{
      id: number;
      username: string;
      cookie_jar_id: number | null;
      mobile_cookie_jar_id: number | null;
    }>(
      "SELECT id, username, cookie_jar_id, mobile_cookie_jar_id FROM account WHERE website_id = ?",
      [website],
    )) {
      if (
        this.logins.has(Number(account.id)) ||
        signedInWith.has(Number(account.id)) ||
        theirs.has(lower(account.username))
      )
        continue;
      this.db.run("DELETE FROM account WHERE id = ?", [account.id]);
      for (const jar of [account.cookie_jar_id, account.mobile_cookie_jar_id])
        if (jar !== null) this.dropJarIfUnused(Number(jar));
      this.report.accounts.removed += 1;
    }
  }

  /**
   * Deletes every mailbox nothing reads codes from: not one of this instance's profiles'
   * (from the vault), not set on any task that is left, and not the inbox of any profile
   * left in the backup, on any site. That last is deliberately broad -- Shikari may read a
   * profile's own inbox without a task naming it -- so a mailbox only goes when nothing at
   * all could be using it.
   */
  private pruneMailboxes() {
    const used = new Set(
      this.db
        .all<{ id: number }>(
          "SELECT DISTINCT imap_account_id AS id FROM task WHERE imap_account_id IS NOT NULL",
        )
        .map((r) => Number(r.id)),
    );
    for (const id of this.imapIdByMailbox.values()) used.add(id);
    const inboxes = new Set(
      this.db.all<{ email: string | null }>("SELECT email FROM profile").map((r) => lower(r.email)),
    );
    for (const row of this.db.all<{ id: number; username: string | null }>(
      "SELECT id, username FROM imap_account",
    )) {
      if (used.has(Number(row.id)) || inboxes.has(lower(row.username))) continue;
      this.report.imap.removed += this.db.run("DELETE FROM imap_account WHERE id = ?", [row.id]);
    }
  }

  /**
   * Mailboxes behind this instance's profiles and raffle-only logins. Always resolves which
   * imap_account row each one is -- the checkout and Draw tasks point at it -- and writes only
   * when the section is on.
   */
  private syncImap(write: boolean) {
    const report = this.report.imap;
    const rows = this.s.imap.map((row) => ({ ...row }));
    const seen = new Set<string>();

    for (const box of [
      ...this.people.map((d) => d.mailbox),
      ...this.raffleLogins.map((l) => l.mailbox),
    ]) {
      if (!box) continue;
      const user = lower(box.username);
      if (seen.has(user)) continue;
      seen.add(user);

      const existing =
        rows.find((r) => lower(r.username) === user && lower(r.server) === lower(box.server)) ??
        rows.find((r) => lower(r.username) === user);

      if (!write) {
        if (existing) this.imapIdByMailbox.set(user, existing.id);
        continue;
      }
      if (!existing) {
        const id = this.db.insert(
          `INSERT INTO imap_account (created_at, updated_at, imap_server, port, username, password, is_enabled)
           VALUES (?, NULL, ?, ?, ?, ?, 1)`,
          [this.now, box.server, box.port, box.username, box.password],
        );
        rows.push({
          id,
          server: box.server,
          port: box.port,
          username: box.username,
          password: box.password,
          enabled: true,
        });
        this.imapIdByMailbox.set(user, id);
        report.added.push(box.username);
        continue;
      }
      this.imapIdByMailbox.set(user, existing.id);
      // The server is only rewritten when no other row already holds that (server,
      // username) pair -- the table's unique key -- so a fix can never collide with a copy.
      const serverMoves =
        lower(existing.server) !== lower(box.server) &&
        !rows.some(
          (r) =>
            r.id !== existing.id &&
            lower(r.username) === user &&
            lower(r.server) === lower(box.server),
        );
      const changed =
        existing.password !== box.password ||
        existing.port !== box.port ||
        !existing.enabled ||
        serverMoves;
      if (!changed) {
        report.unchanged += 1;
        continue;
      }
      this.db.run(
        `UPDATE imap_account SET imap_server = ?, port = ?, password = ?, is_enabled = 1, updated_at = ?
         WHERE id = ?`,
        [serverMoves ? box.server : existing.server, box.port, box.password, this.now, existing.id],
      );
      Object.assign(existing, {
        server: serverMoves ? box.server : existing.server,
        password: box.password,
        port: box.port,
        enabled: true,
      });
      report.updated.push(box.username);
    }
  }

  // -------------------------------------------------------------------------
  // Proxies
  // -------------------------------------------------------------------------

  /**
   * Swaps a group's list POSITION BY POSITION: the first new proxy goes into the first
   * existing row, and so on. Ids survive, so browsers pinned to a proxy stay pinned to the
   * same slot. A longer list adds rows; a shorter one removes the tail, and any browser that
   * was pinned to a removed row is moved to the least-used proxy left in the group.
   */
  private syncProxies() {
    for (const list of this.options.proxyLists) {
      const group = this.s.proxyGroups.find((g) => g.id === list.groupId);
      if (!group) {
        this.report.warnings.push(
          `Proxy group ${list.groupId} isn't in this backup; its list was skipped.`,
        );
        continue;
      }
      const old = group.proxies;
      const next = list.proxies;
      let changed = 0;

      const update = this.db.prepare(
        "UPDATE proxy SET host = ?, port = ?, username = ?, password = ?, updated_at = ? WHERE id = ?",
      );
      try {
        for (let i = 0; i < Math.min(old.length, next.length); i++) {
          const [a, b] = [old[i], next[i]];
          if (
            a.host === b.host &&
            a.port === b.port &&
            a.username === b.username &&
            a.password === b.password
          ) {
            continue;
          }
          update.run([b.host, b.port, b.username, b.password, this.now, a.id]);
          changed += 1;
        }
      } finally {
        update.free();
      }

      const insert = this.db.prepare(
        `INSERT INTO proxy (created_at, updated_at, proxy_group_id, host, port, username, password)
         VALUES (?, NULL, ?, ?, ?, ?, ?)`,
      );
      try {
        for (const proxy of next.slice(old.length)) {
          insert.run([this.now, group.id, proxy.host, proxy.port, proxy.username, proxy.password]);
          changed += 1;
        }
      } finally {
        insert.free();
      }

      const removed = old.slice(next.length).map((p) => p.id);
      let browsersMoved = 0;
      if (removed.length > 0) {
        const orphaned: { id: number; proxy_group_id: number | null }[] = [];
        for (const batch of batches(removed)) {
          orphaned.push(
            ...this.db.all<{ id: number; proxy_group_id: number | null }>(
              `SELECT id, proxy_group_id FROM browser WHERE proxy_id IN (${batch.map(() => "?").join(",")})`,
              batch,
            ),
          );
          this.db.run(`DELETE FROM proxy WHERE id IN (${batch.map(() => "?").join(",")})`, batch);
        }
        changed += removed.length;
        this.sticky.reset(group.id);
        for (const browser of orphaned) {
          const home = this.liveGroup(browser.proxy_group_id) ?? group.id;
          this.db.run("UPDATE browser SET proxy_id = ?, updated_at = ? WHERE id = ?", [
            this.sticky.take(home),
            this.now,
            browser.id,
          ]);
          browsersMoved += 1;
        }
      }
      this.sticky.reset(group.id);

      this.report.proxies.push({
        group: group.name,
        before: old.length,
        after: next.length,
        changed,
        browsersMoved,
      });
    }
  }

  // -------------------------------------------------------------------------
  // The "Target" task group, and the Miscellaneous line's: checkout tasks and watchdogs
  // -------------------------------------------------------------------------

  /**
   * The task group rebuilt as "Target", renamed to it if it isn't already: the group
   * targetGroups found -- the one already called "Target", or the one holding most of the
   * Target profiles' checkout tasks ("Target - All Products" on the main instance) -- or a
   * new one when there is neither.
   */
  private claimTargetTaskGroup(): number {
    if (this.targetTaskGroupId !== null) return this.targetTaskGroupId;
    const found = this.groups.tasks;
    if (!found) {
      this.targetTaskGroupId = this.ensureGroup("task_group", TARGET_GROUP, TARGET_COLOR);
      this.report.taskGroup = { name: TARGET_GROUP, renamedFrom: null, created: true };
      return this.targetTaskGroupId;
    }
    const renamed = groupKey(found.name) !== groupKey(TARGET_GROUP);
    if (renamed) {
      this.db.run("UPDATE task_group SET name = ?, updated_at = ? WHERE id = ?", [
        TARGET_GROUP,
        this.now,
        found.id,
      ]);
    }
    this.report.taskGroup = {
      name: renamed ? TARGET_GROUP : found.name,
      renamedFrom: renamed ? found.name : null,
      created: false,
    };
    this.targetTaskGroupId = found.id;
    return found.id;
  }

  /**
   * The groups the tasks section builds in: "Target", and MISC_GROUP when this instance runs
   * the Miscellaneous line and anything in it is picked -- or when the backup already has the
   * group, to be emptied when nothing in it runs here: between the line's drops, and on an
   * instance that leaves the line to Valor. A backup isn't given a group it never had with
   * nothing to put in it.
   */
  private planTaskGroups(): TaskGroupPlan[] {
    const misc = new Set(this.desired.products.filter((p) => p.misc).map((p) => p.sku));
    const targetId = this.claimTargetTaskGroup();
    const target: TaskGroupPlan = {
      id: targetId,
      name: this.report.taskGroup?.name ?? TARGET_GROUP,
      skusOf: (d) => d.skus.filter((sku) => !misc.has(sku)),
      checkout: this.report.checkout,
      watchdogs: this.report.watchdogs,
      borrow: { watchdog: null, remote: null },
      keepsRemote: true,
      taskByKey: new Map(),
      running: [],
      order: [],
    };
    const runs = this.desired.misc.runs;
    const skusOf = (d: DesiredProfile) => (runs ? d.skus.filter((sku) => misc.has(sku)) : []);
    const found = findGroup(this.s.taskGroups, MISC_GROUP);
    const picked = this.people.some((d) => this.profileIdByKey.has(d.key) && skusOf(d).length > 0);
    if (!found && !picked) return [target];

    this.miscTaskGroupId = found?.id ?? this.ensureGroup("task_group", MISC_GROUP, MISC_COLOR);
    const report: NonNullable<BuildReport["misc"]> = {
      name: found?.name ?? MISC_GROUP,
      runs,
      created: !found,
      checkout: { added: [], removed: [], changed: [], unchanged: 0, untouched: [] },
      watchdogs: { before: [], after: [], remote: { before: 0, after: 0 } },
    };
    this.report.misc = report;
    const targetWatchdogs = this.s.tasks.filter((t) => t.groupId === targetId && isWatchdog(t));
    return [
      target,
      {
        id: this.miscTaskGroupId,
        name: report.name,
        skusOf,
        checkout: report.checkout,
        watchdogs: report.watchdogs,
        borrow: {
          watchdog: targetWatchdogs.find((t) => !isRemoteWatchdog(t)) ?? null,
          remote: targetWatchdogs.find(isRemoteWatchdog) ?? null,
        },
        keepsRemote: false,
        taskByKey: new Map(),
        running: [],
        order: [],
      },
    ];
  }

  /**
   * Every profile of ours gets exactly ONE Target checkout task in each group it runs
   * products from: "Target" for its picks outside the Miscellaneous line, MISC_GROUP for its
   * picks in it.
   *
   * A profile's existing tasks are used wherever they sit -- the main instance keeps some in
   * "NO IMAP" -- and moved where they are needed, keeping their browser, session and preload
   * state: each group keeps the task the profile already has there, and a group still
   * without one takes the oldest one left, from wherever it is, before a new one is built.
   * Building a second one beside it would run the member twice. A profile of ours that this
   * instance isn't running loses its Target checkout tasks wherever they are, and so does a
   * group whose products a profile no longer runs from it; a profile the site doesn't know
   * keeps its tasks exactly as they are.
   */
  private syncTargetTasks(match: ProfileMatch) {
    this.plans = this.planTaskGroups();
    const [target] = this.plans;
    const report = this.report.checkout;
    const names = new Map(this.s.profiles.map((p) => [p.id, p.name]));
    const groupNames = new Map(this.s.taskGroups.map((g) => [g.id, g.name]));
    const productsOf = (taskId: number) =>
      this.s.products.filter((p) => p.taskId === taskId).map((p) => p.data);
    const planOf = (task: STask) => this.plans.find((plan) => plan.id === task.groupId);

    // --- checkout ---
    const ours = this.s.tasks.filter(
      (t) => this.isTargetCheckout(t) && t.profileId !== null && match.managed.has(t.profileId),
    );
    // Oldest first, as the snapshot reads them.
    const byProfile = new Map<number, STask[]>();
    for (const task of ours) push(byProfile, task.profileId as number, task);
    // Tasks already dealt with: synced, created, or removed as a duplicate.
    const handled = new Set<number>();

    for (const d of this.people) {
      const profileId = this.profileIdByKey.get(d.key);
      if (profileId === undefined) {
        if (d.skus.length > 0) report.missingProfile.push(d.name);
        continue;
      }
      const wanted = this.plans.filter((plan) => plan.skusOf(d).length > 0);
      if (wanted.length === 0) {
        report.noProducts.push(d.name);
        continue;
      }
      // Each group it runs products from keeps the task it has there; a group still without
      // one takes the oldest left, from wherever it is.
      const spare = [...(byProfile.get(profileId) ?? [])];
      const taskIn = (plan: TaskGroupPlan) => {
        const i = spare.findIndex((t) => t.groupId === plan.id);
        return i < 0 ? undefined : spare.splice(i, 1)[0];
      };
      const kept = new Map(wanted.map((plan) => [plan, taskIn(plan)]));
      for (const plan of wanted) {
        if (!kept.get(plan)) kept.set(plan, spare.shift());
      }

      // Whatever is left is a second copy -- or its task in a group it runs nothing from now.
      for (const copy of spare) {
        const own = planOf(copy);
        this.deleteTask(copy.id);
        (own ?? target).checkout.removed.push({
          profile: own && !wanted.includes(own) ? d.name : `${d.name} (a second copy)`,
          skus: productsOf(copy.id).length,
        });
        handled.add(copy.id);
      }

      for (const plan of wanted) {
        const skus = plan.skusOf(d);
        plan.running.push(...skus);
        const task = kept.get(plan);
        if (!task) {
          const id = this.createCheckoutTask(plan, profileId, d, skus);
          handled.add(id);
          plan.taskByKey.set(d.key, id);
          plan.checkout.added.push({ profile: d.name, skus: skus.length });
          continue;
        }
        handled.add(task.id);
        plan.taskByKey.set(d.key, task.id);
        const from = groupNames.get(task.groupId ?? -1);
        const change = this.syncCheckoutTask(task, d, skus, plan, from);
        if (change) plan.checkout.changed.push(change);
        else plan.checkout.unchanged += 1;
      }
    }

    // What's left of ours belongs to profiles this instance isn't running: they come off,
    // which is what not being selected means. A profile deleted above has already taken its
    // tasks with it, and is listed here all the same, since its task is gone either way.
    for (const task of ours) {
      if (handled.has(task.id)) continue;
      const label = names.get(task.profileId as number) ?? `profile ${task.profileId}`;
      (planOf(task) ?? target).checkout.removed.push({
        profile: match.duplicates.has(task.profileId as number)
          ? `${label} (a second copy)`
          : label,
        skus: productsOf(task.id).length,
      });
      this.deleteTask(task.id);
    }
    // Other people's checkout tasks in the groups stay as they are.
    for (const task of this.s.tasks) {
      const plan = planOf(task);
      if (!plan || !this.isTargetCheckout(task) || handled.has(task.id)) continue;
      if (task.profileId !== null && match.managed.has(task.profileId)) continue;
      plan.checkout.untouched.push(
        task.profileId === null
          ? `task ${task.id}`
          : (names.get(task.profileId) ?? `task ${task.id}`),
      );
    }

    // A checkout task's browser in a proxy group with no proxies has nothing to run on --
    // "Resi" emptied for a new list, say -- and Shikari would only say so mid-drop. Both
    // groups' checkout tasks run on the one proxy group, so it's said once, for both.
    const group = this.liveGroup(this.options.tasks.checkoutProxyGroupId);
    const using = this.plans.filter((plan) => plan.taskByKey.size > 0);
    if (
      group !== null &&
      using.length > 0 &&
      !this.db.get("SELECT 1 FROM proxy WHERE proxy_group_id = ? LIMIT 1", [group])
    ) {
      const name = this.s.proxyGroups.find((g) => g.id === group)?.name ?? `group ${group}`;
      const where = using.map((plan) => `"${plan.name}"`).join(" and ");
      this.report.warnings.push(
        `Proxy group "${name}" has no proxies, so the checkout tasks in ${where} have none to run on.`,
      );
    }

    // --- watchdogs, and each group's layout ---
    for (const plan of this.plans) {
      plan.order = [
        ...this.syncWatchdogs(plan),
        ...this.byMember.flatMap((d) => plan.taskByKey.get(d.key) ?? []),
      ];
    }
  }

  /**
   * How many of each TCIN a profile's checkout buys: the qty its member picked for it, or the
   * standard qty -- or the product's posted limit, where that's lower (defaultQtyFor). Never
   * past MAX_QTY, the most a member can pick, and never none (see runnableQty). The site sends
   * neither; this is the last line of defence.
   *
   * A limit lowers only the qty nobody picked. One a member picked past it is theirs, warned
   * on the page, and runs as picked.
   */
  private qtyFor(d: DesiredProfile): (sku: string) => number {
    const standard = this.options.tasks.checkoutQty;
    const limits = new Map(this.desired.products.map((p) => [p.sku, p.maxQty]));
    return (sku) => runnableQty(d.qty[sku], defaultQtyFor(limits.get(sku), standard));
  }

  /**
   * A group's watchdogs: every TCIN its checkout tasks run, in catalog order, split into
   * lists of skusPerWatchdog with a watchdog per check interval on each -- the group's own
   * re-pointed first, in the order they were made -- and its remote watchdogs. Answers them in
   * the order they go at the top of the group: the remote ones, then each list's.
   */
  private syncWatchdogs(plan: TaskGroupPlan): number[] {
    const report = plan.watchdogs;
    const settings = this.options.tasks;
    const inGroup = this.s.tasks.filter((t) => t.groupId === plan.id);
    const productsOf = (taskId: number) =>
      this.s.products.filter((p) => p.taskId === taskId).map((p) => p.data);
    const order = new Map(this.desired.products.map((p, i) => [p.sku, i]));
    const watched = [...new Set(plan.running)].sort(
      (a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) || a.localeCompare(b),
    );
    const perList = Math.max(1, settings.watchdogIntervals.length);
    const size = Math.max(1, Math.min(30, settings.skusPerWatchdog));
    const lists: string[][] = [];
    for (let i = 0; i < watched.length; i += size) lists.push(watched.slice(i, i + size));

    const watchdogs = inGroup.filter((t) => isWatchdog(t) && !isRemoteWatchdog(t));
    const remotes = inGroup.filter(isRemoteWatchdog);
    const template = watchdogs[0] ?? plan.borrow.watchdog;

    report.before = watchdogs.map((w) => ({
      interval: checkInterval(w),
      skus: productsOf(w.id),
    }));
    const after: WatchList[] = [];
    const watching: number[] = [];
    let slot = 0;
    for (const skus of lists) {
      for (const interval of settings.watchdogIntervals.slice(0, perList)) {
        const existing = watchdogs[slot];
        if (existing) {
          this.syncWatchdog(existing, skus, interval);
          watching.push(existing.id);
        } else {
          watching.push(this.createWatchdog(plan.id, skus, interval, template, false));
        }
        after.push({ interval, skus });
        slot += 1;
      }
    }
    for (const extra of watchdogs.slice(slot)) this.deleteTask(extra.id);
    report.after = after;

    // "Target"'s are kept even while nothing is picked: it is set up between drops, not only
    // for one. MISC_GROUP's go with the last of its line's picks.
    const wantRemote =
      watched.length > 0 || plan.keepsRemote ? Math.max(0, settings.remoteWatchdogs) : 0;
    const remote = remotes.slice(0, wantRemote).map((t) => t.id);
    for (let i = remotes.length; i < wantRemote; i++) {
      const shape = remotes[0] ?? plan.borrow.remote ?? template;
      remote.push(this.createWatchdog(plan.id, [], null, shape, true));
    }
    for (const extra of remotes.slice(wantRemote)) this.deleteTask(extra.id);
    report.remote = { before: remotes.length, after: wantRemote };
    return [...remote, ...watching];
  }

  private syncCheckoutTask(
    task: STask,
    d: DesiredProfile,
    skus: string[],
    plan: TaskGroupPlan,
    fromGroup: string | undefined,
  ): TaskChange | null {
    const products = this.syncProducts(task.id, skus, this.qtyFor(d));
    const other: string[] = [];
    if (task.groupId !== plan.id) {
      // In at the bottom, like a task added to the group: its place in the one it came from
      // means nothing here. orderGroupTasks finds it its own.
      if (this.s.taskOrder) {
        this.db.run("UPDATE task SET task_group_id = ?, order_index = ? WHERE id = ?", [
          plan.id,
          this.endOfGroup(plan.id),
          task.id,
        ]);
      } else {
        this.db.run("UPDATE task SET task_group_id = ? WHERE id = ?", [plan.id, task.id]);
      }
      other.push(fromGroup ? `moved in from "${fromGroup}"` : "moved in");
    }
    if (products.prices > 0) other.push("min/max price reset");

    const imapId = d.mailbox ? this.imapIdByMailbox.get(lower(d.mailbox.username)) : undefined;
    if (imapId !== undefined && imapId !== task.imapId) {
      this.db.run("UPDATE task SET imap_account_id = ? WHERE id = ?", [imapId, task.id]);
      other.push("app password");
    }
    if (this.moveBrowser(task.browserId, this.options.tasks.checkoutProxyGroupId))
      other.push("proxy group");

    if (
      products.added.length === 0 &&
      products.removed.length === 0 &&
      products.qty.length === 0 &&
      other.length === 0
    )
      return null;
    this.db.run("UPDATE task SET updated_at = ? WHERE id = ?", [this.now, task.id]);
    return {
      profile: d.name,
      added: products.added,
      removed: products.removed,
      qty: products.qty,
      other,
    };
  }

  private createCheckoutTask(
    plan: TaskGroupPlan,
    profileId: number,
    d: DesiredProfile,
    skus: string[],
  ): number {
    const template = this.checkoutTemplate();
    const browserId = this.createBrowser(
      this.options.tasks.checkoutProxyGroupId ?? template.proxyGroupId,
      this.fingerprintFor("checkout"),
    );
    const imapId = d.mailbox ? (this.imapIdByMailbox.get(lower(d.mailbox.username)) ?? null) : null;
    const id = this.insertTask({
      groupId: plan.id,
      type: template.type,
      flowKey: template.flowKey,
      targetKind: template.targetKind,
      profileId,
      browserId,
      imapId,
      genericData: "{}",
      options: template.options,
      state: "{}",
    });
    this.syncProducts(id, skus, this.qtyFor(d));
    return id;
  }

  /**
   * The shape a new checkout task copies, in either group: the most common one in the Target
   * task group.
   */
  private checkoutTemplate() {
    const groupId = this.targetTaskGroupId;
    const all = this.s.tasks.filter((t) => this.isTargetCheckout(t));
    const pool = all.filter((t) => t.groupId === groupId);
    const tasks = pool.length > 0 ? pool : all;
    const options = mostCommon(
      tasks.map((t) => t.options).filter((o): o is string => Boolean(o?.trim().startsWith("{"))),
    );
    const first = tasks[0];
    return {
      type: first?.type ?? "Checkout",
      flowKey: first?.flowKey ?? "checkout",
      targetKind: first ? first.targetKind : TARGET_METHOD,
      options: options ?? pyJson(DEFAULT_CHECKOUT_OPTIONS),
      proxyGroupId: mostCommon(
        tasks
          .map((t) => this.liveGroup(this.s.browsers.get(t.browserId)?.proxyGroupId ?? null))
          .filter((id) => id !== null),
      ),
    };
  }

  private syncWatchdog(task: STask, skus: string[], interval: number) {
    const options = jsonObject(task.options);
    let touched = false;
    if (options.check_interval !== interval) {
      options.check_interval = interval;
      this.db.run("UPDATE task SET options = ? WHERE id = ?", [pyJson(options), task.id]);
      touched = true;
    }
    // A watchdog's products buy nothing: no qty, as Shikari leaves them.
    const products = this.syncProducts(task.id, skus, () => null);
    if (products.added.length || products.removed.length || products.qty.length || products.prices)
      touched = true;
    if (this.moveBrowser(task.browserId, this.options.tasks.watchdogProxyGroupId)) touched = true;
    if (touched) this.db.run("UPDATE task SET updated_at = ? WHERE id = ?", [this.now, task.id]);
  }

  private createWatchdog(
    groupId: number,
    skus: string[],
    interval: number | null,
    template: STask | null,
    remote: boolean,
  ): number {
    const generic = template ? jsonObject(template.genericData) : { ...DEFAULT_WATCHDOG_DATA };
    const state = template
      ? jsonObject(template.state)
      : Object.fromEntries(DEFAULT_WATCHDOG_STATE_KEYS.map((key) => [key, null]));
    // A new phone for every watchdog -- see device.ts.
    const device = freshDeviceData(generic.ios_device_data, this.options.random, this.options.now);
    generic.ios_device_data = device;
    if (!template || "ios_device_data" in state) state.ios_device_data = device;

    const options = remote ? {} : { ...jsonObject(template?.options), check_interval: interval };
    const browserId = remote
      ? this.createBrowser(null, this.fingerprintFor("watchdog"))
      : this.createBrowser(
          this.options.tasks.watchdogProxyGroupId ??
            (template ? (this.s.browsers.get(template.browserId)?.proxyGroupId ?? null) : null),
          this.fingerprintFor("watchdog"),
        );
    const id = this.insertTask({
      groupId,
      type: template?.type ?? "Watchdog",
      flowKey: template?.flowKey ?? "watchdog",
      targetKind: remote ? "remote" : TARGET_METHOD,
      profileId: null,
      browserId,
      imapId: null,
      genericData: pyJson(generic),
      options: pyJson(options),
      state: pyJson(state),
    });
    if (skus.length > 0) this.syncProducts(id, skus, () => null);
    return id;
  }

  /**
   * Lays a group out the way the operator builds "Target" by hand: the watchdogs at the top
   * -- the remote one, then each product list's in interval order -- and below them every
   * member's checkout tasks together (see byMember). Anything else follows, as it was.
   * MISC_GROUP is laid out the same way, on its own places.
   *
   * Edited in place alone, a group would keep its old order and gain every new task at the
   * bottom -- a watchdog for a longer product list under all the checkout tasks, a member's
   * new profile far from their others. So the group's tasks trade places: the places they
   * hold, handed out in this order. Another site's task in the group keeps its place, like
   * everything else of another site's. A group already in order is left exactly as it is.
   *
   * A task's place is its `order_index`, which Shikari lists a group by since drag-and-drop.
   * Before that it listed a group by id, so a backup from then has its tasks trade ids, each
   * task's products moving with it. Nothing else in a backup holds a task id, so nothing is
   * left pointing at the wrong task.
   */
  private orderGroupTasks(groupId: number, order: number[]) {
    const ordered = this.s.taskOrder;
    // The group's Target tasks as Shikari lists them, with the place each one holds.
    const rows = this.db.all<{ id: number; place: number }>(
      `SELECT id, ${ordered ? "order_index" : "id"} AS place FROM task
        WHERE task_group_id = ? AND website_id = ? ORDER BY place, id`,
      [groupId, this.s.targetWebsiteId],
    );
    const place = new Map(rows.map((r) => [Number(r.id), Number(r.place)]));
    const first = order.filter((id) => place.has(id));
    const placed = new Set(first);
    const layout = [...first, ...[...place.keys()].filter((id) => !placed.has(id))];
    // The i-th task in the layout takes the i-th place. No two share one, which would leave
    // their order to Shikari: ids can't repeat, but an order_index can.
    const places = rows.map((r) => Number(r.place));
    for (let i = 1; i < places.length; i++) places[i] = Math.max(places[i], places[i - 1] + 1);
    const moves = layout.flatMap((from, i) =>
      place.get(from) === places[i] ? [] : [{ from, to: places[i] }],
    );
    if (moves.length === 0) return;

    if (ordered) {
      const update = this.db.prepare("UPDATE task SET order_index = ? WHERE id = ?");
      try {
        for (const m of moves) update.run([m.to, m.from]);
      } finally {
        update.free();
      }
      return;
    }

    // Ids, by way of ids no task has, so no two tasks ever hold the same one.
    const top = Number(this.db.get<{ id: number }>("SELECT MAX(id) AS id FROM task")?.id);
    const task = this.db.prepare("UPDATE task SET id = ? WHERE id = ?");
    const products = this.db.prepare("UPDATE target_product SET task_id = ? WHERE task_id = ?");
    try {
      for (const step of [
        moves.map((m, i) => [top + 1 + i, m.from]),
        moves.map((m, i) => [m.to, top + 1 + i]),
      ]) {
        for (const params of step) {
          task.run(params);
          products.run(params);
        }
      }
    } finally {
      task.free();
      products.free();
    }
    for (const m of moves) this.renumbered.set(m.to, m.from);
  }

  // -------------------------------------------------------------------------
  // "Target - Profile Updates": a Wipe Account task per profile whose details moved
  // -------------------------------------------------------------------------

  /**
   * Why one of this instance's profiles is due a wipe, in the review's words -- or null when
   * it isn't. Due when this export ADDS it to the backup -- new on the site, switched back on (a
   * switched-off profile is deleted from the backup), or moved over from the other instance --
   * since whatever its Target account has saved was never put there by this backup; when this
   * export CHANGES its card, an address, or the login it signs in with -- everything
   * updateProfile reports but the profile's name in Shikari, a label Target never sees; or
   * while a change to it is UNCONFIRMED on the site, since an edit an earlier export already
   * wrote shows in nothing this backup holds.
   */
  private wipeReason(d: DesiredProfile): string[] | null {
    if (this.created.has(d.key)) return ["new to this backup"];
    const changed = (this.changed.get(d.key) ?? []).filter((field) => field !== "profile name");
    if (changed.length > 0) return changed;
    if (d.pending) {
      return [
        d.pending.fields.length > 0 ? `unconfirmed: ${d.pending.fields.join(", ")}` : "unconfirmed",
      ];
    }
    return null;
  }

  /**
   * A Wipe Account task for each profile whose details on the Target account are out of date
   * (wipeReason), so the old card and addresses come off it before a checkout signs in.
   *
   * Until 2026-12-12 only an UNCONFIRMED change earned one. A queue confirmed before the export
   * was built -- or a change confirmed after an earlier export had written it -- left the
   * group empty, however many cards and addresses the export had just rewritten. What the
   * export itself changes now counts as well, whoever confirmed what, and when.
   *
   * KEPT until Shikari runs it: a wipe in the group, of one of this instance's profiles, that
   * Shikari has never touched (untouched) stays exactly as it is, and its profile gets no second
   * one. The backups are rebuilt daily now, and clearing a wipe the day after it was made would
   * leave the old card on the account for good once the change behind it was confirmed. Every
   * other wipe of this instance's profiles goes, wherever it is -- the ones Shikari has had, and
   * those made by hand before there was a group ("Target Wipe Account" on the main instance) --
   * and so does anything else in the group. The group reads in member order, like "Target".
   *
   * Each new one is a COPY of a Wipe Account task the backup has -- on the main instance,
   * type "Wipe Account", flow "wipe_account", target_kind NULL, options and generic data
   * "{}", no mailbox, no products -- so a Shikari update that changes the shape is picked up
   * from the backup itself. Whatever the template leaves unset (its mailbox, its pinned
   * proxy) the copy leaves unset too, and a browser group that no longer exists is swapped
   * for the checkout one. With nothing to copy, the built-in shape is the same.
   */
  private syncWipes() {
    const report = this.report.wipes;
    const owned = findGroup(this.s.taskGroups, UPDATES_GROUP);
    const target = this.s.targetWebsiteId;
    const wipes = this.s.tasks.filter((t) => isWipe(t) && t.websiteId === target);
    const outside = wipes.filter((t) => !owned || t.groupId !== owned.id);
    const template =
      outside.find((t) =>
        groupKey(this.s.taskGroups.find((g) => g.id === t.groupId)?.name).includes("wipe"),
      ) ??
      outside[0] ??
      wipes[0] ??
      null;

    const ours = new Set(this.profileIdByKey.values());
    /** Profile id -> its wipe still waiting to be run, kept where it is. */
    const waiting = new Map<number, number>();
    for (const task of this.s.tasks) {
      const inGroup = owned !== undefined && task.groupId === owned.id;
      const mine =
        isWipe(task) &&
        task.websiteId === target &&
        task.profileId !== null &&
        ours.has(task.profileId);
      if (!inGroup && !mine) continue;
      if (inGroup && mine && untouched(task) && !waiting.has(task.profileId!)) {
        waiting.set(task.profileId!, task.id);
        continue;
      }
      if (this.deleteTask(task.id)) report.removed += 1;
    }

    const due = this.byMember.filter((d) => this.wipeReason(d) !== null);
    // Nothing due and no group yet: the backup isn't given an empty group it never had. (Any
    // wipe kept is in the group, so there is one.)
    if (due.length === 0 && !owned) return;
    const groupId = owned?.id ?? this.ensureGroup("task_group", UPDATES_GROUP, UPDATES_COLOR);

    const shape = template ?? DEFAULT_WIPE;
    const templateBrowser = template ? this.s.browsers.get(template.browserId) : undefined;
    const browserGroup =
      this.liveGroup(templateBrowser?.proxyGroupId ?? null) ??
      this.liveGroup(this.options.tasks.checkoutProxyGroupId) ??
      this.checkoutTemplate().proxyGroupId;
    const templateProducts = template
      ? this.s.products.filter((p) => p.taskId === template.id)
      : [];
    const generic = jsonObject(shape.genericData);
    // The group's wipes in the order the "Target" group reads, kept and new alike.
    const order: number[] = [];
    for (const d of this.byMember) {
      const why = this.wipeReason(d);
      const profileId = this.profileIdByKey.get(d.key);
      const kept = profileId === undefined ? undefined : waiting.get(profileId);
      if (kept !== undefined) {
        order.push(kept);
        report.kept.push({ name: d.name, owner: d.ownerName, ...(why ? { fields: why } : {}) });
        continue;
      }
      if (why === null) continue;
      if (profileId === undefined) {
        this.report.warnings.push(
          `${d.name} has pending changes but isn't a profile in this backup, so it got no wipe.`,
        );
        continue;
      }
      report.template = template ? "copied" : "built-in";
      const data = { ...generic };
      if ("ios_device_data" in data) {
        data.ios_device_data = freshDeviceData(
          data.ios_device_data,
          this.options.random,
          this.options.now,
        );
      }
      const id = this.insertTask({
        groupId,
        type: shape.type,
        flowKey: shape.flowKey,
        targetKind: shape.targetKind,
        profileId,
        browserId: this.createBrowser(browserGroup, this.fingerprintFor("wipe"), {
          pin: templateBrowser?.proxyId != null,
        }),
        // Only where the template reads a mailbox, and then the profile's own -- never the
        // template's, which belongs to whoever the copied task was for.
        imapId:
          !template || template.imapId === null || !d.mailbox
            ? null
            : (this.imapIdByMailbox.get(lower(d.mailbox.username)) ?? null),
        genericData: "ios_device_data" in data ? pyJson(data) : shape.genericData,
        options: shape.options,
        state: "{}",
      });
      if (templateProducts.length > 0) {
        const qty = new Map(templateProducts.map((p) => [p.data, p.qty]));
        this.syncProducts(
          id,
          templateProducts.map((p) => p.data),
          (sku) => qty.get(sku) ?? null,
        );
      }
      order.push(id);
      report.added.push({ name: d.name, owner: d.ownerName, fields: why });
    }
    this.wipeGroup = { id: groupId, order };
  }

  // -------------------------------------------------------------------------
  // Raffles: "Target Raffles <n>" task groups of up to ten raffles, a Draw task per entrant
  // -------------------------------------------------------------------------

  /**
   * Every profile of ours entered in raffles gets ONE Draw task per raffle group, holding the
   * raffles of that group it's entered in -- see the note at the top -- and so does every
   * raffle-only login of this instance's: an account-only one, after its member's profiles.
   *
   * Or TWO, while some of them are still to enter: a task has one mode for all its products, so
   * the raffles Shikari has run for it stay together on a task checking their status, and the
   * ones it hasn't go on another, entering. Which is which the backup says by the task alone:
   * every raffle on a task Shikari has started counts as entered (neverStarted), as it did when
   * a task held one. So a raffle listed later is entered without sending the others in again,
   * and the export after it has run folds the two back into one.
   *
   * The entries the export answers for are the Target Draw ENTRIES of profiles it answers for
   * (match.managed), in a raffle group or holding nothing but raffles the site lists; and the
   * ACCOUNT-ONLY entries in a raffle group -- the groups are the export's, so a login entered
   * there before and not now is the export's to take out -- but a profile's login it keeps its
   * hands off, and anywhere else a raffle-only login's the site knows
   * (DesiredInstance.knownLogins), under the same rule. Of an entrant's tasks holding a raffle,
   * one in the raffle's group stays, and failing that the oldest is moved in; the others'
   * raffles are folded into it, and they go. A profile with none of its own takes over the
   * account-only entry of the raffle-only login it was, kept where it has got to. An entry of
   * ours that no raffle here needs -- not entered any more, the raffle deleted from the site,
   * the profile gone, the login switched off or on the other bot -- goes too. Anyone else's Draw
   * task stays exactly where it is, and keeps its group.
   *
   * So does a WIN'S CHECKOUT, anybody's: a Draw task that isn't an entry (isDrawEntry), or
   * that sits in "Target Raffle Wins" whatever it says it does. Its entrant is still entered
   * as far as the site knows, so the group's line names it (`won`) and it gets no entry made
   * beside the checkout -- which would enter a drawing it has already won.
   */
  private syncRaffles(match: ProfileMatch) {
    const report = this.report.raffles;
    const website = this.s.targetWebsiteId;
    const names = new Map(this.s.profiles.map((p) => [p.id, p.name]));
    const productsOf = new Map<number, { sku: string; method: string }[]>();
    for (const p of this.s.products) {
      if (p.taskId !== null) push(productsOf, p.taskId, { sku: p.data, method: p.method });
    }
    const skusOf = (taskId: number) => (productsOf.get(taskId) ?? []).map((p) => p.sku);
    const wins = findGroup(this.s.taskGroups, WINS_GROUP)?.id ?? null;
    // The export's own first, by number, then the rest as Shikari lists them: raffles come
    // together in the first of them with room (packRaffles).
    const raffleGroups = this.s.taskGroups
      .filter((g) => isRaffleGroupName(g.name) && g.id !== wins)
      .sort(
        (a, b) =>
          (raffleGroupNumber(a.name) ?? Infinity) - (raffleGroupNumber(b.name) ?? Infinity) || 0,
      );
    const inRaffleGroup = new Set(raffleGroups.map((g) => g.id));
    const raffleName = new Map(this.desired.raffles.map((r) => [r.sku, r.name]));
    const listed = (sku: string) => raffleName.has(sku);

    const draws = this.s.tasks.filter((t) => isDraw(t) && t.websiteId === website);
    const isEntry = (t: STask) =>
      (wins === null || t.groupId !== wins) &&
      isDrawEntry(
        t,
        (productsOf.get(t.id) ?? []).map((p) => p.method),
      );
    const entries = draws.filter(isEntry);
    // What a new entry copies: a profile's the backup's profile entries, a login's its
    // account-only ones.
    this.drawEntries = entries.filter((t) => t.accountId === null);
    this.loginDrawEntries = entries.filter((t) => t.accountId !== null);
    /** The Draw tasks that aren't entries: wins' checkouts. Read, to know who won; never written. */
    const checkouts = draws.filter((t) => !isEntry(t));
    // Outside the raffle groups, an entry made by hand: ours when the site lists every raffle on
    // it. One holding any other is the operator's, entering something the site knows nothing of.
    const allListed = (t: STask) => skusOf(t.id).length > 0 && skusOf(t.id).every(listed);
    const ours = entries.filter(
      (t) =>
        t.profileId !== null &&
        match.managed.has(t.profileId) &&
        ((t.groupId !== null && inRaffleGroup.has(t.groupId)) || allListed(t)),
    );

    // Account-only entries, by the address they sign in with.
    const usernames = new Map(this.s.accounts.map((a) => [a.id, lower(a.username)]));
    const emailOf = (t: STask) =>
      t.profileId === null && t.accountId !== null ? (usernames.get(t.accountId) ?? null) : null;
    const loginsHere = new Map(this.desired.raffleLogins.map((l) => [lower(l.email), l]));
    const knownLogins = new Map(this.desired.knownLogins.map((k) => [lower(k.email), k]));
    const profilesHere = new Map(this.desired.profiles.map((d) => [lower(d.email), d]));
    // The logins of Target profiles the export keeps its hands off: a kept group's.
    const keptProfiles = new Set(
      this.s.profiles
        .filter((p) => !match.managed.has(p.id) && isTargetGroupName(this.groupName(p.groupId)))
        .map((p) => lower(p.email)),
    );
    const loginOurs = entries.filter((t) => {
      const email = emailOf(t);
      if (email === null) return false;
      const raffleOnly = loginsHere.has(email) || knownLogins.has(email);
      if (t.groupId !== null && inRaffleGroup.has(t.groupId)) {
        return raffleOnly || !keptProfiles.has(email);
      }
      return raffleOnly && allListed(t);
    });

    // Our entrants, in the order a group lists them: each member's profiles and then their
    // raffle-only logins, members as their profiles put them (byMember) and the ones with
    // logins alone after.
    type Entry = { profile: DesiredProfile } | { login: DesiredRaffleLogin };
    const byOwner = new Map<string, Entry[]>();
    for (const d of this.byMember) push(byOwner, d.ownerId, { profile: d });
    for (const l of this.raffleLogins) push(byOwner, l.ownerId, { login: l });
    const entrants: RaffleEntrant[] = [];
    const missingLogins: string[] = [];
    for (const entry of [...byOwner.values()].flat()) {
      const of = "login" in entry ? entry.login : entry.profile;
      const raffles = new Set(of.raffles.filter(listed));
      if (raffles.size === 0) continue;
      const asLogin = loginOurs.filter((t) => emailOf(t) === lower(of.email));
      if ("login" in entry) {
        const { login } = entry;
        const why = this.unenterable(login);
        if (why !== null) {
          missingLogins.push(`${login.email} (${why})`);
          continue;
        }
        const won = checkouts.filter((t) => emailOf(t) === lower(login.email));
        entrants.push({
          who: {
            profileId: null,
            accountId: this.raffleAccountByKey.get(login.key) as number,
            mailbox: login.mailbox,
          },
          label: loginName(login.email),
          raffles,
          tasks: asLogin,
          checkouts: won,
          won: new Set(won.flatMap((t) => skusOf(t.id))),
        });
        continue;
      }
      const d = entry.profile;
      const profileId = this.profileIdByKey.get(d.key);
      if (profileId === undefined) {
        const into = [...raffles].map((sku) => raffleName.get(sku));
        report.missingProfile.push(`${d.name} (${into.join(", ")})`);
        continue;
      }
      const won = checkouts.filter((t) => t.profileId === profileId);
      entrants.push({
        who: { profileId, accountId: null, mailbox: d.mailbox },
        label: d.name,
        raffles,
        // Its own, then any it had as a raffle-only login, before it became this profile: the
        // same account, so the same entries.
        tasks: [...ours.filter((t) => t.profileId === profileId), ...asLogin],
        checkouts: won,
        won: new Set(won.flatMap((t) => skusOf(t.id))),
      });
    }
    const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
    report.missingLogin.push(...missingLogins.sort(collator.compare));

    // The raffles there is something to build for. One whose every entrant here has won, and
    // holds no entry, has none: a group made for it would only ever be empty.
    const holds = (t: STask, sku: string) => skusOf(t.id).includes(sku);
    const enters = (e: RaffleEntrant, sku: string) =>
      e.raffles.has(sku) && (e.tasks.some((t) => holds(t, sku)) || !e.won.has(sku));
    const building = this.desired.raffles
      .map((r) => r.sku)
      .filter((sku) => entrants.some((e) => enters(e, sku)));

    // Where each is now: the raffle group most of its entries -- anyone's -- are in.
    const homes = new Map<string, number>();
    for (const sku of building) {
      const held = entries.filter((t) => t.groupId !== null && holds(t, sku));
      const count = (id: number) => held.filter((t) => t.groupId === id).length;
      const most = raffleGroups.reduce<number | null>(
        (best, g) => (count(g.id) > (best === null ? 0 : count(best)) ? g.id : best),
        null,
      );
      if (most !== null) homes.set(sku, most);
    }

    const used = new Set<number>();
    const claimed = new Map<number, RaffleGroupReport>();
    const lineOf = new Map<string, RaffleGroupReport>();
    /** Wins' checkouts a group's line has named: not said again among "others' tasks". */
    const wonTasks = new Set<number>();
    /** An entrant as a group's line names it: with the raffles meant, where the group has more. */
    const named = (line: RaffleGroupReport, label: string, skus: string[]) => {
      if (line.raffles.length < 2 || skus.length === 0) return label;
      const what =
        skus.length === 1 ? (raffleName.get(skus[0]) ?? skus[0]) : `${skus.length} raffles`;
      return withNote(label, what);
    };
    const plans = this.nameRaffleGroups(packRaffles(building, raffleGroups, homes), raffleGroups);
    for (const { group, skus } of plans) {
      const line: RaffleGroupReport = {
        name: group.name,
        created: group.created,
        renamedFrom: group.renamedFrom,
        raffles: skus.map((sku) => ({
          sku,
          name: raffleName.get(sku) as string,
          entering: 0,
          checking: 0,
        })),
        added: [],
        removed: [],
        changed: [],
        merged: 0,
        unchanged: 0,
        entering: 0,
        checking: 0,
        switched: 0,
        won: [],
        untouched: [],
      };
      claimed.set(group.id, line);
      for (const sku of skus) lineOf.set(sku, line);
      report.groups.push(line);
      const order: number[] = [];
      this.raffleGroups.push({ id: group.id, order });

      for (const e of entrants) {
        const won = skus.filter((sku) => e.raffles.has(sku) && e.won.has(sku));
        if (won.length > 0) {
          line.won.push(named(line, e.label, won));
          for (const t of e.checkouts) if (won.some((sku) => holds(t, sku))) wonTasks.add(t.id);
        }
        const needed = skus.filter((sku) => enters(e, sku));
        const entered = needed.filter((sku) =>
          e.tasks.some((t) => !neverStarted(t) && holds(t, sku)),
        );
        const toEnter = needed.filter((sku) => !entered.includes(sku));
        for (const [mode, wanted] of [
          [DRAW_STATUS, entered],
          [DRAW_ENTRY, toEnter],
        ] as const) {
          if (wanted.length === 0) continue;
          for (const raffle of line.raffles) {
            if (!wanted.includes(raffle.sku)) continue;
            raffle[mode === DRAW_ENTRY ? "entering" : "checking"] += 1;
          }
          line[mode === DRAW_ENTRY ? "entering" : "checking"] += 1;

          // Of its tasks at that point holding any of them: its own before one it had as a
          // login, one in the group before the rest, and then the oldest.
          const own = (t: STask) => t.accountId === e.who.accountId || e.who.accountId !== null;
          const [task] = e.tasks
            .filter((t) => !used.has(t.id) && drawMode(t) === mode)
            .filter((t) => wanted.some((sku) => holds(t, sku)))
            .sort(
              (a, b) =>
                Number(own(b)) - Number(own(a)) ||
                Number(b.groupId === group.id) - Number(a.groupId === group.id) ||
                a.id - b.id,
            );
          if (!task) {
            // Raffles already entered, whose task is in another group: only ever one made by
            // hand, holding raffles from two (packRaffles keeps an export's together). Its state
            // goes with them, so they're checked here and not entered twice.
            const from = e.tasks.find(
              (t) => drawMode(t) === mode && wanted.some((sku) => holds(t, sku)),
            );
            const id = this.createDrawTask(group.id, e.who, wanted, mode, from?.state ?? "{}");
            order.push(id);
            line.added.push(named(line, e.label, wanted));
            continue;
          }
          used.add(task.id);
          order.push(task.id);
          const what: string[] = [];
          if (!own(task)) {
            // Shikari's CHECK allows a profile or an account, never both, so the one is swapped
            // for the other in one statement.
            this.db.run("UPDATE task SET profile_id = ?, account_id = NULL WHERE id = ?", [
              e.who.profileId,
              task.id,
            ]);
            task.profileId = e.who.profileId;
            task.accountId = null;
            what.push("was its raffle-only login's entry");
          }
          const kept = this.syncDrawTask(task, e.who, wanted, group.id, mode);
          what.push(...kept.what);
          // Raffles it has joined and left. One that only came from another of its tasks, or
          // went to one, isn't news about the profile: it was entered in it before and still is.
          const list = (some: string[]) => some.map((sku) => raffleName.get(sku) ?? sku).join(", ");
          const joined = kept.added.filter((sku) => !e.tasks.some((t) => holds(t, sku)));
          const left = kept.removed.filter((sku) => !building.includes(sku) || !enters(e, sku));
          if (joined.length > 0) what.push(`added ${list(joined)}`);
          if (left.length > 0) what.push(`removed ${list(left)}`);
          const from = this.s.taskGroups.find((g) => g.id === task.groupId);
          if (task.groupId !== group.id && !inRaffleGroup.has(task.groupId ?? -1)) {
            what.push(from ? `moved in from "${from.name}"` : "moved in");
          }
          if (kept.switched) line.switched += 1;
          if (what.length > 0) line.changed.push({ profile: e.label, what });
          else if (!kept.touched) line.unchanged += 1;
        }
      }
    }

    // An entrant's other tasks holding a raffle it's entered in: their raffles are on the ones
    // kept above, so they go. One that brought a raffle those didn't have was folded in; one
    // that brought none was a second copy. Never read as a loss: it is entered as it was.
    const gone = new Set<number>();
    for (const e of entrants) {
      const covered = new Set(e.tasks.filter((t) => used.has(t.id)).flatMap((t) => skusOf(t.id)));
      for (const task of e.tasks) {
        const still = skusOf(task.id).filter((sku) => building.includes(sku) && enters(e, sku));
        if (used.has(task.id) || still.length === 0) continue;
        this.deleteTask(task.id);
        gone.add(task.id);
        const line = lineOf.get(still[0]) as RaffleGroupReport;
        if (still.every((sku) => covered.has(sku))) {
          line.removed.push(withNote(e.label, "a second copy"));
        } else {
          line.merged += 1;
          for (const sku of still) covered.add(sku);
        }
      }
    }

    // What's left of ours enters a raffle nobody here needs: it comes off, under the group it
    // was in. A profile deleted above has already taken its tasks with it, and is listed all
    // the same, since its entry is gone either way. A login's says why it isn't entered here.
    const leftBehind = (task: STask) => {
      if (task.profileId !== null) {
        const label = names.get(task.profileId) ?? `profile ${task.profileId}`;
        return match.duplicates.has(task.profileId) ? `${label} (a second copy)` : label;
      }
      const email = emailOf(task) as string;
      const profile = profilesHere.get(email);
      if (profile) return `${profile.name} (its raffle-only entry, from before it was a profile)`;
      if (loginsHere.has(email)) return loginName(email, "not entered in this raffle");
      const known = knownLogins.get(email);
      if (!known) return `${email} (signs in with a login the site doesn't know)`;
      if (known.instance !== undefined) return loginName(email, `on Shikari ${known.instance}`);
      return loginName(email, known.why === null ? "not entered in this raffle" : AWAY[known.why]);
    };
    const strays = new Map<string, number>();
    for (const task of [...ours, ...loginOurs]) {
      if (used.has(task.id) || gone.has(task.id)) continue;
      this.deleteTask(task.id);
      const line = task.groupId === null ? undefined : claimed.get(task.groupId);
      if (line) {
        line.removed.push(named(line, leftBehind(task), skusOf(task.id)));
      } else if (task.groupId === null || !inRaffleGroup.has(task.groupId)) {
        // An entry in a raffle the site lists, made by hand outside the raffle groups.
        const where = this.s.taskGroups.find((g) => g.id === task.groupId)?.name ?? "no group";
        strays.set(where, (strays.get(where) ?? 0) + 1);
      }
    }
    for (const [where, n] of strays) {
      this.report.warnings.push(
        `Took ${n} raffle entr${n === 1 ? "y" : "ies"} nobody here needs out of "${where}".`,
      );
    }

    // Anyone else's tasks in a raffle group stay as they are, and are said to -- the ones
    // still there: a checkout task in one is the tasks section's, and may have moved out. A
    // win's checkout left in its raffle's group has been named already, under who won.
    const oursIds = new Set([...ours, ...loginOurs].map((t) => t.id));
    for (const task of this.s.tasks) {
      const line = task.groupId === null ? undefined : claimed.get(task.groupId);
      if (!line || oursIds.has(task.id) || wonTasks.has(task.id)) continue;
      if (
        !this.db.get("SELECT 1 FROM task WHERE id = ? AND task_group_id = ?", [
          task.id,
          task.groupId,
        ])
      )
        continue;
      const email = emailOf(task);
      line.untouched.push(
        task.profileId !== null
          ? (names.get(task.profileId) ?? `task ${task.id}`)
          : email !== null
            ? `${email} (a login alone)`
            : `task ${task.id}`,
      );
    }

    // A raffle group that no raffle here needs, or whose raffles now run from another, goes once
    // nothing is left in it -- never one that held no entries to begin with, which somebody made
    // on purpose or keeps for something else, and never one still holding anyone else's tasks.
    for (const group of raffleGroups) {
      if (claimed.has(group.id)) continue;
      const had = entries.filter((t) => t.groupId === group.id);
      if (had.length === 0) continue;
      const skus = [...new Set(had.flatMap((t) => skusOf(t.id)))];
      const now = [...new Set(skus.flatMap((sku) => lineOf.get(sku)?.name ?? []))];
      const one = skus.length === 1;
      const why =
        skus.length === 0
          ? "no raffle on the site"
          : now.length > 0
            ? `its ${one ? "raffle's" : "raffles'"} entries are in ${now.map((n) => `"${n}"`).join(" and ")}`
            : !skus.some(listed)
              ? `its ${one ? "raffle isn't" : "raffles aren't"} on the site`
              : "nobody on this instance is entered";
      const left = Number(
        this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM task WHERE task_group_id = ?", [
          group.id,
        ])?.n,
      );
      if (left > 0) {
        this.report.warnings.push(
          `"${group.name}" holds ${left} task${left === 1 ? "" : "s"} the export leaves alone, so it was kept, though ${why}.`,
        );
        continue;
      }
      this.db.run("DELETE FROM task_group WHERE id = ?", [group.id]);
      report.removed.push({ name: group.name, why, tasks: had.length });
    }
  }

  /**
   * The task group each of packRaffles's lots goes in, by name: the one it's in already, kept
   * under its number -- "Target Raffles 2" stays 2 after 1 has gone -- or given the lowest one
   * free if it's from before the groups held several raffles; and a new one for the rest.
   */
  private nameRaffleGroups(
    lots: RaffleLot[],
    raffleGroups: { id: number; name: string }[],
  ): { skus: string[]; group: ClaimedGroup }[] {
    const claimed = new Set(lots.flatMap((lot) => (lot.group ? [lot.group.id] : [])));
    // Numbers in use: by a group staying. One of ours that isn't -- its raffles gone to another,
    // or empty -- is what a new lot takes over, under the name it has.
    const taken = new Set<number | null>(
      raffleGroups.filter((g) => claimed.has(g.id)).map((g) => raffleGroupNumber(g.name)),
    );
    const next = (free: (n: number) => boolean) => {
      let n = 1;
      while (!free(n)) n += 1;
      taken.add(n);
      return n;
    };
    const existing = (n: number) => findGroup(raffleGroups, raffleGroupName(n));
    return lots.map(({ skus, group }) => {
      if (!group) {
        const n = next((i) => !taken.has(i));
        const created = !existing(n);
        const id = this.ensureGroup("task_group", raffleGroupName(n), RAFFLE_COLOR);
        return { skus, group: { id, name: raffleGroupName(n), created, renamedFrom: null } };
      }
      const n =
        raffleGroupNumber(group.name) ?? next((i) => !taken.has(i) && existing(i) === undefined);
      const name = raffleGroupName(n);
      if (group.name === name) {
        return { skus, group: { id: group.id, name, created: false, renamedFrom: null } };
      }
      this.db.run("UPDATE task_group SET name = ?, updated_at = ? WHERE id = ?", [
        name,
        this.now,
        group.id,
      ]);
      return { skus, group: { id: group.id, name, created: false, renamedFrom: group.name } };
    });
  }

  /**
   * The shape a new entry copies: the backup's own entries -- their type, flow, generic data
   * and most common options -- or, with none to copy, Shikari's (DEFAULT_DRAW). Never their
   * MODE: the first Draw task in a backup is checking its status from the day after it was
   * made, and until 2026-12-12 every entry added from then on took that for its task type --
   * "Check drawing status", over a product row still saying "enter" (25 of them in that day's
   * backup). Its browser goes in the checkout proxy group, as the entries made in Shikari do,
   * or the one the backup's own entries use.
   */
  private drawTemplate(): DrawShape {
    const draws = this.drawEntries;
    const first = draws[0];
    this.report.raffles.template = first ? "copied" : "built-in";
    const options = mostCommon(
      draws.map((t) => t.options).filter((o): o is string => Boolean(o?.trim().startsWith("{"))),
    );
    return {
      type: first?.type ?? DEFAULT_DRAW.type,
      flowKey: first?.flowKey ?? DEFAULT_DRAW.flowKey,
      genericData: first?.genericData ?? DEFAULT_DRAW.genericData,
      options: options ?? DEFAULT_DRAW.options,
      proxyGroupId:
        this.liveGroup(this.options.tasks.checkoutProxyGroupId) ??
        mostCommon(
          draws
            .map((t) => this.liveGroup(this.s.browsers.get(t.browserId)?.proxyGroupId ?? null))
            .filter((id) => id !== null),
        ) ??
        this.checkoutTemplate().proxyGroupId,
    };
  }

  /** drawTemplate's answer, worked out once, on the first new entry. */
  private drawShape: DrawShape | null = null;

  /** The backup's Target raffle entries, as syncRaffles found them: what a new one copies. */
  private drawEntries: STask[] = [];

  /**
   * The shape a new ACCOUNT-ONLY entry copies: the backup's own account-only entries -- their
   * type, flow, generic data and most common options; the 2026-12-20 backup's three say
   * `"send_entry_webhook": false` where a profile's entry says nothing -- or, with none to copy,
   * a profile's entry (drawTemplate). Its browser goes where a profile's entry's does.
   */
  private loginDrawTemplate(): DrawShape {
    const own = this.loginDrawEntries;
    const profile = (this.drawShape ??= this.drawTemplate());
    const first = own[0];
    this.report.raffles.loginTemplate = first ? "copied" : "profile";
    if (!first) return profile;
    const options = mostCommon(
      own.map((t) => t.options).filter((o): o is string => Boolean(o?.trim().startsWith("{"))),
    );
    return {
      type: first.type ?? profile.type,
      flowKey: first.flowKey ?? profile.flowKey,
      genericData: first.genericData ?? profile.genericData,
      options: options ?? profile.options,
      proxyGroupId: profile.proxyGroupId,
    };
  }

  /** loginDrawTemplate's answer, worked out once, on the first new account-only entry. */
  private loginDrawShape: DrawShape | null = null;

  /** The backup's account-only raffle entries, as syncRaffles found them. */
  private loginDrawEntries: STask[] = [];

  /**
   * A new entry for a profile or a raffle-only login: its own browser, its mailbox, a product
   * row per raffle -- as Shikari lays out its own, no qty and no limits on any -- and set to
   * enter the drawings, whatever the entries around it are doing. A login's signs in with its
   * account row and has no profile. (`mode` and `state` are only ever anything else for raffles
   * already entered from a task that can't hold them all: see syncRaffles.)
   */
  private createDrawTask(
    groupId: number,
    who: Entrant,
    skus: string[],
    mode: DrawMode,
    state: string,
  ) {
    const shape =
      who.accountId === null
        ? (this.drawShape ??= this.drawTemplate())
        : (this.loginDrawShape ??= this.loginDrawTemplate());
    const generic = jsonObject(shape.genericData);
    if ("ios_device_data" in generic) {
      generic.ios_device_data = freshDeviceData(
        generic.ios_device_data,
        this.options.random,
        this.options.now,
      );
    }
    const id = this.insertTask({
      groupId,
      type: shape.type,
      flowKey: shape.flowKey,
      targetKind: mode,
      profileId: who.profileId,
      accountId: who.accountId,
      browserId: this.createBrowser(shape.proxyGroupId, this.fingerprintFor("draw")),
      // Its own mailbox, as a checkout task has: a Draw task signs in with the password too,
      // and Target can ask for a code on the way in.
      imapId: who.mailbox ? (this.imapIdByMailbox.get(lower(who.mailbox.username)) ?? null) : null,
      genericData: "ios_device_data" in generic ? pyJson(generic) : shape.genericData,
      options: shape.options,
      state,
    });
    this.syncProducts(id, skus, () => null, mode);
    return id;
  }

  /**
   * Brings a kept entry in line, where it stands: the raffles in `skus` as its products and no
   * others, in their group, reading its entrant's mailbox -- and a login's signing in with its
   * account row -- its browser in the checkout proxy group, and in `mode`, the one it has got to
   * (drawMode), on the task and on every product row alike.
   *
   * Answers what else changed about it, in words; the products it gained and lost; whether this
   * export SWITCHED it to checking its status; and whether it was touched at all. The switch is
   * kept apart from the words because it isn't news about any one entry: the day after a raffle
   * is new it is every entry in the group. So are the products and the group, which move
   * whenever raffles are brought together.
   */
  private syncDrawTask(
    task: STask,
    who: Entrant,
    skus: string[],
    groupId: number,
    mode: DrawMode,
  ): { what: string[]; added: string[]; removed: string[]; switched: boolean; touched: boolean } {
    const what: string[] = [];
    // Its mode first, on the rows it has, so they are kept rather than swapped for new ones.
    const rows = this.db.run(
      "UPDATE target_product SET target_method = ?, updated_at = ? WHERE task_id = ? AND target_method IS NOT ?",
      [mode, this.now, task.id, mode],
    );
    const kind = lower(task.targetKind) !== mode;
    if (kind) this.db.run("UPDATE task SET target_kind = ? WHERE id = ?", [mode, task.id]);
    const moved = kind || rows > 0;
    const switched = moved && mode === DRAW_STATUS;
    if (moved && mode === DRAW_ENTRY) what.push("set to enter: not run yet");
    const { added, removed } = this.syncProducts(task.id, skus, () => null, mode);
    const regrouped = task.groupId !== groupId;
    if (regrouped) {
      // In at the bottom, as a new task would be; orderGroupTasks finds it its place.
      if (this.s.taskOrder) {
        this.db.run("UPDATE task SET task_group_id = ?, order_index = ? WHERE id = ?", [
          groupId,
          this.endOfGroup(groupId),
          task.id,
        ]);
      } else {
        this.db.run("UPDATE task SET task_group_id = ? WHERE id = ?", [groupId, task.id]);
      }
    }
    const imapId = who.mailbox ? this.imapIdByMailbox.get(lower(who.mailbox.username)) : undefined;
    if (imapId !== undefined && imapId !== task.imapId) {
      this.db.run("UPDATE task SET imap_account_id = ? WHERE id = ?", [imapId, task.id]);
      what.push("app password");
    }
    // A login's own row, where it signs in with another of the same address.
    if (who.accountId !== null && task.accountId !== who.accountId) {
      this.db.run("UPDATE task SET account_id = ? WHERE id = ?", [who.accountId, task.id]);
      what.push("login");
    }
    if (this.moveBrowser(task.browserId, this.options.tasks.checkoutProxyGroupId))
      what.push("proxy group");
    const touched = moved || regrouped || added.length > 0 || removed.length > 0 || what.length > 0;
    if (touched) this.db.run("UPDATE task SET updated_at = ? WHERE id = ?", [this.now, task.id]);
    return { what, added, removed, switched, touched };
  }

  // -------------------------------------------------------------------------
  // Tasks, browsers, products
  // -------------------------------------------------------------------------

  private insertTask(t: {
    groupId: number;
    type: string | null;
    flowKey: string | null;
    targetKind: string | null;
    profileId: number | null;
    /** The account an account-only entry signs in with (see hasTaskAccounts); else none. */
    accountId?: number | null;
    browserId: number;
    imapId: number | null;
    genericData: string | null;
    options: string | null;
    state: string;
  }): number {
    if (t.accountId != null && !this.s.taskAccounts) {
      throw new BuildError("This Shikari can't enter a raffle with a login alone.");
    }
    // At the bottom of its group. Before tasks had a place, a new one's id put it there.
    const place = this.s.taskOrder ? [this.endOfGroup(t.groupId)] : [];
    const account = this.s.taskAccounts ? [t.accountId ?? null] : [];
    return this.db.insert(
      `INSERT INTO task (created_at, updated_at, task_group_id, running, preloaded, start_time, type,
                         website_id, profile_id, generic_data, captcha_service_id, browser_id,
                         sms_service_id, imap_account_id, flow_key, options, state, target_kind
                         ${place.length > 0 ? ", order_index" : ""}
                         ${account.length > 0 ? ", account_id" : ""})
       VALUES (?, NULL, ?, 0, 0, NULL, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?
               ${place.length > 0 ? ", ?" : ""}
               ${account.length > 0 ? ", ?" : ""})`,
      [
        this.now,
        t.groupId,
        t.type,
        this.s.targetWebsiteId,
        t.profileId,
        t.genericData,
        t.browserId,
        t.imapId,
        t.flowKey,
        t.options,
        t.state,
        t.targetKind,
        ...place,
        ...account,
      ],
    );
  }

  /** The place after a task group's last task: where one added to it goes. */
  private endOfGroup(groupId: number): number {
    return Number(
      this.db.get<{ place: number }>(
        "SELECT COALESCE(MAX(order_index), -1) + 1 AS place FROM task WHERE task_group_id = ?",
        [groupId],
      )?.place,
    );
  }

  /**
   * Makes a task's product rows exactly `skus`, each at `qtyOf(sku)` and at Shikari's default
   * price limits, keeping rows that already match. Answers what changed: the products added
   * and removed, the kept ones whose qty moved, and how many kept ones had price limits taken
   * off.
   *
   * Rows are watched by TCIN (TARGET_METHOD) unless `method` says otherwise -- a Draw task's
   * say what it does, its mode (DRAW_ENTRY). Given one, a row by any other method doesn't
   * match, and is swapped for one that does.
   */
  private syncProducts(
    taskId: number,
    skus: string[],
    qtyOf: (sku: string) => number | null,
    method?: string,
  ) {
    const rows = this.db.all<{
      id: number;
      target_method: string | null;
      target_data: string;
      qty: number | null;
      min_price: number | null;
      max_price: number | null;
    }>(
      "SELECT id, target_method, target_data, qty, min_price, max_price FROM target_product WHERE task_id = ? ORDER BY id",
      [taskId],
    );
    const want = new Set(skus);
    const have = new Set<string>();
    const removed: string[] = [];
    const qty: QtyChange[] = [];
    let prices = 0;
    for (const row of rows) {
      const sku = String(row.target_data);
      const wrongMethod = method !== undefined && row.target_method !== method;
      if (!want.has(sku) || have.has(sku) || wrongMethod) {
        this.db.run("DELETE FROM target_product WHERE id = ?", [row.id]);
        if (!want.has(sku) || wrongMethod) removed.push(sku);
        continue;
      }
      have.add(sku);
      const from = row.qty ?? null;
      const to = qtyOf(sku);
      const priced = (row.min_price ?? null) !== MIN_PRICE || (row.max_price ?? null) !== MAX_PRICE;
      if (from === to && !priced) continue;
      this.db.run(
        "UPDATE target_product SET qty = ?, min_price = ?, max_price = ?, updated_at = ? WHERE id = ?",
        [to, MIN_PRICE, MAX_PRICE, this.now, row.id],
      );
      if (from !== to) qty.push({ sku, from, to });
      if (priced) prices += 1;
    }
    const added = skus.filter((sku) => !have.has(sku));
    for (const sku of added) {
      this.db.run(
        `INSERT INTO target_product (created_at, updated_at, task_id, target_method, target_data,
                                     min_price, max_price, qty, miscellaneous_data)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, '{}')`,
        [this.now, taskId, method ?? TARGET_METHOD, sku, MIN_PRICE, MAX_PRICE, qtyOf(sku)],
      );
      have.add(sku);
    }
    return { added, removed, qty, prices };
  }

  /**
   * Deletes a task, its products, and its browser and cookie jar once nothing else uses
   * them. Answers whether there was a task to delete -- one may already have gone with its
   * profile.
   */
  private deleteTask(taskId: number): boolean {
    const task = this.db.get<{ browser_id: number }>("SELECT browser_id FROM task WHERE id = ?", [
      taskId,
    ]);
    if (!task) return false;
    this.db.run("DELETE FROM target_product WHERE task_id = ?", [taskId]);
    this.db.run("DELETE FROM task WHERE id = ?", [taskId]);

    const browserId = task.browser_id;
    const inUse = this.db.get(
      "SELECT 1 FROM task WHERE browser_id = ? UNION ALL SELECT 1 FROM harvester WHERE browser_id = ? LIMIT 1",
      [browserId, browserId],
    );
    if (inUse) return true;
    const browser = this.db.get<{
      proxy_group_id: number | null;
      proxy_id: number | null;
      cookie_jar_id: number | null;
    }>("SELECT proxy_group_id, proxy_id, cookie_jar_id FROM browser WHERE id = ?", [browserId]);
    if (!browser) return true;
    this.db.run("DELETE FROM browser WHERE id = ?", [browserId]);
    this.sticky.release(browser.proxy_id);
    if (browser.cookie_jar_id !== null) this.dropJarIfUnused(Number(browser.cookie_jar_id));
    return true;
  }

  /**
   * Deletes a cookie jar once no browser or login holds it. Only ever called on the jar of
   * something the export just deleted: a jar nothing holds that the export didn't free is
   * left alone, in case it is a cookie Shikari banked for later.
   */
  private dropJarIfUnused(jar: number) {
    const inUse = this.db.get(
      `SELECT 1 FROM browser WHERE cookie_jar_id = ?
       UNION ALL SELECT 1 FROM account WHERE cookie_jar_id = ? OR mobile_cookie_jar_id = ? LIMIT 1`,
      [jar, jar, jar],
    );
    if (!inUse) this.db.run("DELETE FROM cookie_jar WHERE id = ?", [jar]);
  }

  /** A proxy group id if that group exists, otherwise null -- never a dangling reference. */
  private liveGroup(id: number | null | undefined): number | null {
    return id !== null && id !== undefined && this.liveProxyGroups.has(id) ? id : null;
  }

  /**
   * A fresh browser: its own empty cookie jar and, unless told otherwise, the least-used
   * proxy in its group. A group that no longer exists becomes no group at all.
   */
  private createBrowser(
    proxyGroupId: number | null,
    fingerprint: string,
    { pin = true }: { pin?: boolean } = {},
  ): number {
    const group = this.liveGroup(proxyGroupId);
    const jar = this.db.insert(
      "INSERT INTO cookie_jar (created_at, updated_at, cookies) VALUES (?, NULL, '[]')",
      [this.now],
    );
    const proxyId = group !== null && pin ? this.sticky.take(group) : null;
    return this.db.insert(
      `INSERT INTO browser (created_at, updated_at, proxy_group_id, proxy_id, fingerprint_name, cookie_jar_id)
       VALUES (?, NULL, ?, ?, ?, ?)`,
      [this.now, group, proxyId, fingerprint, jar],
    );
  }

  /**
   * Points a browser at another proxy group. Null, or a group that doesn't exist, means
   * leave it. A browser pinned to a proxy is re-pinned in the new group; one that wasn't
   * stays unpinned, and Shikari keeps picking for it from the group as before.
   */
  private moveBrowser(browserId: number, proxyGroupId: number | null): boolean {
    const group = this.liveGroup(proxyGroupId);
    if (group === null) return false;
    const browser = this.db.get<{ proxy_group_id: number | null; proxy_id: number | null }>(
      "SELECT proxy_group_id, proxy_id FROM browser WHERE id = ?",
      [browserId],
    );
    if (!browser || browser.proxy_group_id === group) return false;
    this.sticky.release(browser.proxy_id);
    this.db.run(
      "UPDATE browser SET proxy_group_id = ?, proxy_id = ?, updated_at = ? WHERE id = ?",
      [group, browser.proxy_id === null ? null : this.sticky.take(group), this.now, browserId],
    );
    return true;
  }

  private fingerprints = new Map<string, Map<string, number>>();

  /**
   * A fingerprint for a new browser: the least-used one among browsers doing the same job.
   * Shikari ships these as files on the operator's machine, so only names a backup already
   * uses can be trusted to exist -- an invented one would point at nothing.
   *
   * A raffle entry with no other entries to go by takes a checkout task's: it signs in and
   * runs as one.
   */
  private fingerprintFor(kind: "checkout" | "watchdog" | "wipe" | "draw"): string {
    let counts = this.fingerprints.get(kind);
    if (!counts) {
      const checkout = (t: STask) => this.isTargetCheckout(t);
      const draw = (t: STask) => isDraw(t) && t.websiteId === this.s.targetWebsiteId;
      const used = (doing: (t: STask) => boolean) =>
        this.s.tasks
          .filter(doing)
          .map((t) => this.s.browsers.get(t.browserId)?.fingerprint)
          .filter(Boolean) as string[];
      let names = used(
        kind === "checkout"
          ? checkout
          : kind === "watchdog"
            ? isWatchdog
            : kind === "draw"
              ? draw
              : isWipe,
      );
      if (names.length === 0 && kind === "draw") names = used(checkout);
      if (names.length === 0)
        names = [...this.s.browsers.values()].map((b) => b.fingerprint).filter(Boolean);
      if (names.length === 0) {
        throw new BuildError(
          "This backup has no browsers to copy a fingerprint from, so no task can be added to it.",
        );
      }
      counts = new Map();
      for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
      this.fingerprints.set(kind, counts);
    }
    const [name] = [...counts.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))[0];
    counts.set(name, (counts.get(name) ?? 0) + 1);
    return name;
  }

  /**
   * A profile or task group by name, matched the way targetGroups matches ("Target -
   * Paused" is "Target Paused"), or a new one at the end of the list.
   */
  private ensureGroup(table: "profile_group" | "task_group", name: string, color?: string): number {
    const existing = this.db
      .all<{ id: number; name: string }>(`SELECT id, name FROM ${table} ORDER BY id`)
      .find((g) => groupKey(g.name) === groupKey(name));
    if (existing) return Number(existing.id);
    return table === "task_group"
      ? this.db.insert(
          `INSERT INTO task_group (created_at, updated_at, name, color, avatar, order_index)
           VALUES (?, NULL, ?, ?, NULL, (SELECT COALESCE(MAX(order_index), -1) + 1 FROM task_group))`,
          [this.now, name, color ?? TARGET_COLOR],
        )
      : this.db.insert(
          `INSERT INTO profile_group (created_at, updated_at, name, order_index)
           VALUES (?, NULL, ?, (SELECT COALESCE(MAX(order_index), -1) + 1 FROM profile_group))`,
          [this.now, name],
        );
  }

  /**
   * Addresses and cards no profile points at, left behind by profiles deleted long ago (7
   * addresses on the main instance). Only a profile can use either, so nothing can miss them.
   */
  private pruneStrays() {
    this.report.strays += this.db.run(
      `DELETE FROM address WHERE NOT EXISTS (
         SELECT 1 FROM profile p WHERE p.shipping_address_id = address.id OR p.billing_address_id = address.id)`,
    );
    this.report.strays += this.db.run(
      `DELETE FROM credit_card WHERE NOT EXISTS (
         SELECT 1 FROM profile p WHERE p.credit_card_id = credit_card.id)`,
    );
  }

  /**
   * Takes out the groups the export emptied -- "NO IMAP" once its tasks are moved into
   * "Target", "Target Wipe Account" once its old wipes are gone, the paused group once what
   * was parked there is -- and the groups the operator chose to clear, once they are empty.
   * Never the export's own -- "Target", MISC_GROUP and "Target - Profile Updates" -- which
   * stay for the next drop however empty, and never a group that was already empty before
   * it: that one somebody made on purpose.
   */
  private dropEmptiedGroups() {
    const report = this.report.groupsRemoved;
    const ownTasks = new Set([
      this.targetTaskGroupId ?? this.groups.tasks?.id,
      this.miscTaskGroupId ?? findGroup(this.s.taskGroups, MISC_GROUP)?.id,
      findGroup(this.s.taskGroups, UPDATES_GROUP)?.id,
    ]);
    const hadTasks = new Set(this.s.tasks.map((t) => t.groupId));
    for (const group of this.s.taskGroups) {
      if (!hadTasks.has(group.id) || ownTasks.has(group.id)) continue;
      // A raffle group the raffle section took out already, and said so (syncRaffles).
      if (!this.db.get("SELECT 1 FROM task_group WHERE id = ?", [group.id])) continue;
      if (this.db.get("SELECT 1 FROM task WHERE task_group_id = ? LIMIT 1", [group.id])) continue;
      this.db.run("DELETE FROM task_group WHERE id = ?", [group.id]);
      report.task.push(group.name);
    }

    if (!this.options.sections.profiles) return;
    const hadProfiles = new Set(this.s.profiles.map((p) => p.groupId));
    for (const group of this.s.profileGroups) {
      const clearing =
        this.removing.has(group.id) ||
        (group.id === this.groups.paused?.id && hadProfiles.has(group.id));
      if (!clearing || group.id === this.targetProfileGroupId) continue;
      if (this.db.get("SELECT 1 FROM profile WHERE profile_group_id = ? LIMIT 1", [group.id]))
        continue;
      this.db.run("DELETE FROM profile_group WHERE id = ?", [group.id]);
      report.profile.push(group.name);
    }
  }

  /**
   * The last line of defence: no reference the export left may point at nothing. Compared
   * against what the backup already had, so a dangling row Shikari itself left behind is
   * not blamed on -- or allowed to block -- the export.
   */
  private checkIntegrity() {
    const after = foreignKeyProblems(this.db, this.renumbered);
    const introduced = [...after].filter((problem) => !this.fkBefore.has(problem));
    if (introduced.length > 0) {
      throw new BuildError(
        `The rebuilt backup would have broken references (${introduced.slice(0, 3).join(", ")}). Nothing was exported.`,
      );
    }
    const check = this.db.get<{ quick_check: string }>("PRAGMA quick_check");
    if (check?.quick_check !== "ok") {
      throw new BuildError(
        "SQLite's own check failed on the rebuilt backup. Nothing was exported.",
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function ref(refs: Map<number, Set<number>>, id: number, profileId: number) {
  const set = refs.get(id) ?? new Set<number>();
  set.add(profileId);
  refs.set(id, set);
}

function* batches<T>(list: T[]): Generator<T[]> {
  for (let i = 0; i < list.length; i += BATCH) yield list.slice(i, i + BATCH);
}

function addressValues(a: ShikariAddress): SqlParam[] {
  return [a.firstName, a.lastName, a.street, a.street2, a.city, a.state, a.zip, a.country, a.phone];
}

/** Which parts of an address differ, named for the review. Case and spacing don't count. */
export function addressChanges(current: SAddress, next: ShikariAddress): string[] {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const changes: string[] = [];
  if (!same(current.firstName, next.firstName) || !same(current.lastName, next.lastName))
    changes.push("name");
  if (!same(current.street, next.street)) changes.push("street");
  if (!same(current.street2, next.street2)) changes.push("apt/unit");
  if (!same(current.city, next.city)) changes.push("city");
  if (!same(current.state, next.state)) changes.push("state");
  if (!same(current.zip, next.zip)) changes.push("ZIP");
  if (!same(current.country, next.country)) changes.push("country");
  if (current.phone.replace(/\D/g, "") !== next.phone) changes.push("phone");
  return changes;
}

/**
 * Every broken reference in the file, as comparable strings. A task orderGroupTasks moved is
 * named by the id the backup gave it, so one that came in broken still reads the same.
 */
function foreignKeyProblems(db: ShikariDb, renumbered = new Map<number, number>()): Set<string> {
  return new Set(
    db
      .all<{ table: string; rowid: number; parent: string; fkid: number }>(
        "PRAGMA foreign_key_check",
      )
      .map((row) => {
        const rowid = Number(row.rowid);
        const id = row.table === "task" ? (renumbered.get(rowid) ?? rowid) : rowid;
        return `${row.table}#${id}->${row.parent}`;
      }),
  );
}

/**
 * Which proxy a new browser is pinned to: the least-used one in its group, so a list is
 * spread across browsers rather than piled onto its first entry. Counts are kept as
 * browsers come and go during the build, and dropped when a group's list is swapped.
 */
class StickyProxies {
  private groups = new Map<number, { ids: number[]; uses: Map<number, number> }>();

  constructor(private readonly db: ShikariDb) {}

  private load(groupId: number) {
    let group = this.groups.get(groupId);
    if (group) return group;
    const ids = this.db
      .all<{ id: number }>("SELECT id FROM proxy WHERE proxy_group_id = ? ORDER BY id", [groupId])
      .map((r) => Number(r.id));
    const uses = new Map(ids.map((id) => [id, 0]));
    for (const row of this.db.all<{ proxy_id: number; n: number }>(
      "SELECT proxy_id, COUNT(*) AS n FROM browser WHERE proxy_group_id = ? AND proxy_id IS NOT NULL GROUP BY proxy_id",
      [groupId],
    )) {
      if (uses.has(Number(row.proxy_id))) uses.set(Number(row.proxy_id), Number(row.n));
    }
    group = { ids, uses };
    this.groups.set(groupId, group);
    return group;
  }

  take(groupId: number): number | null {
    const group = this.load(groupId);
    let best: number | null = null;
    let fewest = Infinity;
    for (const id of group.ids) {
      const n = group.uses.get(id) ?? 0;
      if (n < fewest) {
        fewest = n;
        best = id;
        if (n === 0) break;
      }
    }
    if (best !== null) group.uses.set(best, fewest + 1);
    return best;
  }

  release(proxyId: number | null) {
    if (proxyId === null) return;
    for (const group of this.groups.values()) {
      const n = group.uses.get(proxyId);
      if (n !== undefined) group.uses.set(proxyId, Math.max(0, n - 1));
    }
  }

  reset(groupId: number) {
    this.groups.delete(groupId);
  }
}
