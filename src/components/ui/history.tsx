import type { ReactNode } from "react";
import { Chevron } from "@/components/ui/chevron";

/** Something below the rest of a page that opens in place. <details>, so it needs no JavaScript. */
export function Disclosure({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group mt-10">
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 text-xl font-bold tracking-tight text-white [&::-webkit-details-marker]:hidden">
        {title}
        <Chevron className="text-[var(--color-muted)] transition-transform group-open:rotate-90" />
      </summary>
      {children}
    </details>
  );
}

const WHEN = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Chicago",
});

/** What happened to a claim or a request: a row each, with its time. */
export function History({ rows }: { rows: { at: Date; what: ReactNode }[] }) {
  return (
    <Disclosure title="History">
      <ol className="text-sm">
        {rows.map((row, index) => (
          <li
            key={index}
            className="flex flex-wrap gap-x-6 gap-y-0.5 border-b border-[var(--color-edge)] py-2.5"
          >
            <span className="w-32 shrink-0 text-[var(--color-muted)]">{WHEN.format(row.at)}</span>
            {row.what}
          </li>
        ))}
      </ol>
    </Disclosure>
  );
}
