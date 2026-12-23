import {
  ACO_BACKUP,
  ACO_MAIN,
  PKC_TASK_GROUPS,
  TARGET_ACCOUNT_GROUP,
  TARGET_PROFILE_GROUP,
  TARGET_PROXY_GROUP,
  TARGET_TASK_GROUP,
  groupsNamed,
  type ValorBackup,
} from "@/lib/valor/format";

/** What the Export page asks of a Valor backup before the vault is read for it. */

/**
 * Whether the backup has a Target side for the Miscellaneous line at all -- a profile, task
 * or login group by that name. The second instance's "Miscellaneous tasks" box starts from
 * this, so an instance with no Target in Valor isn't refused for it.
 */
export function hasTargetSide(backup: ValorBackup): boolean {
  return (
    groupsNamed(backup.profiles.groups, TARGET_PROFILE_GROUP).length > 0 ||
    groupsNamed(backup.tasks.groups, TARGET_TASK_GROUP).length > 0 ||
    groupsNamed(backup.accounts.groups, TARGET_ACCOUNT_GROUP).length > 0
  );
}

/** Tasks its Target group holds, from an earlier export or set up by hand. */
export function targetTasks(backup: ValorBackup): number {
  return groupsNamed(backup.tasks.groups, TARGET_TASK_GROUP)
    .flatMap((group) => Object.values(backup.tasks.lists[group.id] ?? {}))
    .reduce((sum, list) => sum + Object.keys(list).length, 0);
}

/**
 * Everything that would make the build refuse this backup, said together rather than one
 * refusal at a time. `misc`: this build runs the Miscellaneous line's Target side -- the
 * second instance, ticked.
 */
export function backupProblems(backup: ValorBackup, misc: boolean): string[] {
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

  need(backup.profiles.groups, ACO_MAIN, "profile group");
  need(backup.profiles.groups, ACO_BACKUP, "profile group");
  if (misc) need(backup.profiles.groups, TARGET_PROFILE_GROUP, "profile group");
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
  return problems;
}
