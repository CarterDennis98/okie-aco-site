import "server-only";

import { prisma } from "@/db/client";
import type { DeliveryStatus } from "@/generated/prisma/enums";

/**
 * Direct messages from the Okie bot, sent by the site.
 *
 * The bot's gateway process (okie-aco-mirror) sends the PAS bills; these are sent from here,
 * through Discord's REST API with the SAME bot token, the moment something happens on the site
 * -- a request claimed, a win claimed. To the member it is the same Okie bot either way. No
 * gateway connection is needed to DM someone who shares a guild with the bot, and doing it
 * here means no queue for the bot to poll and nothing to deploy on the bot for a message
 * to go out.
 *
 * DISCORD_BOT_TOKEN must be the bot's own token (the bot's TOKEN). Unset -- local development,
 * or before the secret is added -- every DM is recorded SKIPPED and nothing is sent, so a page
 * can say "they weren't messaged" instead of pretending they were.
 *
 * Never throws. A DM is the announcement, never the record: every caller has already written
 * the change it is about, and a closed inbox or a Discord outage costs the message, not that.
 */

const API = "https://discord.com/api/v10";
const TIMEOUT_MS = 8_000;
/** Discord's limit for a message's content. */
const MAX_CONTENT = 2000;

export type DmOutcome = {
  status: Exclude<DeliveryStatus, "PENDING">;
  error: string | null;
  messageId: string | null;
};

type DiscordError = { code?: number; message?: string; retry_after?: number };

/** Discord's numbers for "they closed their DMs" and "no such user". */
const CANNOT_MESSAGE_USER = 50007;
const UNKNOWN_USER = 10013;

/** Long text cut at Discord's limit, on a line break where one is near the end. */
export function fitContent(content: string): string {
  if (content.length <= MAX_CONTENT) return content;
  const cut = content.slice(0, MAX_CONTENT - 1);
  const lastBreak = cut.lastIndexOf("\n");
  return `${lastBreak > MAX_CONTENT - 300 ? cut.slice(0, lastBreak) : cut}…`;
}

async function call(
  token: string,
  path: string,
  body: unknown,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: DiscordError }> {
  // One retry, on a rate limit only, and only for a short wait: a member clicking a button is
  // waiting on this, and a long limit means something is wrong rather than busy.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(`${API}${path}`, {
      method: "POST",
      headers: {
        authorization: `Bot ${token}`,
        "content-type": "application/json",
        // Discord asks every bot to say who it is.
        "user-agent": "DiscordBot (https://okie-aco.com, 1.0)",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (response.ok) return { ok: true, data: (await response.json()) as Record<string, unknown> };

    const error = ((await response.json().catch(() => ({}))) ?? {}) as DiscordError;
    if (response.status === 429 && attempt === 0 && (error.retry_after ?? 99) <= 3) {
      await new Promise((resolve) => setTimeout(resolve, Math.ceil((error.retry_after ?? 1) * 1000)));
      continue;
    }
    return { ok: false, status: response.status, error };
  }
  return { ok: false, status: 429, error: { message: "rate limited" } };
}

/** Send one DM. Never throws. */
export async function sendDm(recipientId: string, content: string): Promise<DmOutcome> {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) {
    return { status: "SKIPPED", error: "DISCORD_BOT_TOKEN is not set", messageId: null };
  }

  try {
    const channel = await call(token, "/users/@me/channels", { recipient_id: recipientId });
    if (!channel.ok) {
      if (channel.error.code === UNKNOWN_USER) {
        return { status: "UNKNOWN_USER", error: "Discord doesn't know that user", messageId: null };
      }
      return {
        status: "ERROR",
        error: `opening a DM failed (${channel.status} ${channel.error.code ?? ""})`.trim(),
        messageId: null,
      };
    }

    const sent = await call(token, `/channels/${String(channel.data.id)}/messages`, {
      content: fitContent(content),
      // A mention in these is a link to the other person, never a ping -- and a member's own
      // words quoted back (a note, a reason) must not be able to ping anyone either.
      allowed_mentions: { parse: [] },
    });
    if (sent.ok) return { status: "SENT", error: null, messageId: String(sent.data.id) };
    if (sent.error.code === CANNOT_MESSAGE_USER) {
      return { status: "DMS_CLOSED", error: "their DMs are closed to the bot", messageId: null };
    }
    return {
      status: "ERROR",
      error: `sending failed (${sent.status} ${sent.error.code ?? ""})`.trim(),
      messageId: null,
    };
  } catch (error) {
    return {
      status: "ERROR",
      error: error instanceof Error ? error.message.slice(0, 200) : "unknown error",
      messageId: null,
    };
  }
}

export type DmRequest = {
  recipientId: string;
  /** "gen_claimed", "market_claimed", ... */
  kind: string;
  /** The row it is about. */
  entityId: string;
  content: string;
};

/**
 * Send a DM and keep the record: the exact text, and whether it arrived. The row is written
 * first, so a crash mid-send still leaves the attempt on file as PENDING.
 */
export async function sendRecordedDm(request: DmRequest): Promise<DmOutcome> {
  const content = fitContent(request.content);
  const row = await prisma.discordDm.create({
    data: {
      recipientId: request.recipientId,
      kind: request.kind,
      entityId: request.entityId,
      content,
    },
    select: { id: true },
  });

  const outcome = await sendDm(request.recipientId, content);
  if (outcome.status !== "SENT") {
    console.warn(`dm ${request.kind} to ${request.recipientId}: ${outcome.status} -- ${outcome.error}`);
  }

  await prisma.discordDm.update({
    where: { id: row.id },
    data: {
      status: outcome.status,
      error: outcome.error,
      messageId: outcome.messageId,
      sentAt: outcome.status === "SENT" ? new Date() : null,
    },
  });
  return outcome;
}

/**
 * "DM sent", "their DMs are closed" -- what to tell the person who triggered it. `who` is written
 * as it reads mid-sentence ("the member", "the seller"); it is capitalised where it leads.
 */
export function outcomeSentence(outcome: Pick<DmOutcome, "status">, who: string): string {
  const Who = who.charAt(0).toUpperCase() + who.slice(1);
  switch (outcome.status) {
    case "SENT":
      return `${Who} got a DM from the Okie bot.`;
    case "DMS_CLOSED":
      return `${Who}'s DMs are closed to the bot, so they weren't messaged — let them know yourself.`;
    case "SKIPPED":
      return `The bot isn't set up to send DMs from the site yet, so ${who} wasn't messaged.`;
    default:
      return `The bot couldn't DM ${who} — let them know yourself.`;
  }
}
