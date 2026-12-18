import Link from "next/link";
import { BandaiRequestForm } from "@/components/services/bandai-request-form";
import { GenRequestForm, type GenMailboxChoice } from "@/components/services/gen-request-form";
import { GenRequestList } from "@/components/services/gen-request-list";
import { PANEL, SECTION_BAR, SECTION_TITLE } from "@/components/ui/styles";
import type { GenRequestRow } from "@/db/queries/services";
import { BANDAI_GEN_NAME } from "@/lib/auth/staff";
import type { GenPrices, GenSpecialRule } from "@/lib/services/pricing";

/**
 * "Generation services" on the profiles page: the member's request forms -- the Services
 * team's, and peacemaker's Premium Bandai accounts -- and their requests. Whoever works the
 * queue also gets a line pointing at it, which lives on its own page.
 *
 * No "use client"; the form is the interactive part.
 */
export function GenerationServices({
  prices,
  specials,
  requests,
  mailboxes,
  staff,
}: {
  prices: GenPrices;
  specials: GenSpecialRule[];
  requests: GenRequestRow[];
  /** The member's saved app passwords: a request needs one of them, or a new one. */
  mailboxes: GenMailboxChoice[];
  /**
   * For whoever works the queue: what's waiting, and how to say who they are ("You're on the
   * Services team"). Null for everyone else.
   */
  staff: { open: number; mine: number; who: string } | null;
}) {
  return (
    <section id="generation-services" className="mt-12 scroll-mt-6">
      <h2 className={`${SECTION_TITLE} mb-2`}>
        <span aria-hidden className={SECTION_BAR} />
        Generation services
      </h2>
      <p className="mb-4 max-w-2xl text-sm text-[var(--color-muted)]">
        The team can make iCloud HMEs for you, create Target accounts on them (or on your own
        emails), and sign them up to the Pokémon Center newsletter. Pick what you need; you pay
        whoever on the team picks it up.
      </p>

      {staff && (
        <div className={`${PANEL} mb-4 flex flex-wrap items-center justify-between gap-3 px-5 py-3`}>
          <p className="text-sm text-[var(--color-muted)]">
            {staff.who}:{" "}
            <span className="font-semibold text-[var(--color-fg)] tabular-nums">{staff.open}</span>{" "}
            {staff.open === 1 ? "request" : "requests"} waiting to be claimed
            {staff.mine > 0 && (
              <>
                , <span className="font-semibold text-[var(--color-fg)] tabular-nums">{staff.mine}</span> of
                yours in progress
              </>
            )}
            .
          </p>
          <Link
            href="/dashboard/services"
            className="text-sm font-semibold text-white underline underline-offset-2 hover:text-[var(--color-fg)]"
          >
            Open the queue →
          </Link>
        </div>
      )}

      <GenRequestForm prices={prices} specials={specials} mailboxes={mailboxes} />

      <h3 id="premium-bandai" className="mt-8 scroll-mt-6 text-sm font-semibold text-white">
        Premium Bandai accounts
      </h3>
      <p className="mt-1 mb-3 max-w-2xl text-sm text-[var(--color-muted)]">
        {BANDAI_GEN_NAME} makes Premium Bandai accounts on email accounts he provides, so all you
        give is how many. For each one you get its Premium Bandai login and the login for its email
        account.
      </p>
      <BandaiRequestForm makerName={BANDAI_GEN_NAME} />

      {requests.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-2 text-sm font-semibold text-white">Your requests</h3>
          <GenRequestList rows={requests} viewpoint="member" empty="" />
        </div>
      )}
    </section>
  );
}
