import Link from "next/link";
import { Chevron } from "@/components/ui/chevron";
import { SECTION_TITLE } from "@/components/ui/styles";
import type { Fix } from "@/lib/vault/fixes";

/** What's stopping a member's profiles from working, each with where to fix it. */
export function NeedsFixing({ fixes }: { fixes: Fix[] }) {
  return (
    <section>
      <h2 className={`${SECTION_TITLE} mb-2 min-h-9`}>Needs fixing</h2>
      <ul>
        {fixes.map((fix) => (
          <li key={fix.text}>
            <Link
              href={fix.href}
              className="-mx-3 flex min-h-11 items-center gap-3.5 rounded-control px-3 py-2 text-sm transition-colors hover:bg-[var(--color-surface)]"
            >
              <span className="min-w-0 flex-1 break-words">{fix.text}</span>
              <Chevron className="text-[var(--color-muted)]" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
