import type { ReactNode } from "react";

/**
 * Details as label and value, one to a line -- "Seller  chess" -- with the labels in a column of
 * their own, so a card's details read down rather than as one long run of "·". The text size is
 * the caller's (className). No "use client": pages render it directly.
 */
export function Facts({
  children,
  className = "text-xs",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <dl className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 ${className}`}>
      {children}
    </dl>
  );
}

export function Fact({
  label,
  children,
  warn = false,
}: {
  label: string;
  children: ReactNode;
  warn?: boolean;
}) {
  return (
    <>
      <dt className="text-[var(--color-muted)]">{label}</dt>
      <dd
        className={`min-w-0 break-words ${warn ? "text-[var(--color-warn)]" : "text-[var(--color-fg)]"}`}
      >
        {children}
      </dd>
    </>
  );
}
