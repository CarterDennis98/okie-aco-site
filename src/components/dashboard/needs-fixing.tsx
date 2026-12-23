import Link from "next/link";
import { Chevron } from "@/components/ui/chevron";
import { LIST, LIST_ROW, LIST_ROW_OFF, SECTION_TITLE } from "@/components/ui/styles";
import type { Fix } from "@/lib/vault/fixes";

/** What's stopping a member's profiles from working, each with where to fix it. */
export function NeedsFixing({ fixes }: { fixes: Fix[] }) {
  return (
    <section>
      <h2 className={`${SECTION_TITLE} min-h-9`}>Needs fixing</h2>
      <ul className={LIST}>
        {fixes.map((fix) => (
          <li key={fix.text}>
            <Link href={fix.href} className={`${LIST_ROW} ${LIST_ROW_OFF} min-h-12 py-2`}>
              <span className="min-w-0 flex-1 break-words">{fix.text}</span>
              <Chevron className="text-[var(--color-muted)]" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
