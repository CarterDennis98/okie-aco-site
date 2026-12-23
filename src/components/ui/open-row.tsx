import Link from "next/link";
import type { ReactNode } from "react";
import { Chevron } from "@/components/ui/chevron";
import { LIST_ROW, LIST_ROW_OFF } from "@/components/ui/styles";

/**
 * One line of a list that opens something: its name, a line about it, and a chevron. The whole
 * row is the link or button, and anything in `end` that can be pressed sits above it.
 */
export function OpenRow({
  title,
  detail,
  end,
  href,
  onOpen,
}: {
  title: ReactNode;
  detail?: ReactNode;
  end?: ReactNode;
} & ({ href: string; onOpen?: undefined } | { href?: undefined; onOpen: () => void })) {
  const className =
    "block max-w-full text-left text-sm [overflow-wrap:anywhere] font-semibold text-white after:absolute after:inset-0";
  return (
    <li className={`${LIST_ROW} ${LIST_ROW_OFF} min-h-16 py-2`}>
      <div className="min-w-0 flex-1">
        {href !== undefined ? (
          <Link href={href} className={className}>
            {title}
          </Link>
        ) : (
          <button type="button" onClick={onOpen} className={className}>
            {title}
          </button>
        )}
        {detail && (
          <div className="flex flex-wrap gap-x-3.5 text-xs text-[var(--color-muted)]">{detail}</div>
        )}
      </div>
      {end && <div className="relative z-10 shrink-0">{end}</div>}
      <Chevron className="text-[var(--color-muted)]" />
    </li>
  );
}
