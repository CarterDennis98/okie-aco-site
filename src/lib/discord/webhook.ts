import "server-only";

/**
 * Posting to a Discord channel through its webhook.
 *
 * Fire-and-forget like notifyPaymentClaim (billing/notify.ts): whatever is announced is
 * already in the database, so an outage costs the post and nothing else. Never throws, and an
 * unset URL is a silent no-op -- local development and a channel not set up yet both land here.
 *
 * Mentions are always off: names and product titles typed by members and sellers end up in
 * these, and none of them may ping anybody.
 */

const TIMEOUT_MS = 5_000;

export type WebhookEmbed = {
  /** The small line above the title. */
  author?: { name: string };
  title?: string;
  url?: string;
  description?: string;
  color?: number;
  thumbnail?: { url: string };
  fields?: { name: string; value: string; inline?: boolean }[];
  footer?: { text: string };
  timestamp?: string;
};

export type WebhookPayload = { content?: string; embeds?: WebhookEmbed[] };

/** Okie red, for embeds. */
export const OKIE_RED = 0xe30613;

/** Discord's limits, applied so one long product name can't get a whole post rejected. */
function clamp(text: string | undefined, max: number): string | undefined {
  if (text === undefined) return undefined;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function tidyEmbed(embed: WebhookEmbed): WebhookEmbed {
  return {
    ...embed,
    author: embed.author ? { name: clamp(embed.author.name, 256) ?? "" } : undefined,
    title: clamp(embed.title, 256),
    description: clamp(embed.description, 4096),
    fields: embed.fields?.slice(0, 25).map((field) => ({
      ...field,
      name: clamp(field.name, 256) ?? "",
      value: clamp(field.value, 1024) ?? "",
    })),
    footer: embed.footer ? { text: clamp(embed.footer.text, 2048) ?? "" } : undefined,
    // Only an https picture: Discord fetches it, and anything else is refused anyway.
    thumbnail: embed.thumbnail?.url.startsWith("https://") ? embed.thumbnail : undefined,
  };
}

export async function postWebhook(
  url: string | undefined,
  payload: WebhookPayload,
  label: string,
): Promise<boolean> {
  if (!url) return false;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        content: clamp(payload.content, 2000),
        embeds: payload.embeds?.slice(0, 10).map(tidyEmbed),
        allowed_mentions: { parse: [] },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`webhook returned ${response.status}`);
    return true;
  } catch (error) {
    console.error(`${label}: recorded but not announced`, error instanceof Error ? error.message : error);
    return false;
  }
}

/**
 * A link back to the site, for a DM or a post: AUTH_URL is the canonical origin in every
 * environment (https://okie-aco.com in production), so a local run links to localhost.
 */
export function siteUrl(path: string): string {
  const base = (process.env.AUTH_URL || "https://okie-aco.com").replace(/\/+$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}
