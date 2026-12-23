/** A deadline this close is shown as a warning. */
export const DEADLINE_SOON_MS = 3_600_000;

/**
 * What's left until a listing's deadline: "39m", "14h", "1d 13h". Rounded down, so it never
 * promises time there isn't. Null once it has passed.
 *
 * The deadline is the seller's raffle's own: wins are claimed by it, and since claims carry it,
 * the buyer's fee is due by it too -- the seller still has to check out in time.
 */
export function timeLeft(deadline: Date, now: Date): string | null {
  const ms = deadline.getTime() - now.getTime();
  if (ms <= 0) return null;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** In its last hour, or past. */
export function isDue(deadline: Date, now: Date): boolean {
  return deadline.getTime() - now.getTime() < DEADLINE_SOON_MS;
}
