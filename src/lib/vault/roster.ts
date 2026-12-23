import type {
  AdminMemberRow,
  AdminProfileRow,
  AdminUnfinishedLoginRow,
} from "@/db/queries/admin-vault";
import { plural } from "@/lib/format";
import { siteRequiresPhone, siteStyle } from "@/lib/sites";
import { normalizePhone } from "@/lib/vault/profile-input";

/**
 * The members of one retailer, as a runner works through them: who has something to fix, and
 * what. The list counts the same problems a member's own rows name. Pure.
 */

/** What a profile needs its member to fix, worst first, in the words the member sees. */
export function profileProblems(
  siteKey: string,
  profile: Pick<AdminProfileRow, "active" | "error" | "cardExpired" | "mailbox" | "phone">,
): string[] {
  const problems: string[] = [];
  const { active, error } = profile;
  if (error) problems.push(error.note ? `Error: ${error.note}` : "Error");
  if (profile.cardExpired) problems.push("Card expired");
  // These two only stop one that runs.
  if (active && !profile.mailbox && siteStyle(siteKey).usesEmailCodes !== false) {
    problems.push("No app password");
  }
  if (active && siteRequiresPhone(siteKey) && !normalizePhone(profile.phone)) {
    problems.push("No phone number");
  }
  return problems;
}

export type RosterRow = {
  id: string;
  name: string;
  /** Profiles switched on, and all of them. */
  on: number;
  profiles: number;
  /** Logins entered in raffles only, which have no profile. */
  raffleOnly: number;
  /** "1 error, 2 expired cards", or null when there's nothing to fix. */
  problems: string | null;
  runners: string[];
  /** Whether the search found one of their profiles or logins, rather than their own name. */
  found: boolean;
};

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * Everyone with a profile or a login here, whom the search finds: by their own name, or by
 * anything on one of their profiles.
 */
export function rosterOf(
  members: AdminMemberRow[],
  unfinished: AdminUnfinishedLoginRow[],
  raffleOnly: AdminUnfinishedLoginRow[],
  terms: string[],
): RosterRow[] {
  const profiles = new Map(members.map((member) => [member.discordUserId, member]));
  const logins = Map.groupBy([...unfinished, ...raffleOnly], (login) => login.discordUserId);
  const ids = new Set([...profiles.keys(), ...logins.keys()]);
  const matches = (text: string) => terms.every((term) => text.toLowerCase().includes(term));

  const rows: RosterRow[] = [];
  for (const id of ids) {
    const member = profiles.get(id);
    const theirs = logins.get(id) ?? [];
    const name = member?.displayName ?? theirs[0].member;
    const found = Boolean(member?.matches) || theirs.some((login) => matches(login.email));
    if (!found && !matches(`${name} ${member?.username ?? ""}`)) continue;

    const toFinish = unfinished.filter((login) => login.discordUserId === id).length;
    const counts: [number, string][] = [
      [member?.errorCount ?? 0, plural(member?.errorCount ?? 0, "error")],
      [member?.expiredCards ?? 0, plural(member?.expiredCards ?? 0, "expired card")],
      [member?.missingAppPasswords ?? 0, "without an app password"],
      [member?.missingPhone ?? 0, "without a phone number"],
      [member?.missingCvv ?? 0, "without a CVV"],
      [toFinish, `${plural(toFinish, "login")} not finished`],
    ];
    const problems = counts.flatMap(([n, what]) => (n > 0 ? [`${n} ${what}`] : []));
    rows.push({
      id,
      name,
      on: member?.activeCount ?? 0,
      profiles: member?.profileCount ?? 0,
      raffleOnly: theirs.length - toFinish,
      problems: problems.length > 0 ? problems.join(", ") : null,
      runners: [
        ...new Set([...(member?.runners ?? []), ...theirs.map((login) => login.assigneeId)]),
      ],
      found,
    });
  }
  return rows.sort((a, b) => collator.compare(a.name, b.name));
}
