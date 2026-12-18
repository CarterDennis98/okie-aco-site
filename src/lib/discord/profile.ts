/**
 * Where to send someone who wants to reach another member on Discord.
 *
 * A site can't open a DM with someone: a DM's address is a channel id that only exists between
 * its two people, and nothing outside Discord can learn it. The closest a link gets is their
 * profile, opened in Discord (the app on a phone, the browser or the app on a computer), where
 * "Message" starts the DM. It works for anyone the viewer shares a server with -- every member
 * shares the Okie server -- unless that person has turned off DMs from server members.
 *
 * Pure, and free of server code: client and server components both build the link.
 */

/** A Discord id: a snowflake, digits only. */
const SNOWFLAKE = /^\d{15,25}$/;

/** Their profile in Discord, or null for anything that isn't a Discord id. */
export function discordProfileUrl(discordUserId: string): string | null {
  return SNOWFLAKE.test(discordUserId) ? `https://discord.com/users/${discordUserId}` : null;
}
