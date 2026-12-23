import type { VaultLoginSummary, VaultProfileSummary } from "@/db/queries/vault";
import { listNames, plural, relativeTime } from "@/lib/format";
import { siteMembership, siteStyle } from "@/lib/sites";
import { flagLabel, type FailureFlag } from "@/lib/vault/failure-flags";
import { errorDetail } from "@/lib/vault/profile-errors";
import { profilesHref } from "@/lib/vault/profile-tabs";

/**
 * What a profile's row says about it, worst first: the problems its owner has to fix, then the
 * notes. The row shows the first and its panel explains them all. Pure.
 *
 * A profile with nothing to say has no status, and that is the ordinary case: no news means it
 * is live as saved.
 */

export type RowStatus = {
  /** A few words, for the row. */
  text: string;
  /** What happened and what to do about it. */
  detail: string;
  /** Something the member has to fix, rather than something to know. */
  problem: boolean;
  /** Where the fix is, when it isn't the profile's own form. */
  fix?: { text: string; href: string };
};

type Profile = Pick<
  VaultProfileSummary,
  | "siteKey"
  | "active"
  | "email"
  | "cardExpired"
  | "failures"
  | "error"
  | "mailbox"
  | "pendingSince"
  | "sharesCardWith"
  | "hasMembership"
>;

/** "Payment Declined 3 times", in the bot's words when every failure gave the same reason. */
function failureText(flag: FailureFlag): string {
  if (!flag.lastReason || !flag.sameReason) return flagLabel(flag);
  return flag.count === 1 ? flag.lastReason : `${flag.lastReason} ${flag.count} times`;
}

function failureDetail(flag: FailureFlag, now?: Date): string {
  const what = flag.lastProduct ? ` on ${flag.lastProduct}` : "";
  return `${failureText(flag)}, last ${relativeTime(flag.lastAt, now)}${what}. Check the card, billing address and account, then save a change.`;
}

/**
 * Nowhere to read the retailer's sign-in codes from. Not said of a profile that's switched off,
 * nor on a retailer that emails none.
 */
function noAppPassword(
  row: Pick<Profile, "siteKey" | "active" | "email" | "mailbox">,
): RowStatus[] {
  if (!row.active || row.mailbox !== null) return [];
  if (siteStyle(row.siteKey).usesEmailCodes === false) return [];
  return [
    {
      text: "No app password",
      detail: `We can't read the sign-in codes ${siteStyle(row.siteKey).label} sends to ${row.email}.`,
      problem: true,
      fix: { text: "Add an app password", href: profilesHref({ tab: "app-passwords" }) },
    },
  ];
}

const notLiveYet = (since: Date, now?: Date): RowStatus => ({
  text: "Change not live yet",
  detail: `Changed ${relativeTime(since, now)}. We use the old details until we load the new ones.`,
  problem: false,
});

export function profileStatuses(profile: Profile, now?: Date): RowStatus[] {
  const statuses: RowStatus[] = [];
  const { error, failures } = profile;

  // First: this one is already out of the bot, not just at risk.
  if (error) {
    statuses.push({
      text: error.note ?? "Profile error",
      detail: `${error.note ? `“${error.note}” ` : ""}${errorDetail(error, now)}`,
      problem: true,
    });
  }
  if (failures) {
    statuses.push({
      text: failureText(failures),
      detail: failureDetail(failures, now),
      problem: true,
    });
  }
  if (profile.cardExpired) {
    statuses.push({
      text: "Card expired",
      detail: "The card on this profile has expired.",
      problem: true,
    });
  }
  statuses.push(...noAppPassword(profile));

  if (profile.pendingSince) statuses.push(notLiveYet(profile.pendingSince, now));
  if (profile.sharesCardWith.length > 0) {
    statuses.push({
      text: "Shared card",
      detail: `Same card as ${listNames(profile.sharesCardWith)}. Orders fail more often when one card is on several ${siteStyle(profile.siteKey).label} profiles.`,
      problem: false,
    });
  }
  const membership = siteMembership(profile.siteKey);
  if (membership && profile.hasMembership) {
    statuses.push({
      text: membership.name,
      detail: `This account has ${membership.name}.`,
      problem: false,
    });
  }
  return statuses;
}

/** A login's: one entered in raffles only, or one still missing its address and card. */
export function loginStatuses(
  login: Pick<
    VaultLoginSummary,
    "siteKey" | "active" | "email" | "mailbox" | "raffleOnly" | "pendingSince"
  >,
  /** It has to be finished into a profile before it can check out. */
  unfinished: boolean,
  now?: Date,
): RowStatus[] {
  return [
    ...(unfinished
      ? [
          {
            text: "Needs address and card",
            detail: "This account can't check out until you add a shipping address and a card.",
            problem: true,
          },
        ]
      : []),
    ...noAppPassword(login),
    ...(login.pendingSince ? [notLiveYet(login.pendingSince, now)] : []),
  ];
}

/** Whether a profile belongs under Needs fixing. */
export function needsFixing(profile: Profile): boolean {
  return profileStatuses(profile).some((status) => status.problem);
}

/** Worst first: out of the bot, then failing (most often, then latest), then the rest. */
export function byUrgency(a: Profile, b: Profile): number {
  const rank = (p: Profile) => (p.error ? 0 : p.failures ? 1 : p.cardExpired ? 2 : 3);
  return (
    rank(a) - rank(b) ||
    (b.failures?.count ?? 0) - (a.failures?.count ?? 0) ||
    (b.failures?.lastAt.getTime() ?? 0) - (a.failures?.lastAt.getTime() ?? 0)
  );
}

/**
 * Where a retailer's list passes to the backup bot: the index of the first row after the main
 * bot's last, or null when everything running fits on the main one.
 *
 * The main bot runs the first `cap` that are RUNNING: switched on, and not out of the bot with
 * an error. The rest of the list, running or not, would go on the backup.
 */
export function backupFrom(
  profiles: readonly Pick<Profile, "active" | "error">[],
  cap: number | undefined,
): number | null {
  if (cap === undefined) return null;
  let running = 0;
  let from: number | null = null;
  for (const [index, profile] of profiles.entries()) {
    if (!profile.active || profile.error) continue;
    running += 1;
    if (running === cap) from = index + 1;
  }
  return running > cap ? from : null;
}

/** "8 profiles", "1 profile". */
export const profileCount = (n: number) => `${n.toLocaleString("en-US")} ${plural(n, "profile")}`;
