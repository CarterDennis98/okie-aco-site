import "server-only";

import { prisma } from "@/db/client";
import { clearFailures } from "@/db/queries/failures";
import { clearProfileErrors } from "@/db/queries/profile-errors";
import type { Prisma } from "@/generated/prisma/client";
import { VaultAction, VaultEntity } from "@/generated/prisma/enums";
import { siteProfilesPerAccount } from "@/lib/sites";
import type { ChangeRecord } from "@/lib/vault/audit";

/**
 * What a write has to do about a LOGIN beyond the one profile it is for, now that a login can
 * carry several (shared-login.ts). Shared by the member's save, the delete, the import and a
 * full admin's move between runners.
 *
 * No authorization here: every caller has already passed its guard and looked the rows up as the
 * viewer's own.
 */

type Db = Prisma.TransactionClient;

/**
 * Hold these logins until the transaction ends.
 *
 * The database keeps a login to one profile everywhere but Topps. The five it may carry there is
 * a count, and a count is only true while nobody else can add to it -- so adding a profile to a
 * login, moving one on or off it, and deleting the last one all start here, and two of them at
 * once take turns. Without it a delete could also miss a profile added a moment before, and take
 * it along with the login.
 *
 * In id order, so two transactions holding the same pair can't each wait on the other.
 */
export async function holdLogins(tx: Db, loginIds: string[]): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM vault_accounts WHERE id = ANY(${loginIds}) ORDER BY id FOR UPDATE`;
}

/** Whether a login can take one more profile. Only worth asking of one held by holdLogins. */
export async function hasRoom(tx: Db, siteKey: string, loginId: string): Promise<boolean> {
  const on = await tx.vaultProfile.count({ where: { accountId: loginId } });
  return on < siteProfilesPerAccount(siteKey);
}

/**
 * Remove whichever of these logins has no profile on it any more.
 *
 * A login left behind by its last profile is one nobody can see or reach. One that still carries
 * another profile stays, whatever was just taken off it.
 */
export async function dropEmptyLogins(tx: Db, loginIds: string[]): Promise<void> {
  await tx.vaultAccount.deleteMany({ where: { id: { in: loginIds }, profiles: { none: {} } } });
}

/**
 * A login's email or password changed, so every profile on it did. Returns the others -- all but
 * `except`, the ones whose own save it was -- for the caller to record, since each has to be
 * loaded onto the bot again.
 *
 * They are treated as the edited one is: failed checkouts stop counting from here, and a runner's
 * error clears. A bad password is as likely as a bad card to be what was wrong.
 */
export async function loginChanged(
  tx: Db,
  login: { id: string; except: string[]; at: Date; by: string },
): Promise<{ id: string; name: string }[]> {
  const others = await tx.vaultProfile.findMany({
    where: { accountId: login.id, id: { notIn: login.except } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  if (others.length === 0) return [];
  const ids = others.map((profile) => profile.id);
  await tx.vaultProfile.updateMany({
    where: { id: { in: ids } },
    data: { failuresClearedAt: login.at },
  });
  await clearFailures(ids, login.at, tx);
  await clearProfileErrors(ids, login.at, login.by, tx);
  return others;
}

/**
 * Send edits still waiting to reach a bot to the runner who holds the row now: they load its
 * current details anyway, and the old runner is taking it off. Returned unawaited, so it can go in
 * a batch with the write that moved it.
 */
export function moveWaitingEdits(
  rows: { loginIds: string[]; profileIds: string[] },
  to: string,
  db: Db = prisma,
) {
  return db.vaultChange.updateMany({
    where: {
      appliedAt: null,
      action: { notIn: [VaultAction.ASSIGN, VaultAction.UNASSIGN] },
      OR: [
        { entity: VaultEntity.VAULT_ACCOUNT, entityId: { in: rows.loginIds } },
        { entity: VaultEntity.VAULT_PROFILE, entityId: { in: rows.profileIds } },
      ],
    },
    data: { assigneeId: to },
  });
}

/**
 * The two halves of one row moving between runners: off the old one's bot, onto the new one's.
 * Neither carries fields -- nothing about the row changed but who runs it.
 */
export function handover(
  row: Omit<ChangeRecord, "action" | "assigneeId" | "fields">,
  from: string,
  to: string,
): [leaving: ChangeRecord, arriving: ChangeRecord] {
  const { actorDiscordId, ownerDiscordId, entity, entityId, siteKey, label } = row;
  const base = { actorDiscordId, ownerDiscordId, entity, entityId, siteKey, label };
  return [
    { ...base, action: VaultAction.UNASSIGN, assigneeId: from },
    { ...base, action: VaultAction.ASSIGN, assigneeId: to },
  ];
}
