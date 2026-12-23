"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { requireMember } from "@/lib/auth/guard";
import { RAFFLES_PATH } from "@/lib/products/paths";
import { siteTakesRaffleLogins } from "@/lib/sites";

/**
 * A member entering a raffle, changing which of their profiles are in it, or withdrawing -- all
 * of it at any time, for as long as the raffle is listed. The next export follows: it makes the
 * tasks of what came in and drops the tasks of what came out.
 *
 * Every write is narrowed to the signed-in member: the id comes from the guard, never the
 * request, and a profile id in the request counts only if it is theirs and on the raffle's
 * retailer. A Server Action is a public POST endpoint, so that check lives here rather than
 * in what the page chose to render.
 *
 * The profiles listed can be either kind (EntryChoice): full profiles, and on Target raffle-only
 * logins. They come in one list, as the member picked them, and are sorted out here -- each id
 * must be one of theirs or the other, and nothing else counts.
 */

const input = z
  .object({
    raffleId: z.uuid(),
    // off: not entered. all: every profile they hold there, now and later, raffle-only ones
    // included. some: exactly the profiles listed, full or raffle-only.
    mode: z.enum(["off", "all", "some"]),
    profileIds: z.array(z.uuid()).max(500).default([]),
  })
  .strict();

export type EntryResult = { ok: true } | { ok: false; error: string };

export async function saveRaffleEntry(raw: unknown): Promise<EntryResult> {
  const viewer = await requireMember();
  const parsed = input.safeParse(raw);
  if (!parsed.success)
    return { ok: false, error: "That didn't save. Reload the page and try again." };
  const { raffleId, mode } = parsed.data;
  const picked = [...new Set(parsed.data.profileIds)];

  const raffle = await prisma.raffle.findUnique({
    where: { id: raffleId },
    select: { siteKey: true },
  });
  if (!raffle) return { ok: false, error: "That raffle isn't listed any more. Reload the page." };

  // What "some" lists, sorted into full profiles and raffle-only logins.
  let profileIds: string[] = [];
  let accountIds: string[] = [];
  if (mode === "some") {
    if (picked.length === 0) {
      return { ok: false, error: "Pick at least one profile, or switch it off." };
    }
    const mine = { discordUserId: viewer.discordUserId, siteKey: raffle.siteKey };
    const [profiles, logins] = await Promise.all([
      prisma.vaultProfile.findMany({
        where: { id: { in: picked }, ...mine },
        select: { id: true },
      }),
      siteTakesRaffleLogins(raffle.siteKey)
        ? prisma.vaultAccount.findMany({
            where: { id: { in: picked }, ...mine, raffleOnly: true },
            select: { id: true },
          })
        : Promise.resolve([]),
    ]);
    if (profiles.length + logins.length !== picked.length) {
      return { ok: false, error: "Those aren't your profiles." };
    }
    profileIds = profiles.map((p) => p.id);
    accountIds = logins.map((l) => l.id);
  }

  try {
    await prisma.$transaction(async (tx) => {
      if (mode === "off") {
        await tx.raffleEntry.deleteMany({
          where: { raffleId, discordUserId: viewer.discordUserId },
        });
        return;
      }
      const entry = await tx.raffleEntry.upsert({
        where: { raffleId_discordUserId: { raffleId, discordUserId: viewer.discordUserId } },
        create: { raffleId, discordUserId: viewer.discordUserId, allProfiles: mode === "all" },
        update: { allProfiles: mode === "all" },
        select: { id: true },
      });
      await tx.raffleEntryProfile.deleteMany({ where: { entryId: entry.id } });
      await tx.raffleEntryAccount.deleteMany({ where: { entryId: entry.id } });
      if (mode === "some") {
        await tx.raffleEntryProfile.createMany({
          data: profileIds.map((profileId) => ({ entryId: entry.id, profileId })),
        });
        await tx.raffleEntryAccount.createMany({
          data: accountIds.map((accountId) => ({ entryId: entry.id, accountId })),
        });
      }
    });
  } catch (error) {
    console.error(
      "raffles: saving an entry failed",
      error instanceof Error ? error.message : "unknown",
    );
    return { ok: false, error: "That didn't save. Try again." };
  }

  revalidatePath(RAFFLES_PATH);
  return { ok: true };
}
