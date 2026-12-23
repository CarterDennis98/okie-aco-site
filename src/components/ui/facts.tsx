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
    <dl
      className={`grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-0.5 ${className}`}
    >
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

/** A few details across the top of a panel, each under its label. An empty one is left out. */
export function PanelFacts({ facts }: { facts: Record<string, ReactNode> }) {
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
      {Object.entries(facts).map(
        ([label, value]) =>
          value !== null &&
          value !== undefined && (
            <div key={label}>
              <dt className="text-xs text-[var(--color-muted)]">{label}</dt>
              <dd className="mt-0.5 text-white tabular-nums">{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}
