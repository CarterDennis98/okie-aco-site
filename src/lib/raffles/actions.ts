"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { requireMember } from "@/lib/auth/guard";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * A member entering a raffle, narrowing an entry to some of their profiles, or withdrawing.
 *
 * Every write is narrowed to the signed-in member: the id comes from the guard, never the
 * request, and a profile id in the request counts only if it is theirs and on the raffle's
 * retailer. A Server Action is a public POST endpoint, so that check lives here rather than
 * in what the page chose to render.
 *
 * Once entries are due nothing can be ADDED -- no new entry, no profile put in or back in --
 * because by then the export has run on what was there and the drawing may be closed. Taking
 * out works at any time, a whole entry or some of its profiles: the admin moved that line on
 * 2026-12-12, so a member who can't take a win any more isn't checked out for one. The next
 * export drops the task of whatever came out.
 */

const input = z
  .object({
    raffleId: z.uuid(),
    // off: not entered. all: every profile they hold there, now and later. some: exactly the
    // profiles listed.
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
  const profileIds = [...new Set(parsed.data.profileIds)];

  const raffle = await prisma.raffle.findUnique({
    where: { id: raffleId },
    select: { siteKey: true, dueAt: true },
  });
  if (!raffle) return { ok: false, error: "That raffle isn't listed any more. Reload the page." };

  if (mode === "some") {
    if (profileIds.length === 0) {
      return { ok: false, error: "Pick at least one profile, or switch it off." };
    }
    const mine = await prisma.vaultProfile.count({
      where: {
        id: { in: profileIds },
        discordUserId: viewer.discordUserId,
        siteKey: raffle.siteKey,
      },
    });
    if (mine !== profileIds.length) return { ok: false, error: "Those aren't your profiles." };
  }

  // Entries are due: withdrawing is all that's left. Off always is one; anything else must
  // leave the entry holding no profile it didn't already -- so "all" only where it is all
  // already, and "some" only of what's in.
  if (raffle.dueAt <= new Date() && mode !== "off") {
    const due = raffleTimeLabel(raffle.dueAt);
    const entry = await prisma.raffleEntry.findUnique({
      where: { raffleId_discordUserId: { raffleId, discordUserId: viewer.discordUserId } },
      select: { allProfiles: true, profiles: { select: { profileId: true } } },
    });
    if (!entry) {
      return { ok: false, error: `Entries were due ${due}, so you can't enter now.` };
    }
    const had = new Set(entry.profiles.map((p) => p.profileId));
    const adds = !entry.allProfiles && (mode === "all" || profileIds.some((id) => !had.has(id)));
    if (adds) {
      return {
        ok: false,
        error: `Entries were due ${due}, so a profile can't be added now. You can still withdraw.`,
      };
    }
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
      if (mode === "some") {
        await tx.raffleEntryProfile.createMany({
          data: profileIds.map((profileId) => ({ entryId: entry.id, profileId })),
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

  revalidatePath("/dashboard/products");
  return { ok: true };
}
