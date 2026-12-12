"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/db/client";
import { profilesIn } from "@/db/queries/admin-vault";
import { ALL_SITES, vaultScopeFor } from "@/lib/auth/admin-scope";
import { requireAnyAdmin } from "@/lib/auth/guard";
import { outcomeSentence, sendRecordedDm } from "@/lib/discord/dm";
import { siteUrl } from "@/lib/discord/webhook";
import { isKnownSite, siteStyle, siteUsesProfiles } from "@/lib/sites";
import {
  NOTE_MAX,
  OPEN_ERROR,
  cleanNote,
  planErrorEdits,
  profileErrorDm,
  type ErrorEdit,
} from "@/lib/vault/profile-errors";

/**
 * Flagging profiles with errors, from the admin Profiles page -- a RUNNER's action as well as a
 * full admin's, so it lives apart from admin-actions.ts the way site-admin-actions.ts does, and
 * narrows every profile it touches to the viewer's own reach in the query itself. The rules are
 * in lib/vault/profile-errors.ts.
 */

export type SaveErrorsResult =
  | {
      ok: true;
      flagged: number;
      renoted: number;
      cleared: number;
      /** What happened to the member's DM, as a sentence -- null when nothing was sent. */
      told: string | null;
    }
  | { ok: false; error: string };

/** One profile as the page sends it: ticked or not, and the note in its box. */
export type ErrorEditInput = { profileId: string; flagged: boolean; note: string };

/** More rows than any member's profiles on one retailer: a request past it is not the page. */
const MAX_EDITS = 200;

const AGAIN = "Reload the page and try again.";

/**
 * Save one member's profile errors on one retailer, as the page's rows were left: flag the
 * ticked ones, re-note the ones whose note changed, clear the unticked ones. ONE DM for the
 * whole save, listing what it flagged or re-noted -- the reason it is one button for the table
 * rather than one per row: a member with fifteen bad profiles gets one message, not fifteen.
 *
 * A profile outside the viewer's reach -- another runner's, another member's, another
 * retailer's -- refuses the whole save rather than quietly skipping it: the page only draws
 * controls on profiles in reach, so one that isn't means the page is out of date.
 */
