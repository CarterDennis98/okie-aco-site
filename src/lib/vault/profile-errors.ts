import type { Prisma } from "@/generated/prisma/client";
import { relativeTime } from "@/lib/format";
import { plain } from "@/lib/services/messages";

/**
 * Profile errors: a runner's flag that a profile can't run as it is until its owner fixes it --
 * the retailer disabled the account, the address is in a form the retailer refuses.
 *
 * The rules, kept in one place so every page and every export applies the same ones:
 *
 *   WHO       a full admin, or a runner on a profile in their own reach: their assigned
 *             profiles on their own retailers, or every profile on a retailer they are
 *             covering. The admin Profiles page only offers it there, and
 *             profile-error-actions.ts refuses the rest.
 *   WHAT      an optional note, one line, at most NOTE_MAX characters.
 *   TELLING   one DM per save, to the member, listing every profile that save flagged or gave a
 *             new note -- never one per profile, so fifteen at once is one message. Clearing
 *             one tells nobody.
 *   EXPORTS   an open error leaves the profile out of every export, as switching it off would:
 *             NO_OPEN_ERROR sits beside `active: true` in each export's query, and the Shikari
 *             and Valor reviews give the error as the reason it's gone.
 *   CLEARING  by its owner changing the profile -- the same real change that clears its failed
 *             checkouts (saveProfile), so pressing Save on it unchanged clears nothing -- or by a
 *             runner unticking it.
 *
 * Pure, and safe in a client component: the Prisma import is types only.
 */

/** The longest note kept: a sentence or two, which the DM and the profile row both show whole. */
export const NOTE_MAX = 300;

/** A profile with no open error: what every export reads, beside `active: true`. */
export const NO_OPEN_ERROR = {
  errors: { none: { clearedAt: null } },
} satisfies Prisma.VaultProfileWhereInput;

/** A profile's open error as a relation read: at most one, by the open-error index. */
export const OPEN_ERROR = {
  where: { clearedAt: null },
  select: { id: true, note: true, flaggedBy: true, flaggedAt: true },
  take: 1,
} as const;

/** An open error as the pages carry it. */
export type OpenError = { note: string | null; flaggedAt: Date; flaggedByName: string | null };

/** A note as kept: one line, its spaces collapsed, null when nothing was written. */
export function cleanNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Control characters as spaces, not deleted: a pasted line break between two words must not
  // run them together.
  const note = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return note || null;
}

/** What a save asks for one profile: flagged or not, and the note it should carry. */
export type ErrorEdit = { profileId: string; flagged: boolean; note: string | null };

export type ErrorPlan = {
  /** Profiles with no open error, to flag. */
  flag: { profileId: string; note: string | null }[];
  /** Open errors that keep going with a different note. */
  renote: { errorId: string; profileId: string; note: string | null }[];
  /** Open errors to clear. */
  clear: { errorId: string; profileId: string }[];
};

/**
 * What a save actually changes, against the profiles' open errors right now. An edit that asks
 * for what is already so changes nothing -- a page drawn before someone else's save can't
 * re-flag or re-message anything by repeating it. A profile named twice takes its last edit.
 */
export function planErrorEdits(
  open: ReadonlyMap<string, { id: string; note: string | null }>,
  edits: readonly ErrorEdit[],
): ErrorPlan {
  const last = new Map(edits.map((edit) => [edit.profileId, edit]));
  const plan: ErrorPlan = { flag: [], renote: [], clear: [] };
  for (const edit of last.values()) {
    const now = open.get(edit.profileId);
    if (edit.flagged && !now) {
      plan.flag.push({ profileId: edit.profileId, note: edit.note });
    } else if (edit.flagged && now && now.note !== edit.note) {
      plan.renote.push({ errorId: now.id, profileId: edit.profileId, note: edit.note });
    } else if (!edit.flagged && now) {
      plan.clear.push({ errorId: now.id, profileId: edit.profileId });
    }
  }
  return plan;
}

/** One profile in the member's DM. */
export type FlaggedProfile = { name: string; email: string; note: string | null };

/**
 * The member's DM for one save: the retailer, and each profile's name, login email and note.
 *
 * Profiles that share a note are listed under it once, so fifteen profiles with the same bad
 * address read as one problem and one list rather than fifteen lines saying the same thing. A
 * note of one profile's own goes on its line, and the profiles in no shared group come last,
 * a blank line apart -- so one with no note never reads as falling under the note above it.
 * Everything quoted is escaped: a note, a name or an email can't bold, strike or link anything
 * (mentions are switched off by sendDm itself).
 */
export function profileErrorDm(dm: {
  siteLabel: string;
  runnerName: string;
  runnerId: string;
  profiles: readonly FlaggedProfile[];
  url: string;
}): string {
  const one = dm.profiles.length === 1;
  const header = [
    `**${plain(dm.runnerName)} flagged ${one ? "one" : dm.profiles.length} of your ${plain(dm.siteLabel)} profiles with an error.**`,
    `${one ? "It's" : "They're"} left out of the bot until you fix ${one ? "it" : "them"}:`,
  ];

  const groups: { note: string | null; profiles: FlaggedProfile[] }[] = [];
  for (const profile of dm.profiles) {
    const group = groups.find((g) => g.note === profile.note);
    if (group) group.profiles.push(profile);
    else groups.push({ note: profile.note, profiles: [profile] });
  }
  const item = (p: FlaggedProfile) => `- **${plain(p.name)}** (${plain(p.email)})`;
  const shared = groups.filter((g) => g.note && g.profiles.length > 1);
  const rest = dm.profiles.filter((p) => !shared.some((g) => g.profiles.includes(p)));
  const blocks = [
    ...shared.map((g) => [`> ${plain(g.note!)}`, ...g.profiles.map(item)].join("\n")),
    ...(rest.length > 0
      ? [rest.map((p) => (p.note ? `${item(p)} — ${plain(p.note)}` : item(p))).join("\n")]
      : []),
  ];

  return [
    header.join("\n"),
    blocks.join("\n\n"),
    "",
    `Edit ${one ? "it" : "each one"} on your Profiles page and save — a saved change clears the error: <${dm.url}>`,
    `Questions? DM <@${dm.runnerId}>.`,
  ].join("\n");
}

/**
 * What the member's Profiles page says about an open error, on tap: who flagged it and when,
 * and what clears it. The note itself sits on the row, where it needn't be tapped for.
 */
export function errorDetail(error: OpenError, now?: Date): string {
  const who = error.flaggedByName ? `${error.flaggedByName} flagged it` : "Flagged";
  return `${who} ${relativeTime(error.flaggedAt, now)}. It's left out of the bot until you fix it — edit it and save; a saved change clears this.`;
}
