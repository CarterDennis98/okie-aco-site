"use client";

import { useState } from "react";
import { Field } from "@/components/ui/field";
import { ReorderRow } from "@/components/ui/reorder-row";
import { PanelForm, usePanelChanged } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE_SM } from "@/components/ui/styles";
import { useReorder } from "@/components/ui/use-reorder";
import type { ProductLine } from "@/db/queries/products";
import { saveProductLines } from "@/lib/products/admin-actions";
import { LINE_NAME_LIMIT, parseLineName, parseLogo } from "@/lib/products/product-input";

/**
 * The product lines -- Pokémon, Topps, One Piece -- each a name and a logo. Sets are listed line
 * by line, in this order, with their line's logo. Which line a set is in is the set form's;
 * removing a line removes no set, and lists its sets last.
 */

type Row = { key: string; id: string | null; name: string; logoUrl: string };

const rowsOf = (lines: ProductLine[]): Row[] =>
  lines.map(({ id, name, logoUrl }) => ({ key: id, id, name, logoUrl: logoUrl ?? "" }));
const shape = (rows: Row[]) =>
  JSON.stringify(rows.map((r) => [r.id, r.name.trim(), r.logoUrl.trim()]));

export function LineForm({ lines, onDone }: { lines: ProductLine[]; onDone: () => void }) {
  const [rows, setRows] = useState(() => rowsOf(lines));
  const reorder = useReorder(
    setRows,
    rows.map((r) => r.key),
  );

  const edit = (key: string, patch: Partial<Row>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function save() {
    for (const row of rows) {
      const name = parseLineName(row.name);
      if (!name.ok) return name;
      const logo = parseLogo(row.logoUrl, "product line");
      if (!logo.ok) return { ok: false as const, error: `${name.value}: ${logo.error}` };
    }
    if (shape(rows) === shape(rowsOf(lines))) return { ok: true as const };
    const kept = new Set(rows.map((r) => r.id));
    return saveProductLines({
      lines: rows.map(({ id, name, logoUrl }) => ({ id, name, logoUrl })),
      removed: lines.filter((line) => !kept.has(line.id)).map((line) => line.id),
    });
  }

  return (
    <PanelForm action={save} submit="Save changes" onDone={onDone} onCancel={onDone}>
      <ol>
        {rows.map((row, index) => (
          <ReorderRow
            key={row.key}
            reorder={reorder}
            id={row.key}
            index={index}
            last={index === rows.length - 1}
            name={row.name.trim() || "the new line"}
            onRemove={() => setRows((current) => current.filter((r) => r.key !== row.key))}
          >
            <div className="grid min-w-0 flex-1 gap-3 py-3 sm:grid-cols-2">
              <Field
                label="Name"
                maxLength={LINE_NAME_LIMIT}
                value={row.name}
                onChange={(event) => edit(row.key, { name: event.currentTarget.value })}
              />
              <Field
                label="Logo link (optional)"
                inputMode="url"
                value={row.logoUrl}
                onChange={(event) => edit(row.key, { logoUrl: event.currentTarget.value })}
              />
            </div>
          </ReorderRow>
        ))}
      </ol>
      <AddLine
        onAdd={() =>
          setRows((current) => [
            ...current,
            { key: crypto.randomUUID(), id: null, name: "", logoUrl: "" },
          ])
        }
      />
    </PanelForm>
  );
}

function AddLine({ onAdd }: { onAdd: () => void }) {
  const changed = usePanelChanged();
  return (
    <button
      type="button"
      onClick={() => {
        changed();
        onAdd();
      }}
      className={`${BUTTON_OUTLINE_SM} mt-4 min-h-11 sm:min-h-9`}
    >
      Add product line
    </button>
  );
}
