import type { Tone } from "@/components/ui/styles";
import { relativeTime } from "@/lib/format";
import type { FailureFlag, FailureRisk } from "@/lib/vault/failure-flags";

/**
 * How a failed-checkout flag looks, wherever a profile is listed: the profile list, the Flagged
 * tab, the dashboard. One place, so orange and red mean the same thing on every page.
 *
 * Orange for a profile that has failed; red once it has failed three times without being
 * changed. A status, so a dot and a word rather than a pill (components/ui/styles.ts): render
 * <StatusDot tone={FAILURE_TONE[risk]} /> first inside the chip. At high risk the dot is red and
 * the word is white and heavier -- red as text is too dark to read at this size (globals.css).
 *
 * No "use client" here on purpose: the dashboard is a server component, and a constant
 * imported from a client module reaches a server component as a reference, not as its value.
 * The chip that explains itself on tap is failure-flag.tsx.
 */

export const FAILURE_CHIP: Record<FailureRisk, string> = {
  flagged: "inline-flex min-h-6 items-center gap-1.5 text-xs font-medium text-[var(--color-risk)]",
  high: "inline-flex min-h-6 items-center gap-1.5 text-xs font-semibold text-white",
};

/** The dot's colour for each risk -- see FAILURE_CHIP. */
export const FAILURE_TONE: Record<FailureRisk, Tone> = {
  flagged: "risk",
  high: "brand",
};

/**
 * A bar down the row's leading edge. An inset shadow rather than a border, so a flagged row
 * lines up with its neighbours to the pixel.
 */
export const FAILURE_ROW_ACCENT: Record<FailureRisk, string> = {
  flagged: "shadow-[inset_3px_0_0_var(--color-risk)]",
  high: "shadow-[inset_3px_0_0_var(--color-brand)]",
};

/** What happened, and what to do about it: a sentence a member can act on. */
export function failureDetail(flag: FailureFlag, now?: Date): string {
  const when = relativeTime(flag.lastAt, now);
  const why = flag.lastReason ? `: ${flag.lastReason}` : "";
  const what = flag.lastProduct ? ` (${flag.lastProduct})` : "";
  const fix = "Check its card, billing address and login, then save — saving a change clears this.";
  if (flag.risk === "high") {
    return `${flag.count} failed checkouts since this profile was last changed, the latest ${when}${why}${what}. ${fix}`;
  }
  return flag.count === 1
    ? `A checkout failed ${when}${why}${what}. ${fix}`
    : `${flag.count} checkouts failed since it was last changed, the latest ${when}${why}${what}. ${fix}`;
}
