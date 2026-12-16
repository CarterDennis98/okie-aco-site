import "server-only";

import { prisma } from "@/db/client";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Clear these profiles' open errors as of `at`: their owner just changed them. `by` is who did
 * it -- the owner, so the row says the member's own edit ended it.
 *
 * Returned unawaited so it can go in the same transaction as the change itself, like
 * clearFailures: an error cleared without the edit that cleared it, or an edit that left its
 * error standing, would each be a lie -- the second one keeping a fixed profile out of the bot.
 */
export function clearProfileErrors(
  profileIds: string[],
  at: Date,
  by: string,
  db: Prisma.TransactionClient = prisma,
) {
  return db.vaultProfileError.updateMany({
    where: { profileId: { in: profileIds }, clearedAt: null },
    data: { clearedAt: at, clearedBy: by },
  });
}
