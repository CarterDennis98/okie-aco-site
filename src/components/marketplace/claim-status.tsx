import { Status } from "@/components/ui/status";
import type { Tone } from "@/components/ui/styles";
import type { ClaimStatus } from "@/generated/prisma/enums";

/**
 * A Marketplace claim's status as a dot and a word, the same for buyer and seller: where the
 * order is. Whether the fee is paid is said beside it, separately -- it's a different question.
 *
 * No "use client": pages render it directly.
 */

const WORDS: Record<ClaimStatus, string> = {
  CLAIMED: "Waiting to be ordered",
  ORDERED: "Ordered",
  SHIPPED: "Shipped",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

const TONES: Record<ClaimStatus, Tone> = {
  CLAIMED: "warn",
  ORDERED: "brand",
  SHIPPED: "brand",
  DELIVERED: "good",
  CANCELLED: "neutral",
};

export function claimStatusWord(status: ClaimStatus): string {
  return WORDS[status];
}

export function ClaimStatusBadge({ status, className }: { status: ClaimStatus; className?: string }) {
  return (
    <Status tone={TONES[status]} className={className}>
      {WORDS[status]}
    </Status>
  );
}

/**
 * Unpaid, then "sent" once the buyer presses Mark paid, then paid once the seller says it
 * arrived -- the same words and tones as a PAS charge's Unpaid, Sent and Paid.
 */
export function FeeBadge({ paid, sent = false, className }: { paid: boolean; sent?: boolean; className?: string }) {
  const [tone, word]: [Tone, string] = paid ? ["good", "Fee paid"] : sent ? ["warn", "Fee sent"] : ["brand", "Fee unpaid"];
  return (
    <Status tone={tone} className={className}>
      {word}
    </Status>
  );
}
