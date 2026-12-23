import type { PendingChangeRow } from "@/db/queries/admin-vault";
import { listNames, plural, relativeTime } from "@/lib/format";

/**
 * The queue of members' changes a runner still has to load, as lines to read and confirm. Pure.
 */

type Change = Pick<PendingChangeRow, "action" | "entity" | "label" | "fields">;

/** The stored column names, as what a member would call them. Several are one thing: an address. */
function fieldName(field: string): string {
  if (/^ship[A-Z]/.test(field)) return "shipping address";
  if (/^bill[A-Z]/.test(field) || field === "sameBillingAndShipping") return "billing address";
  if (/^cardExp/.test(field)) return "card’s expiry date";
  if (field === "matchNameOnCardAndAddress") return "name on the card";
  if (field === "firstName" || field === "lastName") return "name";
  if (field === "phone") return "phone number";
  if (field === "account password") return "password";
  if (field === "account email") return "email";
  return field;
}

/** One change, said whole: "New card on Main 2". */
export function changeText({ action, entity, label, fields }: Change): string {
  if (entity === "EMAIL_ALIAS") {
    const [from, to] = (label ?? "").split(" -> ");
    if (!to) return "Changed where an address forwards";
    return `${from} ${action === "DELETE" ? "no longer forwards" : "now forwards"} to ${to}`;
  }
  if (entity === "EMAIL_CREDENTIAL") {
    const verb = action === "CREATE" ? "Added" : action === "DELETE" ? "Removed" : "New";
    return `${verb} app password for ${label ?? "an email"}`;
  }

  const login = entity === "VAULT_ACCOUNT";
  const what = label ?? (login ? "a login" : "a profile");
  switch (action) {
    case "CREATE":
      return `Added ${login ? "login " : ""}${what}`;
    case "DELETE":
      return `Removed ${login ? "login " : ""}${what}`;
    case "ACTIVATE":
      return `Turned on ${what}`;
    case "DEACTIVATE":
      return `Turned off ${what}`;
  }

  const [before, after] = what.split(" → ");
  if (after && fields.length === 1 && fields[0] === "name") return `Renamed ${before} to ${after}`;
  // A new card brings its own expiry date.
  const changed = [
    ...new Set(
      fields.filter((f) => !(fields.includes("card") && /^cardExp/.test(f))).map(fieldName),
    ),
  ];
  if (changed.length === 0) return `Changed ${what}`;
  if (changed.length === 1 && /^(card|password)$/.test(changed[0])) {
    return `New ${changed[0]} on ${what}`;
  }
  return `Changed ${listNames(changed)} on ${what}`;
}

/** One line of the queue: a change, or every row of one move between runners. */
export type QueueLine = {
  /** The changes confirming it confirms. */
  ids: string[];
  member: string;
  text: string;
  /** What moved, named: too many to always show whole. */
  names: string[];
  siteKey: string | null;
  /** Whose bot it's for, when that isn't the viewer's. */
  bot: string | null;
  when: string;
};

/**
 * The queue's rows as lines.
 *
 * A full admin moving forty profiles writes forty rows into each runner's queue, all stamped with
 * the same instant. They're shown, and confirmed, as the one move they were: grouped by all that
 * one move shares, where its first row fell in the list.
 */
export function queueLines(
  rows: PendingChangeRow[],
  viewer: { id: string; names: Record<string, string> },
  now?: Date,
): QueueLine[] {
  const groups = new Map<string, PendingChangeRow[]>();
  for (const row of rows) {
    const moved = row.action === "ASSIGN" || row.action === "UNASSIGN";
    const key = moved
      ? [row.action, row.actorDiscordId, row.assigneeId, row.siteKey, +row.at].join(" ")
      : row.id;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  return [...groups.values()].map((group) => {
    const [first] = group;
    const theirs =
      first.assigneeId && first.assigneeId !== viewer.id
        ? (viewer.names[first.assigneeId] ?? first.assigneeId)
        : null;
    const line = {
      ids: group.map((row) => row.id),
      member: first.username,
      text: changeText(first),
      names: [] as string[],
      siteKey: first.siteKey,
      bot: theirs,
      when: relativeTime(first.at, now),
    };
    if (first.action !== "ASSIGN" && first.action !== "UNASSIGN") return line;

    const owners = [...new Set(group.map((row) => row.username))];
    const noun = plural(group.length, first.entity === "VAULT_ACCOUNT" ? "login" : "profile");
    const where =
      first.action === "ASSIGN"
        ? `to ${theirs ?? "you"}`
        : `off ${theirs ? `${theirs}’s` : "your"} bot`;
    return {
      ...line,
      // The move says whose bot it is already.
      bot: null,
      member: owners.length === 1 ? owners[0] : `${owners.length} members`,
      text: `Moved ${group.length} ${noun} ${where}`,
      // Two members' profiles can have the same name, unless it's named after them.
      names: group.map((row) => {
        const name = row.label ?? "a profile";
        const clear =
          owners.length === 1 || name.toLowerCase().includes(row.username.toLowerCase());
        return clear ? name : `${row.username}’s ${name}`;
      }),
    };
  });
}
