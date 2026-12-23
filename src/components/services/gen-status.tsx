import { Status } from "@/components/ui/status";
import type { Tone } from "@/components/ui/styles";
import type { GenStatus } from "@/generated/prisma/enums";

/**
 * A generation request's status, as a dot and a word. Said from where the reader stands: a
 * member waiting on the team reads "Waiting for the team"; the team, looking at the same row,
 * reads "Needs claiming".
 *
 * No "use client": the pages render it directly.
 */

export type GenViewpoint = "member" | "staff";

const WORDS: Record<GenViewpoint, Record<GenStatus, string>> = {
  member: {
    OPEN: "Waiting for the team",
    CLAIMED: "Payment needed",
    PAID: "In progress",
    COMPLETED: "Done",
    CANCELLED: "Cancelled",
  },
  staff: {
    OPEN: "Needs claiming",
    CLAIMED: "Waiting on payment",
    PAID: "In progress",
    COMPLETED: "Done",
    CANCELLED: "Cancelled",
  },
};

const TONES: Record<GenViewpoint, Record<GenStatus, Tone>> = {
  member: { OPEN: "neutral", CLAIMED: "warn", PAID: "brand", COMPLETED: "good", CANCELLED: "neutral" },
  staff: { OPEN: "warn", CLAIMED: "neutral", PAID: "brand", COMPLETED: "good", CANCELLED: "neutral" },
};

/** Whether the request is waiting on whoever is reading: a member to pay, the team to claim. */
export function genNeedsReader(status: GenStatus, viewpoint: GenViewpoint): boolean {
  return TONES[viewpoint][status] === "warn";
}

export function genStatusWord(status: GenStatus, viewpoint: GenViewpoint): string {
  return WORDS[viewpoint][status];
}

export function GenStatusBadge({
  status,
  viewpoint,
  className,
}: {
  status: GenStatus;
  viewpoint: GenViewpoint;
  className?: string;
}) {
  return (
    <Status tone={TONES[viewpoint][status]} className={className}>
      {WORDS[viewpoint][status]}
    </Status>
  );
}
