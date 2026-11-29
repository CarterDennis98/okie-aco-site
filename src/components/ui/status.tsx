import type { ReactNode } from "react";
import { DOT, STATUS, STATUS_DOT, STATUS_TEXT, type Tone } from "@/components/ui/styles";

/**
 * A status as a coloured dot and a readable word: "● Paid", "● No app password".
 *
 * Not a pill. On the profile list a retailer filter, a warning and a row action used to be
 * three small pills that did three different jobs; a status now has its own shape, and the
 * word means the colour is never the only signal.
 *
 * No "use client", so server pages render it directly.
 */
export function Status({
  tone,
  children,
  title,
  className = "",
}: {
  tone: Tone;
  children: ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <span title={title} className={`${STATUS} ${STATUS_TEXT[tone]} ${className}`}>
      <StatusDot tone={tone} />
      {children}
    </span>
  );
}

/** The dot alone, for a status whose word is rendered by something else (a button's label). */
export function StatusDot({ tone }: { tone: Tone }) {
  return <span aria-hidden className={`${DOT} ${STATUS_DOT[tone]}`} />;
}

/**
 * A dot before 12px text that may wrap -- a warning sentence, a list of names. Held level with
 * the FIRST line (16px tall) rather than centred on the whole block, where <Status> would let
 * it drift between the lines once the text wraps. Put it first in a flex row.
 */
export function LeadDot({ tone }: { tone: Tone }) {
  return (
    <span aria-hidden className="flex h-4 shrink-0 items-center">
      <span className={`${DOT} ${STATUS_DOT[tone]}`} />
    </span>
  );
}
