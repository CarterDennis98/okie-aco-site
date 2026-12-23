"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useOptimistic, useRef, useTransition } from "react";
import { FIELD } from "@/components/ui/styles";

/**
 * Filters over a list the server reads. Each is in the address, and changing one reads the page
 * again. A list that's here already is filtered with useQuery instead.
 */

function useFilter(name: string) {
  const router = useRouter();
  const path = usePathname();
  const asked = useSearchParams().get(name) ?? "";
  const [, start] = useTransition();
  // What was just picked, until the page it asked for arrives.
  const [value, setValue] = useOptimistic(asked);
  const set = (next: string) => {
    const params = new URLSearchParams(window.location.search);
    if (next) params.set(name, next);
    else params.delete(name);
    // Another list, so back to the start of it.
    params.delete("show");
    start(() => {
      setValue(next);
      router.replace(params.size > 0 ? `${path}?${params}` : path, { scroll: false });
    });
  };
  return { asked, value, set };
}

/** `?q=`, once the typing stops. */
export function SearchFilter({ label, className }: { label: string; className: string }) {
  const { asked, set } = useFilter("q");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Leaving the page in the middle of it mustn't bring anyone back.
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <input
      type="search"
      aria-label={label}
      placeholder={label}
      autoComplete="off"
      defaultValue={asked}
      onChange={(event) => {
        const next = event.currentTarget.value.trim();
        clearTimeout(timer.current);
        timer.current = setTimeout(() => set(next), 300);
      }}
      className={`${FIELD} min-h-11 w-full sm:min-h-10 ${className}`}
    />
  );
}

export function SelectFilter({
  name,
  label,
  options,
}: {
  /** Its name in the address. */
  name: string;
  /** Only a screen reader hears it: the options say what they are. */
  label: string;
  /** The first is the default, and isn't put in the address: its value is "". */
  options: { value: string; label: string }[];
}) {
  const { value, set } = useFilter(name);
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => set(event.currentTarget.value)}
      className={`${FIELD} min-h-11 min-w-0 flex-1 sm:min-h-10 sm:max-w-64 sm:flex-none`}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
