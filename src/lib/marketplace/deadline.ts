/**
 * How long until a listing's deadline, as the pages say it: "in 50 min", "in 7h", "in 3 days".
 * Null once it has passed.
 *
 * The deadline is the seller's raffle's own: wins are claimed by it, and since claims carry it,
 * the buyer's fee is due by it too -- the seller still has to check out in time.
 */
export function timeUntil(deadline: Date, now: Date): string | null {
  const ms = deadline.getTime() - now.getTime();
  if (ms <= 0) return null;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `in ${Math.max(1, minutes)} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `in ${hours}h`;
  return `in ${Math.round(hours / 24)} days`;
}

/**
 * What's left, for the Marketplace card's live countdown: "2d 4h 10m", "14h 05m 09s", "4m 05s".
 * To the second under a day, so it visibly ticks; rounded down, so it reaches zero at the
 * deadline and not a second early. Null once it has passed.
 */
export function countdownText(ms: number): string | null {
  if (ms <= 0) return null;
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${two(minutes)}m ${two(seconds)}s`;
  return `${minutes}m ${two(seconds)}s`;
}
