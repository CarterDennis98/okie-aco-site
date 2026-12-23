"use client";

import { useState } from "react";
import { ReorderRow } from "@/components/ui/reorder-row";
import { PanelForm } from "@/components/ui/side-panel";
import { useReorder } from "@/components/ui/use-reorder";
import { saveSetOrder } from "@/lib/products/admin-actions";

/** One product line's sets, in page order. `title` is null where no set is in a line. */
export type LineSets = { title: string | null; sets: string[] };

/**
 * The order sets are listed in, line by line: a set moves among its own line's, and changes line
 * in the set form.
 */
export function SetArranger({ lines, onDone }: { lines: LineSets[]; onDone: () => void }) {
  const [order, setOrder] = useState(() => lines.map((line) => line.sets));

  async function save() {
    // The lines' lists one after another: what counts is each set's place in its own line.
    const names = order.flat();
    if (names.join("\n") === lines.flatMap((line) => line.sets).join("\n")) {
      return { ok: true as const };
    }
    return saveSetOrder({ names });
  }

  return (
    <PanelForm action={save} submit="Save order" onDone={onDone} onCancel={onDone}>
      {lines.map(({ title }, line) => (
        <div key={title ?? ""} className="mt-7 first:mt-0">
          {title && <h3 className="mb-1 text-base font-semibold text-white">{title}</h3>}
          <LineOrder
            names={order[line]}
            setNames={(update) =>
              setOrder((current) => current.map((sets, i) => (i === line ? update(sets) : sets)))
            }
          />
        </div>
      ))}
    </PanelForm>
  );
}

/** Its own drag and drop, so a set dragged over another line's list isn't taken there. */
function LineOrder({
  names,
  setNames,
}: {
  names: string[];
  setNames: (update: (names: string[]) => string[]) => void;
}) {
  const reorder = useReorder(setNames, names);
  return (
    <ol>
      {names.map((name, index) => (
        <ReorderRow
          key={name}
          reorder={reorder}
          id={name}
          index={index}
          last={index === names.length - 1}
          name={name}
        >
          <span className="min-w-0 flex-1 text-sm font-semibold break-words text-white">
            {name}
          </span>
        </ReorderRow>
      ))}
    </ol>
  );
}
