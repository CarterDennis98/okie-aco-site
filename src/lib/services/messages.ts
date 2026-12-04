import { money } from "@/lib/money";
import type { GenSource } from "@/lib/services/pricing";

/**
 * The words of every generation-services message: the #aco-notifications post and the DMs.
 *
 * Pure and kept apart from the actions, so what a member receives is tested as text -- the
 * same reason the bot keeps its bill DM in render.js.
 */

type Asked = { emailSource: GenSource; emailCount: number; wantsTarget: boolean; wantsPkc: boolean };

/** "750 iCloud HMEs + Target accounts + PKC sign-ups", "120 of their own emails → Target accounts" */
export function requestSummary(asked: Asked, whose: "their" | "your" = "their"): string {
  const extras: string[] = [];
  if (asked.wantsTarget) extras.push("Target accounts");
  if (asked.wantsPkc) extras.push("PKC sign-ups");
  if (asked.emailSource === "HME") {
    const hmes = `${asked.emailCount} iCloud HME${asked.emailCount === 1 ? "" : "s"}`;
    return [hmes, ...extras].join(" + ");
  }
  return `${asked.emailCount} of ${whose} own email${asked.emailCount === 1 ? "" : "s"} → ${extras.join(" + ")}`;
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
    `🧾 **New generation request #${request.number}** from **${plain(request.memberName)}** — ` +
    `${requestSummary(request.asked)} · **${money(request.totalCents)}**${special}\n` +
    `Claim it on the site: <${request.url}>`
  );
}

/** To the member, when someone claims their request: who, how much, how to pay. */
export function claimedDm(dm: {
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
    `**${plain(dm.claimerName)} claimed your generation request #${dm.number}.**`,
    `Payment is needed before they start working on it: **${money(dm.totalCents)}**`,
    `Pay ${plain(dm.claimerName)}: ${dm.paymentLine}${note}`,
    "",
    `Questions? DM <@${dm.claimerId}> directly.`,
    `Your request: <${dm.url}>`,
  ].join("\n");
}

/** To the member, when whoever claimed it hands it back to the queue. */
export function releasedDm(dm: { number: number; claimerName: string; url: string }): string {
  return [
    `**${plain(dm.claimerName)} can't take your generation request #${dm.number} after all,** so it's back in the queue.`,
    `Don't send them payment for it. You'll get another DM when someone else claims it.`,
    `Your request: <${dm.url}>`,
  ].join("\n");
}

/** To the member, when it's done. */
export function completedDm(dm: {
  number: number;
  delivered: string;
  claimerId: string;
  url: string;
}): string {
  return [
    `**Your generation request #${dm.number} is done** — ${dm.delivered}.`,
    `Get your credentials here: <${dm.url}>`,
    `Questions? DM <@${dm.claimerId}>.`,
  ].join("\n");
}

/** To the member, when the team cancels it. */
export function cancelledDm(dm: {
  number: number;
  byName: string;
  byId: string;
  reason: string | null;
  url: string;
}): string {
  const reason = dm.reason ? `: ${plain(dm.reason)}` : ".";
  return [
    `**Your generation request #${dm.number} was cancelled** by ${plain(dm.byName)}${reason}`,
    `Questions? DM <@${dm.byId}>.`,
    `Your request: <${dm.url}>`,
  ].join("\n");
}

/** "750 iCloud HMEs, 750 Target accounts and Pokémon Center sign-ups" -- what was handed back. */
export function deliveredSummary(work: {
  hmeDelivered: number;
  targetDelivered: number;
  pkcDone: boolean;
  emailCount: number;
}): string {
  const parts: string[] = [];
  if (work.hmeDelivered > 0) parts.push(`${work.hmeDelivered} iCloud HME${work.hmeDelivered === 1 ? "" : "s"}`);
  if (work.targetDelivered > 0) {
    parts.push(`${work.targetDelivered} Target account${work.targetDelivered === 1 ? "" : "s"}`);
  }
  if (work.pkcDone) parts.push(`Pokémon Center sign-ups for ${work.emailCount} email${work.emailCount === 1 ? "" : "s"}`);
  if (parts.length <= 1) return parts[0] ?? "everything you asked for";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
