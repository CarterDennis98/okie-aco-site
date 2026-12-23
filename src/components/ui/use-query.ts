"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

/** What's being searched for, kept in the address (`?q=`) once the typing stops. */
export function useQuery(): [string, (query: string) => void] {
  const asked = useSearchParams().get("q") ?? "";
  const [query, setQuery] = useState(asked);
  useEffect(() => {
    // Not on every key: Safari refuses a page that changes its address too often.
    const timer = setTimeout(() => {
      const url = new URL(window.location.href);
      if ((url.searchParams.get("q") ?? "") === query) return;
      if (query) url.searchParams.set("q", query);
      else url.searchParams.delete("q");
      window.history.replaceState(null, "", url);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);
  return [query, setQuery];
}
