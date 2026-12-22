import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ClaimPayment } from "@/components/billing/claim-payment";
import { MemberHeader } from "@/components/member-header";
import { SiteChip } from "@/components/site-chip";
import { SiteFooter } from "@/components/site-shell";
import { Status } from "@/components/ui/status";
import { MEMBER_PAGE, PANEL, TABLE_HEAD } from "@/components/ui/styles";
import { getMemberCharge } from "@/db/queries/member";
import { count, plural } from "@/lib/format";
import { methodLabel } from "@/lib/billing/methods";
import { otherPayee, payHint } from "@/lib/billing/payees";
import { money } from "@/lib/money";
import { requireMember } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

const DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "America/Chicago",
};

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", DATE_FORMAT).format(date);
}

/**
 * One charge, in full — the page that settles a dispute months later.
 *
 * Every figure here is the SNAPSHOT taken when the bill was sent, not a recomputation.
 * `PasBillLine.feeCents` is a stored column rather than a join to `Item.currentFeeCents`,
 * so editing a fee in admin can never rewrite what someone was already charged. The
 * verbatim DM text is shown at the bottom for the same reason: it's the record, so the
 * website and Discord can't disagree.
 */
export default async function ChargePage({ params }: PageProps<"/dashboard/charges/[id]">) {
  const viewer = await requireMember();
  const { id } = await params;

  // Both predicates in one query. A charge belonging to someone else is indistinguishable
  // from one that doesn't exist -- 404, never 403.
  const charge = await getMemberCharge(viewer.discordUserId, id);
  if (!charge) notFound();

  // Someone other than the operator, when this charge is owed to them. The operator's own
  // charges are paid through the Discord channel linked from the dashboard, as always.
  const payee = otherPayee(charge.payeeId);

  return (
    <>
      <MemberHeader viewer={viewer} />

      <main className={MEMBER_PAGE}>
        {/* One charge, read top to bottom: kept to a readable width at the page’s left edge,
            under the logo, rather than stretched across all of it. */}
        <div className="max-w-4xl">
          <Link
            href="/dashboard"
            className="text-sm text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)]"
          >
            ← Dashboard
          </Link>

          <header className="mt-5 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white">{charge.dropLabel}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="text-sm text-[var(--color-muted)]">
                  {formatDate(charge.windowStart)}
                </p>
                {charge.sites.map(({ site, logo }) => (
                  <SiteChip key={site} site={site} logo={logo} />
                ))}
              </div>
            </div>
            {/* A dot and a word, as on the dashboard's list. mt-2 centres the 12px line on the
                title's first line. */}
            <Status
              tone={charge.paidAt ? "good" : charge.paidClaimedAt ? "warn" : "brand"}
              className="mt-2"
            >
              {charge.paidAt ? "Paid" : charge.paidClaimedAt ? "Sent" : "Unpaid"}
            </Status>
          </header>

          {/* Same treatment the two admin tables get: four columns with fixed numeric widths
              need about 30rem before anything is legible, which no phone has. Scrolling the
              table inside its own box beats reflowing an itemised bill into something whose
              figures no longer line up -- this is the page someone opens to check a total.
              The negative margin lets it scroll edge-to-edge instead of inside the gutter. */}
          <div className="-mx-5 mt-8 overflow-x-auto px-5">
            <table className="w-full min-w-[30rem] text-sm">
              <caption className="sr-only">Itemized fees for {charge.dropLabel}</caption>
              <thead>
                {/* Explicit widths on the numeric columns. Left to auto-layout they collapse
                    to their content and Qty ends up almost touching Fee. */}
                <tr className={`${TABLE_HEAD} border-b border-[var(--color-edge)] text-left`}>
                  <th scope="col" className="py-2">
                    Product
                  </th>
                  <th scope="col" className="w-20 py-2 pl-6 text-right">
                    Qty
                  </th>
                  <th scope="col" className="w-24 py-2 pl-6 text-right">
                    Fee
                  </th>
                  <th scope="col" className="w-28 py-2 pl-6 text-right">
                    Subtotal
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-edge)]">
                {charge.lines.map((line) => (
                  <tr key={line.id}>
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-3">
                        {line.imageUrl ? (
                          <Image
                            src={line.imageUrl}
                            alt=""
                            width={36}
                            height={36}
                            className="size-9 shrink-0 rounded-control border border-[var(--color-edge)] bg-white object-contain"
                          />
                        ) : (
                          <div
                            aria-hidden
                            className="size-9 shrink-0 rounded-control border border-[var(--color-edge)] bg-[var(--color-elevated)]"
                          />
                        )}
                        <span className="text-[var(--color-fg)]">{line.label}</span>
                      </div>
                    </td>
                    <td className="py-3 pl-6 text-right tabular-nums">{count(line.qty)}</td>
                    <td className="py-3 pl-6 text-right text-[var(--color-muted)] tabular-nums">
                      {money(line.feeCents)}
                    </td>
                    <td className="py-3 pl-6 text-right font-medium text-white tabular-nums">
                      {money(line.subtotalCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-[var(--color-edge)]">
                <tr>
                  <th scope="row" colSpan={3} className="py-2.5 text-right font-normal">
                    Subtotal
                  </th>
                  <td className="py-2.5 text-right tabular-nums">{money(charge.subtotalCents)}</td>
                </tr>
                {charge.discountCents > 0 && (
                  <tr className="text-[var(--color-brand)]">
                    {/* Just "Discount" -- naming the OG role or its rate would leak what the
                        perk is to anyone who screenshots a bill. The figure is still shown,
                        because it is what they were actually charged. */}
                    <th scope="row" colSpan={3} className="py-2.5 text-right font-normal">
                      Discount
                    </th>
                    <td className="py-2.5 text-right tabular-nums">
                      −{money(charge.discountCents)}
                    </td>
                  </tr>
                )}
                {charge.creditCents > 0 && (
                  <tr className="text-[var(--color-good)]">
                    <th scope="row" colSpan={3} className="py-2.5 text-right font-normal">
                      ACO credit
                    </th>
                    <td className="py-2.5 text-right tabular-nums">−{money(charge.creditCents)}</td>
                  </tr>
                )}
                <tr className="border-t border-[var(--color-edge)] text-lg font-bold text-white">
                  <th scope="row" colSpan={3} className="py-3 text-right">
                    Total
                  </th>
                  <td className="py-3 text-right tabular-nums">{money(charge.totalCents)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Before the claim form, because it answers the question the form assumes is
              settled: who the money goes to. Paying the operator for a charge that is Chess's
              is the mistake this exists to prevent. Hidden once settled -- nothing to send. */}
          {payee && !charge.paidAt && (
            <section className="mt-8 rounded-panel border border-[var(--color-brand)]/40 bg-[var(--color-brand)]/10 px-5 py-4">
              <h2 className="text-sm font-semibold text-white">Pay {payee.name}</h2>
              <p className="mt-1 text-sm text-[var(--color-muted)]">
                This charge is paid to {payee.name}, not to Okie ACO.
              </p>
              {payee.handles.length > 0 ? (
                <ul className="mt-3 space-y-1 text-sm">
                  {payee.handles.map((handle) => (
                    <li key={`${handle.method}:${handle.value}`} className="text-[var(--color-fg)]">
                      <span className="text-[var(--color-muted)]">
                        {methodLabel(handle.method)}
                      </span>{" "}
                      <span className="font-semibold text-white select-all">{handle.value}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-sm text-[var(--color-fg)]">{payHint(payee)}</p>
              )}
            </section>
          )}

          {/* Settled on arrival, with no payment behind it -- "Payment received" would be
              telling them money moved that never did. See PasBill.creditCents. */}
          {charge.creditCents > 0 && charge.totalCents === 0 ? (
            <div className="mt-6 rounded-panel border border-[var(--color-good)]/40 bg-[var(--color-good)]/10 px-5 py-4">
              <p className="text-sm font-semibold text-white">Covered by ACO credit</p>
              <p className="mt-1 text-xs text-[var(--color-muted)]">
                Your ACO credit paid this charge in full. Nothing to send.
              </p>
            </div>
          ) : (
            <ClaimPayment
              billId={charge.id}
              totalCents={charge.totalCents}
              paidCents={charge.paidCents}
              paidAt={charge.paidAt}
              claimedAt={charge.paidClaimedAt}
              claimedCents={charge.paidClaimedCents}
              claimedMethod={charge.paidClaimedMethod}
              claimedNote={charge.paidClaimedNote}
            />
          )}

          {charge.payments.length > 0 && (
            <section className="mt-10">
              <h2 className="text-sm font-semibold tracking-tight text-white">Payments</h2>
              <ul className={`${PANEL} mt-3 divide-y divide-[var(--color-edge)]`}>
                {charge.payments.map((payment) => (
                  <li key={payment.id} className="flex items-center justify-between px-4 py-3">
                    <span className="text-sm text-[var(--color-muted)]">
                      {formatDate(payment.recordedAt)}
                      {payment.method && ` · ${methodLabel(payment.method)}`}
                    </span>
                    <span className="text-sm font-medium text-white tabular-nums">
                      {money(payment.amountCents)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* The verbatim DM used to be pasted here. Removed -- the itemised table above
              already says everything it did. PasBill.dmText is still stored, so the exact
              message is available to the operator if a charge is ever disputed. */}

          <p className="mt-10 text-xs text-[var(--color-muted)]">
            {count(charge.lines.length)} {plural(charge.lines.length, "product")} on this charge.
            Something look wrong? Message Okie staff on Discord.
          </p>
        </div>
      </main>

      <SiteFooter />
    </>
  );
}