export async function saveProfileErrors(input: {
  siteKey: string;
  memberId: string;
  edits: ErrorEditInput[];
}): Promise<SaveErrorsResult> {
  const viewer = await requireAnyAdmin();

  // A Server Action is a POST anyone can make: nothing about the shape is taken on trust.
  const { siteKey, memberId, edits: raw } = input ?? {};
  if (typeof siteKey !== "string" || !isKnownSite(siteKey) || !siteUsesProfiles(siteKey)) {
    return { ok: false, error: AGAIN };
  }
  if (typeof memberId !== "string" || !/^\d{15,25}$/.test(memberId)) {
    return { ok: false, error: AGAIN };
  }
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: "Nothing to save." };
  if (raw.length > MAX_EDITS) return { ok: false, error: AGAIN };

  const edits: ErrorEdit[] = [];
  for (const edit of raw) {
    if (
      !edit ||
      typeof edit.profileId !== "string" ||
      edit.profileId.length > 64 ||
      typeof edit.flagged !== "boolean"
    ) {
      return { ok: false, error: AGAIN };
    }
    // An unticked row's note is dropped, whatever its box still held.
    const note = edit.flagged ? cleanNote(edit.note) : null;
    if (note && note.length > NOTE_MAX) {
      return { ok: false, error: `Keep each note to ${NOTE_MAX} characters.` };
    }
    edits.push({ profileId: edit.profileId, flagged: edit.flagged, note });
  }

  // The profiles named, narrowed to this member, this retailer, and the viewer's reach: a
  // runner's assigned profiles, or every one on a retailer they're covering. A full admin
  // reaches all of them.
  const ids = [...new Set(edits.map((edit) => edit.profileId))];
  const scope = viewer.adminSites === ALL_SITES ? undefined : vaultScopeFor(viewer).scope;
  const profiles = await prisma.vaultProfile.findMany({
    where: { AND: [profilesIn(scope), { id: { in: ids }, siteKey, discordUserId: memberId }] },
    select: { id: true, name: true, account: { select: { email: true } }, errors: OPEN_ERROR },
  });
  if (profiles.length !== ids.length) {
    return {
      ok: false,
      error: "Some of these profiles aren't in your list any more. Reload the page and try again.",
    };
  }

  const open = new Map(
    profiles.flatMap((p) => p.errors.map((e) => [p.id, { id: e.id, note: e.note }] as const)),
  );
  const plan = planErrorEdits(open, edits);
  if (plan.flag.length + plan.renote.length + plan.clear.length === 0) {
    return { ok: true, flagged: 0, renoted: 0, cleared: 0, told: null };
  }

  const at = new Date();
  let firstId: string;
  try {
    firstId = await prisma.$transaction(async (tx) => {
      const made: string[] = [];
      for (const { profileId, note } of plan.flag) {
        const row = await tx.vaultProfileError.create({
          data: { profileId, note, flaggedBy: viewer.discordUserId, flaggedAt: at },
          select: { id: true },
        });
        made.push(row.id);
      }
      for (const { errorId, note } of plan.renote) {
        // Still open, or it's somebody else's save that ended it: then nothing to re-note.
        await tx.vaultProfileError.updateMany({
          where: { id: errorId, clearedAt: null },
          data: { note },
        });
      }
      if (plan.clear.length > 0) {
        await tx.vaultProfileError.updateMany({
          where: { id: { in: plan.clear.map((c) => c.errorId) }, clearedAt: null },
          data: { clearedAt: at, clearedBy: viewer.discordUserId },
        });
      }
      await tx.adminAudit.create({
        data: {
          actorDiscordId: viewer.discordUserId,
          action: "vault_profile.errors",
          entity: "vault_profile",
          entityId: ids.length === 1 ? ids[0] : null,
          after: {
            siteKey,
            member: memberId,
            flagged: plan.flag.map((f) => f.profileId),
            renoted: plan.renote.map((r) => r.profileId),
            cleared: plan.clear.map((c) => c.profileId),
          },
        },
      });
      return made[0] ?? plan.renote[0]?.errorId ?? plan.clear[0].errorId;
    });
  } catch (error) {
    // The open-error index, most likely: someone flagged one of these between the read above
    // and this write. Never the raw error -- it can echo the request back.
    console.error(
      "vault: saveProfileErrors failed",
      error instanceof Error ? error.message.slice(0, 200) : "unknown",
    );
    return {
      ok: false,
      error:
        "Someone else changed these profiles' errors just now. Reload the page and check them.",
    };
  }

  // The one DM: every profile this save flagged or re-noted, in the page's order. A save that
  // only cleared tells nobody -- the member finds the profile back in their list as it was.
  const told = [...plan.flag, ...plan.renote];
  let sentence: string | null = null;
  if (told.length > 0) {
    const byId = new Map(profiles.map((p) => [p.id, p]));
    const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
    const listed = told
      .map(({ profileId, note }) => {
        const profile = byId.get(profileId)!;
        return { name: profile.name, email: profile.account.email, note };
      })
      .sort((a, b) => collator.compare(a.name, b.name));
    const outcome = await sendRecordedDm({
      recipientId: memberId,
      kind: "profile_errors",
      entityId: firstId,
      content: profileErrorDm({
        siteLabel: siteStyle(siteKey).label,
        runnerName: viewer.displayName,
        runnerId: viewer.discordUserId,
        profiles: listed,
        url: siteUrl("/dashboard/profiles"),
      }),
    });
    sentence = outcomeSentence(outcome, "the member");
  }

  // Both sides: this page, and the member's own Profiles page.
  revalidatePath("/admin/profiles");
  revalidatePath("/dashboard/profiles");
  return {
    ok: true,
    flagged: plan.flag.length,
    renoted: plan.renote.length,
    cleared: plan.clear.length,
    told: sentence,
  };
}
