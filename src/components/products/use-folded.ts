import { useMemo, useSyncExternalStore } from "react";

/** The sets a member has folded away on a retailer's list: this browser's own, in localStorage. */
function foldedStore(key: string) {
  const listeners = new Set<() => void>();
  /** This page's copy: what storage held when first read, then every change made here. */
  let folded: string | null = null;

  const snapshot = (): string => {
    if (folded === null) {
      try {
        folded = window.localStorage.getItem(key) ?? "[]";
      } catch {
        // Storage blocked (a private window, say): folding still works, for this visit.
        folded = "[]";
      }
    }
    return folded;
  };

  const save = (names: string[]) => {
    folded = JSON.stringify(names);
    try {
      window.localStorage.setItem(key, folded);
    } catch {
      // Kept for this visit only.
    }
    for (const listener of listeners) listener();
  };

  const subscribe = (listener: () => void) => {
    // Another tab folding one is picked up too.
    const fromStorage = (event: StorageEvent) => {
      if (event.key !== key) return;
      folded = null;
      listener();
    };
    listeners.add(listener);
    window.addEventListener("storage", fromStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", fromStorage);
    };
  };

  return { snapshot, save, subscribe };
}

const stores = new Map<string, ReturnType<typeof foldedStore>>();
function storeFor(site: string) {
  // Target's keeps the name it had before the other retailers' lists could be folded.
  const key = `okie:products:folded-sets${site === "target" ? "" : `:${site}`}`;
  const store = stores.get(key) ?? foldedStore(key);
  stores.set(key, store);
  return store;
}

/**
 * What's folded, and a way to change it. Read through useSyncExternalStore so the server -- which
 * can't see this browser's storage -- and the first render agree on "nothing folded", and the
 * browser's own choice follows straight after.
 */
export function useFolded(site: string): [Set<string>, (names: string[]) => void] {
  const store = storeFor(site);
  const raw = useSyncExternalStore(store.subscribe, store.snapshot, () => "[]");
  const folded = useMemo(() => {
    try {
      const names: unknown = JSON.parse(raw);
      return new Set(Array.isArray(names) ? names.filter((n) => typeof n === "string") : []);
    } catch {
      return new Set<string>();
    }
  }, [raw]);
  return [folded, store.save];
}
