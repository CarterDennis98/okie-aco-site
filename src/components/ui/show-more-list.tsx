"use client";

import { useState, type ReactNode } from "react";
import { BUTTON_OUTLINE_SM, LIST } from "@/components/ui/styles";

/**
 * A list that starts short, with a button for more. The rows are rendered by whoever passes
 * them, so a server page's stay on the server.
 */
export function ShowMoreList({
  rows,
  first,
  step,
  label,
  panel = false,
  head,
  beside,
  end,
}: {
  /** One <li> each, keyed. */
  rows: ReactNode[];
  /** How many to start with. */
  first: number;
  /** How many each press adds. */
  step: number;
  label: string;
  /** On a LIST: anywhere but in a side panel, which is one already. */
  panel?: boolean;
  /** The column labels of its LIST. */
  head?: ReactNode;
  /** Another control for the button's row. */
  beside?: ReactNode;
  /** Shown once every row is. */
  end?: ReactNode;
}) {
  const [shown, setShown] = useState(first);
  const more = shown < rows.length;
  const list = <ul>{rows.slice(0, shown)}</ul>;

  return (
    <>
      {panel || head ? (
        <div className={LIST}>
          {head}
          {list}
        </div>
      ) : (
        list
      )}
      {!more && end}
      {(more || beside) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
          {more && (
            <button
              type="button"
              onClick={() => setShown(shown + step)}
              className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
            >
              {label}
            </button>
          )}
          {beside}
        </div>
      )}
    </>
  );
}
