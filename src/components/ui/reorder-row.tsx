"use client";

import type { ReactNode } from "react";
import { usePanelChanged } from "@/components/ui/side-panel";
import type { useReorder } from "@/components/ui/use-reorder";

/** 44px for a thumb, 32px from `sm` up. */
const BUTTON =
  "inline-flex size-11 items-center justify-center rounded-control text-sm text-[var(--color-muted)] transition-colors hover:text-white disabled:opacity-30 sm:size-8";

/** One row of a list being put in order: a handle to drag, what it is, and arrows. */
export function ReorderRow({
  reorder,
  id,
  index,
  last,
  name,
  onRemove,
  under,
  children,
}: {
  reorder: ReturnType<typeof useReorder>;
  id: string;
  index: number;
  last: boolean;
  /** What the arrows move, for a screen reader. */
  name: string;
  /** Takes it off the list. */
  onRemove?: () => void;
  /** Below the row, the width of the list. */
  under?: ReactNode;
  children: ReactNode;
}) {
  const { move, handle, row, dragging, over } = reorder;
  const changed = usePanelChanged();
  const go = (to: number) => {
    changed();
    move(index, to);
  };
  const { onDrop, ...drag } = row(id, index);

  return (
    <li
      {...drag}
      onDrop={(event) => {
        changed();
        onDrop(event);
      }}
      className={
        "border-b border-[var(--color-edge)] transition-colors " +
        (over === id && dragging !== id ? "bg-[var(--color-elevated)]" : "") +
        (dragging === id ? " opacity-50" : "")
      }
    >
      <div className="flex min-h-14 items-center gap-3">
        <span
          {...handle(id)}
          data-tip="Drag to reorder"
          aria-hidden
          className="hidden cursor-grab touch-none text-[var(--color-muted)] select-none hover:text-white sm:block"
        >
          ⠿
        </span>
        {children}
        <span className="-mr-2 flex shrink-0 items-center">
          <button
            type="button"
            onClick={() => go(index - 1)}
            disabled={index === 0}
            aria-label={`Move ${name} up`}
            className={BUTTON}
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => go(index + 1)}
            disabled={last}
            aria-label={`Move ${name} down`}
            className={BUTTON}
          >
            ↓
          </button>
          {onRemove && (
            <button
              type="button"
              onClick={() => {
                changed();
                onRemove();
              }}
              aria-label={`Remove ${name}`}
              className={BUTTON}
            >
              ✕
            </button>
          )}
        </span>
      </div>
      {under}
    </li>
  );
}
