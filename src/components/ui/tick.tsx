"use client";

import type { ReactNode } from "react";

/**
 * A row's checkbox, or the one that ticks every row. Its own 44px above the row's link, so
 * ticking never opens the row.
 */
export function Tick({
  label,
  checked,
  some = false,
  disabled = false,
  onChange,
  children,
}: {
  /** What ticking it picks, to a screen reader. */
  label: string;
  checked: boolean;
  /** Some of the rows are ticked, and not all. */
  some?: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  /** Words beside it. */
  children?: ReactNode;
}) {
  return (
    <label
      className={
        "relative z-10 -m-3.5 flex h-11 shrink-0 cursor-pointer items-center gap-3 has-disabled:cursor-not-allowed " +
        (children ? "px-3.5" : "w-11 justify-center")
      }
    >
      <input
        type="checkbox"
        aria-label={label}
        disabled={disabled}
        checked={checked}
        ref={(box) => {
          if (box) box.indeterminate = some;
        }}
        onChange={(event) => onChange(event.currentTarget.checked)}
        className="size-4 accent-[var(--color-brand)] disabled:opacity-40"
      />
      {children}
    </label>
  );
}
