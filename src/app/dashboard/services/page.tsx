import Link from "next/link";
import { GenPricingEditor } from "@/components/services/gen-pricing-editor";
import { GenRequestList } from "@/components/services/gen-request-list";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { StaffPaymentForm } from "@/components/staff/staff-payment-form";
import { COUNT_NEUTRAL, COUNT_WARN, PAGE_TITLE, PAGE_WIDTH, SECTION_BAR, SECTION_TITLE } from "@/components/ui/styles";
import { getGenPricing, getGenQueue, getGenSpecials, type GenQueue } from "@/db/queries/services";
import { getStaffPayment } from "@/db/queries/staff";
import { requireGenWorker } from "@/lib/auth/guard";
import { BANDAI_GEN_NAME, genKindsOf, mayClaimKind } from "@/lib/auth/staff";
import { hasConfirmedPaymentInfo, STAFF_PAYMENT_MISSING } from "@/lib/staff/payment";

// Members' requests and the team's payment info. Never cached.
export const dynamic = "force-dynamic";

/**
 * The generation queue: requests waiting to be claimed, the ones in progress, the recently
 * closed, and -- for the Services team -- the prices and specials members are quoted.
 *
 * Each person sees the kinds they work (auth/staff.ts genKindsOf): the Services team its HMEs,
 * Target accounts and Pokémon Center sign-ups; peacemaker the Premium Bandai requests, and
 * nothing else; a full admin both, though only peacemaker claims a Bandai one. A 404 for
 * everyone else.
 */
export default async function ServicesPage() {
  const viewer = await requireGenWorker();
  const kinds = genKindsOf(viewer);
  const services = kinds.includes("SERVICES");
  const bandai = kinds.includes("BANDAI");
  const [queue, bandaiQueue, prices, specials, payment] = await Promise.all([
    services ? getGenQueue(viewer.discordUserId, "SERVICES") : null,
    bandai ? getGenQueue(viewer.discordUserId, "BANDAI") : null,
    services ? getGenPricing() : null,
    services ? getGenSpecials(false) : null,
    getStaffPayment(viewer.discordUserId),
  ]);

  // A claim DMs the member how to pay whoever claimed it: nothing to send, no claiming.
  const blockedReason = hasConfirmedPaymentInfo(payment) ? null : STAFF_PAYMENT_MISSING;
  const claimsBandai = mayClaimKind(viewer, "BANDAI");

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

        <h1 className={`${PAGE_TITLE} mt-5`}>{services ? "Generation services" : "Premium Bandai accounts"}</h1>
        {services ? (
          <p className="mt-3 max-w-2xl text-[var(--color-muted)]">
            Claim a request and the Okie bot DMs the member that it&rsquo;s yours and how to pay you.
            Mark it paid once the money arrives, hand back the work on the request&rsquo;s page, then
            close it — the member is DMed to come and collect.
          </p>
        ) : (
          <p className="mt-3 max-w-2xl text-[var(--color-muted)]">
            Members ask for Premium Bandai accounts here, and the Okie bot DMs you each new request.
            Claim one and the member is DMed that it&rsquo;s yours and how to pay you. Mark it paid
            once the money arrives, paste the email accounts and Bandai logins on the request&rsquo;s
            page, then close it — the member is DMed to come and collect.
          </p>
        )}

        {(services || claimsBandai) && (
          <div className="mt-6">
            <StaffPaymentForm initial={payment} />
          </div>
        )}

        {queue && (
          <>
            <QueueSection title="Waiting to be claimed" count={queue.open.length} tone="warn">
              <GenRequestList
                rows={queue.open}
                viewpoint="staff"
                empty="Nothing waiting. New requests are posted in #aco-notifications too."
                claim={{ blockedReason }}
              />
            </QueueSection>
            <QueueSection title="In progress" count={queue.active.length}>
              <GenRequestList rows={queue.active} viewpoint="staff" empty="Nobody is working on anything." />
            </QueueSection>
            {prices && specials && (
              <QueueSection title="Prices and specials">
                <GenPricingEditor prices={prices} specials={specials} />
              </QueueSection>
            )}
            <QueueSection title="Recently closed">
              <GenRequestList rows={queue.closed} viewpoint="staff" empty="Nothing closed yet." />
            </QueueSection>
          </>
        )}

        {bandaiQueue && (
          <BandaiQueue
            queue={bandaiQueue}
            // Beside the Services queue -- a full admin's page -- it's a part of the page, with
            // a word on whose it is; on peacemaker's own, it's the page.
            within={services}
            claim={claimsBandai ? { blockedReason } : undefined}
          />
        )}
      </main>

      <SiteFooter />
    </>
  );
}

function QueueSection({
  title,
  count,
  tone = "neutral",
  children,
}: {
  title: string;
  count?: number;
  tone?: "warn" | "neutral";
  children: React.ReactNode;
}) {
  return (
    <section className="mt-10">
      <h2 className={`${SECTION_TITLE} mb-3`}>
        <span aria-hidden className={SECTION_BAR} />
        {title}
        {!!count && <span className={tone === "warn" ? COUNT_WARN : COUNT_NEUTRAL}>{count}</span>}
      </h2>
      {children}
    </section>
  );
}

function BandaiQueue({
  queue,
  within,
  claim,
}: {
  queue: GenQueue;
  within: boolean;
  claim: { blockedReason: string | null } | undefined;
}) {
  const lists = (
    <>
      <QueueSection
        title={within ? "Premium Bandai: waiting to be claimed" : "Waiting to be claimed"}
        count={queue.open.length}
        tone={claim ? "warn" : "neutral"}
      >
        <GenRequestList
          rows={queue.open}
          viewpoint="staff"
          empty={within ? "No Bandai requests waiting." : "Nothing waiting. You're DMed each new request."}
          claim={claim}
        />
      </QueueSection>
      <QueueSection title={within ? "Premium Bandai: in progress" : "In progress"} count={queue.active.length}>
        <GenRequestList rows={queue.active} viewpoint="staff" empty="Nothing in progress." />
      </QueueSection>
      <QueueSection title={within ? "Premium Bandai: recently closed" : "Recently closed"}>
        <GenRequestList rows={queue.closed} viewpoint="staff" empty="Nothing closed yet." />
      </QueueSection>
    </>
  );
  if (!within) return lists;
  return (
    <div className="mt-14 border-t border-[var(--color-edge)] pt-4">
      <p className="max-w-2xl text-sm text-[var(--color-muted)]">
        Premium Bandai accounts are {BANDAI_GEN_NAME}&rsquo;s: only he claims them. You can open
        any of them, and cancel one nobody has claimed.
      </p>
      {lists}
    </div>
  );
}
