import type { GenKind } from "@/generated/prisma/enums";
import { listNames } from "@/lib/format";
import { money } from "@/lib/money";
import type { GenSource } from "@/lib/services/pricing";

/**
 * The words of every generation-services message: the #aco-notifications post and the DMs.
 *
 * Pure and kept apart from the actions, so what a member receives is tested as text -- the
 * same reason the bot keeps its bill DM in render.js.
 */

type Asked = {
  kind: GenKind;
  emailSource: GenSource | null;
  emailCount: number;
  wantsTarget: boolean;
  wantsPkc: boolean;
};

/** What a request is called in a DM, a list or a fee: "account request #12". */
export function requestName(kind: GenKind): string {
  return kind === "BANDAI" ? "Premium Bandai request" : "account request";
}

/**
 * "750 iCloud HMEs with Target accounts and Pokémon Center sign-ups", "Target accounts on 120 of
 * their own emails", "25 Premium Bandai accounts"
 */
export function requestSummary(asked: Asked, whose: "their" | "your" = "their"): string {
  if (asked.kind === "BANDAI") {
    return `${asked.emailCount} Premium Bandai account${asked.emailCount === 1 ? "" : "s"}`;
  }
  const extras: string[] = [];
  if (asked.wantsTarget) extras.push("Target accounts");
  if (asked.wantsPkc) extras.push("Pokémon Center sign-ups");
  if (asked.emailSource === "HME") {
    const hmes = `${asked.emailCount} iCloud HME${asked.emailCount === 1 ? "" : "s"}`;
    return extras.length ? `${hmes} with ${listNames(extras)}` : hmes;
  }
  return `${listNames(extras)} on ${asked.emailCount} of ${whose} own emails`;
}

/**
 * Discord's inline markdown, neutralised in a name or a note a member typed: bold, italics,
 * strikethrough, code, spoilers and masked links. Kept on one line, so nothing typed can start
 * a heading or a quote; mentions can't ping (allowed_mentions is empty on every send).
 */
export function plain(text: string): string {
  return text.replace(/([\\*_~`|[\]])/g, "\\$1").replace(/[\r\n]+/g, " ");
}

/** The #aco-notifications post for a new request. */
export function newRequestPost(request: {
  number: number;
  memberName: string;
  asked: Asked;
  totalCents: number;
  specialName: string | null;
  url: string;
}): string {
  const special = request.specialName ? ` (${plain(request.specialName)})` : "";
  return (
    `🧾 **New account request #${request.number}** from **${plain(request.memberName)}** — ` +
    `${requestSummary(request.asked)} · **${money(request.totalCents)}**${special}\n` +
    `Claim it on the site: <${request.url}>`
  );
}

/**
 * To peacemaker, when a member asks for Premium Bandai accounts. These have no channel post:
 * he's the only one who makes them, so the news goes to him alone. The mention links the
 * member's profile; it can't ping (allowed_mentions is empty on every send).
 */
export function bandaiRequestDm(dm: {
  number: number;
  memberName: string;
  memberId: string;
  count: number;
  totalCents: number;
  note: string | null;
  url: string;
}): string {
  const note = dm.note ? `\n-# Their note: ${plain(dm.note.slice(0, 300))}` : "";
  return [
    `🧾 **New Premium Bandai request #${dm.number}** from **${plain(dm.memberName)}** (<@${dm.memberId}>) — ` +
      `${dm.count} account${dm.count === 1 ? "" : "s"} · **${money(dm.totalCents)}**${note}`,
    `Claim it on the site: <${dm.url}>`,
  ].join("\n");
}

/** To the member, when someone claims their request: who, how much, how to pay. */
export function claimedDm(dm: {
  kind: GenKind;
  number: number;
  claimerName: string;
  claimerId: string;
  totalCents: number;
  paymentLine: string;
  paymentNote: string | null;
  url: string;
}): string {
  const note = dm.paymentNote ? `\n-# ${plain(dm.paymentNote)}` : "";
  return [
    `**${plain(dm.claimerName)} claimed your ${requestName(dm.kind)} #${dm.number}.**`,
    `Payment is needed before they start working on it: **${money(dm.totalCents)}**`,
    `Pay ${plain(dm.claimerName)}: ${dm.paymentLine}${note}`,
    "",
    `Questions? DM <@${dm.claimerId}> directly.`,
    `Your request: <${dm.url}>`,
  ].join("\n");
}

/** To the member, when whoever claimed it hands it back to the queue. */
export function releasedDm(dm: { kind: GenKind; number: number; claimerName: string; url: string }): string {
  // Nobody else makes Bandai accounts, so nobody else will be claiming it.
  const next =
    dm.kind === "BANDAI"
      ? "You'll get another DM when it's claimed again."
      : "You'll get another DM when someone else claims it.";
  return [
    `**${plain(dm.claimerName)} can't take your ${requestName(dm.kind)} #${dm.number} after all,** so it's back in the queue.`,
    `Don't send them payment for it. ${next}`,
    `Your request: <${dm.url}>`,
  ].join("\n");
}

/** To the member, when it's done. */
export function completedDm(dm: {
  kind: GenKind;
  number: number;
  delivered: string;
  claimerId: string;
  url: string;
}): string {
  return [
    `**Your ${requestName(dm.kind)} #${dm.number} is done** — ${dm.delivered}.`,
    `Get your credentials here: <${dm.url}>`,
    `Questions? DM <@${dm.claimerId}>.`,
  ].join("\n");
}

/** To the member, when the team cancels it. */
export function cancelledDm(dm: {
  kind: GenKind;
  number: number;
  byName: string;
  byId: string;
  reason: string | null;
  url: string;
}): string {
  const reason = dm.reason ? `: ${plain(dm.reason)}` : ".";
  return [
    `**Your ${requestName(dm.kind)} #${dm.number} was cancelled** by ${plain(dm.byName)}${reason}`,
    `Questions? DM <@${dm.byId}>.`,
    `Your request: <${dm.url}>`,
  ].join("\n");
}

/**
 * "750 iCloud HMEs, 750 Target accounts and Pokémon Center sign-ups", "25 Premium Bandai
 * accounts and 25 email accounts" -- what was handed back.
 */
export function deliveredSummary(work: {
  hmeDelivered: number;
  targetDelivered: number;
  pkcDone: boolean;
  emailCount: number;
  bandaiLogins: number;
  bandaiEmails: number;
}): string {
  const parts: string[] = [];
  if (work.bandaiLogins > 0) {
    parts.push(`${work.bandaiLogins} Premium Bandai account${work.bandaiLogins === 1 ? "" : "s"}`);
  }
  if (work.bandaiEmails > 0) {
    parts.push(`${work.bandaiEmails} email account${work.bandaiEmails === 1 ? "" : "s"}`);
  }
  if (work.hmeDelivered > 0) parts.push(`${work.hmeDelivered} iCloud HME${work.hmeDelivered === 1 ? "" : "s"}`);
  if (work.targetDelivered > 0) {
    parts.push(`${work.targetDelivered} Target account${work.targetDelivered === 1 ? "" : "s"}`);
  }
  if (work.pkcDone) parts.push(`Pokémon Center sign-ups for ${work.emailCount} email${work.emailCount === 1 ? "" : "s"}`);
  if (parts.length <= 1) return parts[0] ?? "everything you asked for";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
