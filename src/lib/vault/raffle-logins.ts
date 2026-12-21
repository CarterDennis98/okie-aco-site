import "server-only";

import type { Prisma } from "@/generated/prisma/client";

/**
 * Raffle-only logins (VaultAccount.raffleOnly): a Target login entered in raffles and nothing
 * else. What a write has to do about one beyond its own row.
 *
 * No authorization here, as in login-store.ts: every caller has already passed its guard and
 * looked the rows up as the viewer's own.
 */

type Db = Prisma.TransactionClient;

/**
 * A raffle-only login got a profile after all: it stops being raffle-only, and the raffles it
 * was entered in by name are entered with that profile instead.
 *
 * Called in the transaction that creates the profile, on the login it was put on: by the
 * member's "Add profile" -- an email already on file as one of their raffle-only logins finishes
 * that login, the way a Costco login waiting to be finished is, rather than failing on the email
 * -- and by the import. A login that wasn't raffle-only is left exactly as it is.
 *
 * An entry of "all profiles" needs nothing: it takes the new profile in as it took the login.
 * One that named the login names the profile now, so the member stays entered as before, once
 * -- the same Target account, entered as a profile from here on.
 */
export async function promoteRaffleLogin(
  tx: Db,
  accountId: string,
  profileId: string,
): Promise<void> {
  const { count } = await tx.vaultAccount.updateMany({
    where: { id: accountId, raffleOnly: true },
    data: { raffleOnly: false },
  });
  if (count === 0) return;

  const named = await tx.raffleEntryAccount.findMany({
    where: { accountId },
    select: { entryId: true },
  });
  if (named.length > 0) {
    await tx.raffleEntryProfile.createMany({
      data: named.map(({ entryId }) => ({ entryId, profileId })),
      skipDuplicates: true,
    });
  }
  await tx.raffleEntryAccount.deleteMany({ where: { accountId } });
}
