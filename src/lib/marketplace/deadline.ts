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
