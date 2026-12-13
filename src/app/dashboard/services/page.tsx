import Link from "next/link";
import { GenPricingEditor } from "@/components/services/gen-pricing-editor";
import { GenRequestList } from "@/components/services/gen-request-list";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { StaffPaymentForm } from "@/components/staff/staff-payment-form";
import { COUNT_NEUTRAL, COUNT_WARN, PAGE_TITLE, PAGE_WIDTH, SECTION_BAR, SECTION_TITLE } from "@/components/ui/styles";
import { getGenPricing, getGenQueue, getGenSpecials } from "@/db/queries/services";
import { getStaffPayment } from "@/db/queries/staff";
import { requireServices } from "@/lib/auth/guard";
import { hasConfirmedPaymentInfo, STAFF_PAYMENT_MISSING } from "@/lib/staff/payment";

// Members' requests and the team's payment info. Never cached.
export const dynamic = "force-dynamic";

/**
 * The Services team's queue: requests waiting to be claimed, the ones in progress, the recently
 * closed, and the prices and specials members are quoted.
 *
 * Services role (or a full admin) only -- a 404 for anyone else, including peace, who sees the
 * #aco-notifications posts that link here and doesn't need the page.
 */
export default async function ServicesPage() {
  const viewer = await requireServices();
  const [queue, prices, specials, payment] = await Promise.all([
    getGenQueue(viewer.discordUserId),
    getGenPricing(),
    getGenSpecials(false),
    getStaffPayment(viewer.discordUserId),
  ]);

  // A claim DMs the member how to pay whoever claimed it: nothing to send, no claiming.
  const blockedReason = hasConfirmedPaymentInfo(payment) ? null : STAFF_PAYMENT_MISSING;

  return (
    <>
      <SiteHeader signedIn />

      <main className={`mx-auto ${PAGE_WIDTH} px-5 py-10 sm:py-14`}>
        <Link
          href="/dashboard"
          className="text-sm text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)]"
        >
          ← Dashboard
        </Link>

        <h1 className={`${PAGE_TITLE} mt-5`}>Generation services</h1>
        <p className="mt-3 max-w-2xl text-[var(--color-muted)]">
          Claim a request and the Okie bot DMs the member that it&rsquo;s yours and how to pay you.
          Mark it paid once the money arrives, hand back the work on the request&rsquo;s page, then
          close it — the member is DMed to come and collect.
        </p>

        <div className="mt-6">
          <StaffPaymentForm initial={payment} />
        </div>

        <section className="mt-10">
          <h2 className={`${SECTION_TITLE} mb-3`}>
            <span aria-hidden className={SECTION_BAR} />
            Waiting to be claimed
            {queue.open.length > 0 && <span className={COUNT_WARN}>{queue.open.length}</span>}
          </h2>
          <GenRequestList
            rows={queue.open}
            viewpoint="staff"
            empty="Nothing waiting. New requests are posted in #aco-notifications too."
            claim={{ blockedReason }}
          />
        </section>

        <section className="mt-10">
          <h2 className={`${SECTION_TITLE} mb-3`}>
            <span aria-hidden className={SECTION_BAR} />
            In progress
            {queue.active.length > 0 && <span className={COUNT_NEUTRAL}>{queue.active.length}</span>}
          </h2>
          <GenRequestList rows={queue.active} viewpoint="staff" empty="Nobody is working on anything." />
        </section>

        <section className="mt-10">
          <h2 className={`${SECTION_TITLE} mb-3`}>
            <span aria-hidden className={SECTION_BAR} />
            Prices and specials
          </h2>
          <GenPricingEditor prices={prices} specials={specials} />
        </section>

        <section className="mt-10">
          <h2 className={`${SECTION_TITLE} mb-3`}>
            <span aria-hidden className={SECTION_BAR} />
            Recently closed
          </h2>
          <GenRequestList rows={queue.closed} viewpoint="staff" empty="Nothing closed yet." />
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
