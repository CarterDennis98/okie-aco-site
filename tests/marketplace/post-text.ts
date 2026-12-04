import type { WebhookPayload } from "@/lib/discord/webhook";

/**
 * A webhook post's words -- its text and every embed's -- as one string, for a test to look for
 * words in. The #marketplace posts are embeds, so their text is empty.
 */
export function postText(payload: WebhookPayload): string {
  return [
    payload.content,
    ...(payload.embeds ?? []).flatMap((embed) => [
      embed.author?.name,
      embed.title,
      embed.description,
      ...(embed.fields ?? []).flatMap((field) => [field.name, field.value]),
      embed.footer?.text,
    ]),
  ]
    .filter((part): part is string => Boolean(part))
    .join("\n");
}
