import { CheckoutsByProfile } from "@/components/checkouts-by-profile";
import { SiteLogo } from "@/components/site-logo";
import { Chevron } from "@/components/ui/chevron";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { SECTION_TITLE } from "@/components/ui/styles";
import type { DropGroup, MemberDropCheckouts } from "@/db/queries/drop-checkouts";
import { count, dropName, namesItsDate, plural, shortDate } from "@/lib/format";
import { resolveSiteLogo } from "@/lib/site-logo";

/**
 * What a full admin checked out in each drop, opening to the profiles it landed on. Their
 * profiles are never billed, so they have no charge pages to read it off.
 */
export function DropList({ data }: { data: MemberDropCheckouts }) {
  return (
    <section>
      <h2 className={`${SECTION_TITLE} mb-2 min-h-9`}>Drops</h2>
      <ShowMoreList
        rows={data.drops.map((drop) => (
          <Drop key={drop.runId ?? "unbilled"} drop={drop} />
        ))}
        first={6}
        step={10}
        label="Show more drops"
        end={
          // It's the oldest drop the cap takes rows from, so its count can be short.
          data.truncated && (
            <p className="mt-3 text-sm text-[var(--color-muted)]">
              The oldest drop may be missing checkouts.
            </p>
          )
        }
      />
    </section>
  );
}

function Drop({ drop }: { drop: DropGroup }) {
  const from = shortDate(drop.windowStart);
  const to = shortDate(drop.windowEnd);
  return (
    <li>
      {/* <details>, so opening one needs no JavaScript and the rows stay on the server. */}
      <details className="group">
        <summary className="-mx-3 flex min-h-16 cursor-pointer list-none items-center gap-3.5 rounded-control px-3 py-2 transition-colors hover:bg-[var(--color-surface)]">
          <span className="flex w-8 shrink-0 justify-center">
            {drop.site && (
              <SiteLogo site={drop.site} logo={resolveSiteLogo(drop.site)} height={24} />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-white">
              {dropName(drop.dropLabel)}
            </span>
            {!namesItsDate(drop.dropLabel) && (
              <span className="block text-xs text-[var(--color-muted)]">
                {/* The leftovers between drops can span weeks; a drop is one night. */}
                {drop.runId === null && from !== to ? `${from} to ${to}` : from}
              </span>
            )}
          </span>
          <span className="text-sm font-semibold text-white tabular-nums">
            {count(drop.unitCount)} {plural(drop.unitCount, "item")}
          </span>
          <Chevron className="text-[var(--color-muted)] transition-transform group-open:rotate-90" />
        </summary>
        <div className="pt-1 pb-4 pl-[2.875rem]">
          <CheckoutsByProfile profiles={drop.profiles} />
        </div>
      </details>
    </li>
  );
}
