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
