import { useState } from "react";

export type SaveResult = { ok: true } | { ok: false; error: string };

/**
 * What a member has switched on -- products, or raffles -- by id.
 *
 * A switch moves on the press and saves after, and goes back with the reason if the save is
 * refused. It's locked while its own save is in flight, so two quick presses can't land out of
 * order, and the rest of the page isn't.
 */
export function usePicks<T>(initial: Record<string, T>) {
  const [picks, setPicks] = useState(initial);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});

  /** Null is off. */
  function put(ids: string[], pick: (id: string) => T | null) {
    setPicks((current) => {
      const copy = { ...current };
      for (const id of ids) {
        const next = pick(id);
        if (next) copy[id] = next;
        else delete copy[id];
      }
      return copy;
    });
    setErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([id]) => !ids.includes(id))),
    );
  }

  async function save(ids: string[], next: T | null, action: () => Promise<SaveResult>) {
    const before = picks;
    put(ids, () => next);
    setSaving((current) => new Set([...current, ...ids]));
    const result = await action().catch(() => ({
      ok: false as const,
      error: "That didn't save. Check your connection.",
    }));
    setSaving((current) => new Set([...current].filter((id) => !ids.includes(id))));
    if (result.ok) return;
    put(ids, (id) => before[id] ?? null);
    setErrors((current) => ({
      ...current,
      ...Object.fromEntries(ids.map((id) => [id, result.error])),
    }));
  }

  return { picks, saving, errors, put, save };
}
