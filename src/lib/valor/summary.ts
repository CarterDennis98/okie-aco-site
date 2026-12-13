import {
  ACO_BACKUP,
  ACO_MAIN,
  PKC_TASK_GROUPS,
  TARGET_ACCOUNT_GROUP,
  TARGET_PROFILE_GROUP,
  TARGET_PROXY_GROUP,
  TARGET_TASK_GROUP,
  groupKey,
  groupsNamed,
  isKnownValorVersion,
  type ValorBackup,
} from "@/lib/valor/format";
import { skuGroupKey, skuGroupName } from "@/lib/valor/sku-groups";

/**
 * What the operator sees on adding a Valor backup, before anything is built: every group in
 * it and what the export does to it, the groups it would make, and anything that would make
 * the build refuse it. No secret in it -- names and counts only.
 */

/**
 * Whether the backup has a Target side for the Miscellaneous line at all -- a profile, task
 * or login group by that name. The second instance's "Target tasks" box starts from this, so
 * an instance with no Target in Valor isn't refused for it.
 */
export function hasTargetSide(backup: ValorBackup): boolean {
  return (
    groupsNamed(backup.profiles.groups, TARGET_PROFILE_GROUP).length > 0 ||
    groupsNamed(backup.tasks.groups, TARGET_TASK_GROUP).length > 0 ||
    groupsNamed(backup.accounts.groups, TARGET_ACCOUNT_GROUP).length > 0
  );
}

export type ValorGroupLine = {
  name: string;
  /** What it holds now -- or, for a group the export would make, the profiles it would. */
  count: number;
  /**
   * What the export does to it: rebuilt; emptied of ACO tasks (the three fixed groups, built
   * from SKU sign-ups); taken out (an "ACO - <SKUs>" group nobody here is signed up for);
   * made; or never touched.
   */
  role: "rebuilt" | "emptied" | "removed" | "new" | "untouched";
};

/** The Pokémon Center side of a build, as the page plans it before the vault is read. */
export type SummaryPkcPlan =
  | { mode: "default" }
  | {
      mode: "skus";
      /** The "ACO - <SKUs>" groups this instance would run, and the proxy list picked for each. */
      groups: { skus: string[]; profiles: number; proxy: string | null }[];
    };

export type ValorSummary = {
  /** Valor's version: "3.0" from a one-file backup, "3.0.241" from a zip's manifest. */
  version: string;
  /** Another version than the export was built against: it still builds, with a warning. */
  otherVersion: boolean;
  profileGroups: ValorGroupLine[];
  taskGroups: ValorGroupLine[];
  loginGroups: ValorGroupLine[];
  mailboxes: number;
  /** What would make the build refuse this backup for this instance. */
  problems: string[];
};

/**
 * `misc`: this build runs the Miscellaneous line's Target side -- the second instance, ticked.
 * `pkc`: how its Pokémon Center tasks are built.
 */
export function summarizeValorBackup(
  backup: ValorBackup,
  misc: boolean,
  pkc: SummaryPkcPlan = { mode: "default" },
): ValorSummary {
  const problems: string[] = [];
  const need = <T extends { name: string }>(
    groups: Record<string, T>,
    name: string,
    what: string,
  ) => {
    const found = groupsNamed(groups, name);
    if (found.length === 0) problems.push(`no ${what} named "${name}"`);
    if (found.length > 1) problems.push(`${found.length} ${what}s named "${name}"`);
    return found[0];
  };

  const profileNames = [ACO_MAIN, ACO_BACKUP, ...(misc ? [TARGET_PROFILE_GROUP] : [])];
  const taskNames: string[] = [
    ...PKC_TASK_GROUPS.map((g) => g.name),
    ...(misc ? [TARGET_TASK_GROUP] : []),
  ];
  for (const name of profileNames) need(backup.profiles.groups, name, "profile group");
  for (const { name } of PKC_TASK_GROUPS) {
    const group = need(backup.tasks.groups, name, "task group");
    if (group && group.siteModule !== "PokemonCenter")
      problems.push(`"${group.name}" isn't a Pokémon Center task group`);
  }
  if (misc) {
    const tasks = need(backup.tasks.groups, TARGET_TASK_GROUP, "task group");
    if (tasks && tasks.siteModule !== "Target")
      problems.push(`"${tasks.name}" isn't a Target task group`);
    need(backup.accounts.groups, TARGET_ACCOUNT_GROUP, "login group");
    need(backup.proxies.groups, TARGET_PROXY_GROUP, "proxy group");
  }
  if (pkc.mode === "skus") {
    for (const { skus, proxy } of pkc.groups) {
      if (proxy === null) continue;
      const found = groupsNamed(backup.proxies.groups, proxy);
      if (found.length !== 1)
        problems.push(
          `${found.length === 0 ? "no" : found.length} proxy group${found.length > 1 ? "s" : ""} named "${proxy}", picked for "${skuGroupName(skus)}"`,
        );
    }
  }

  const ours = (names: string[]) => new Set(names.map(groupKey));
  const lines = <T extends { id: string; name: string }>(
    groups: Record<string, T>,
    count: (id: string) => number,
    managed: Set<string>,
  ): ValorGroupLine[] =>
    Object.values(groups).map((g) => ({
      name: g.name,
      count: count(g.id),
      role: managed.has(groupKey(g.name)) ? "rebuilt" : "untouched",
    }));

  // The Pokémon Center task groups, as the build will find them: the three fixed ones by name,
  // and every "ACO - <SKUs>" one by the SKUs it lists -- rebuilt where they're still signed up
  // for, the first listing them only; taken out otherwise.
  const fixed = new Set(PKC_TASK_GROUPS.map((g) => groupKey(g.name)));
  const planned = new Set(
    pkc.mode === "skus" ? pkc.groups.map((g) => skuGroupKey(skuGroupName(g.skus))) : [],
  );
  const kept = new Set<string>();
  const rebuilt = ours(taskNames);
  const taskGroups = Object.values(backup.tasks.groups).map((group): ValorGroupLine => {
    const line: ValorGroupLine = {
      name: group.name,
      count: Object.values(backup.tasks.lists[group.id] ?? {}).reduce(
        (n, list) => n + Object.keys(list).length,
        0,
      ),
      role: rebuilt.has(groupKey(group.name)) ? "rebuilt" : "untouched",
    };
    if (group.siteModule !== "PokemonCenter") return line;
    if (fixed.has(groupKey(group.name)))
      return { ...line, role: pkc.mode === "skus" ? "emptied" : "rebuilt" };
    const key = skuGroupKey(group.name);
    if (key === null) return line;
    if (planned.has(key) && !kept.has(key)) {
      kept.add(key);
      return { ...line, role: "rebuilt" };
    }
    return { ...line, role: "removed" };
  });
  if (pkc.mode === "skus") {
    for (const { skus, profiles } of pkc.groups) {
      const name = skuGroupName(skus);
      if (!kept.has(skuGroupKey(name) ?? name))
        taskGroups.push({ name, count: profiles, role: "new" });
    }
  }

  return {
    version: String(backup.version),
    otherVersion: !isKnownValorVersion(backup.version),
    profileGroups: lines(
      backup.profiles.groups,
      (id) => Object.keys(backup.profiles.lists[id] ?? {}).length,
      ours(profileNames),
    ),
    taskGroups,
    loginGroups: lines(
      backup.accounts.groups,
      (id) => Object.keys(backup.accounts.lists[id] ?? {}).length,
      ours(misc ? [TARGET_ACCOUNT_GROUP] : []),
    ),
    mailboxes: Object.keys(backup.imap).length,
    problems,
  };
}
