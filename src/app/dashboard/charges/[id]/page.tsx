import Link from "next/link";
import { notFound } from "next/navigation";
import { ChargePayment } from "@/components/billing/charge-payment";
import { MemberHeader } from "@/components/member-header";
import { ProductImage } from "@/components/products/product-image";
import { SiteLogo } from "@/components/site-logo";
import { SiteFooter } from "@/components/site-shell";
import { LIST, LIST_ROW, MEMBER_PAGE, PAGE_TITLE } from "@/components/ui/styles";
import { getMemberCharge, type MemberChargeDetail } from "@/db/queries/member";
import { requireMember } from "@/lib/auth/guard";
import { chargeSum, leftCents, paidStatus } from "@/lib/billing/balance";
import { count, dropName } from "@/lib/format";
import { money } from "@/lib/money";

export const dynamic = "force-dynamic";

/**
 * One charge: what it was for, and paying it. The page that settles a dispute months later.
 *
 * Every figure here is the SNAPSHOT taken when the bill was sent, not a recomputation.
 * `PasBillLine.feeCents` is a stored column rather than a join to `Item.currentFeeCents`,
 * so editing a fee in admin can never rewrite what someone was already charged.
 */
export default async function ChargePage({ params }: PageProps<"/dashboard/charges/[id]">) {
  const viewer = await requireMember();
  const { id } = await params;

  // Both predicates in one query. A charge belonging to someone else is indistinguishable
  // from one that doesn't exist -- 404, never 403.
  const charge = await getMemberCharge(viewer.discordUserId, id);
  if (!charge) notFound();

  const unpaid = leftCents(charge) > 0;

  return (
    <>
      <MemberHeader viewer={viewer} />

      <main className={MEMBER_PAGE}>
        <Link
          href="/dashboard"
          className="-my-3 inline-block py-3 text-sm text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)]"
        >
          ← Dashboard
        </Link>

        <div
          className={`mt-5 grid gap-x-12 gap-y-7 lg:gap-y-4 ${
            // What it was for on the left, paying it on the right. On a phone, paying comes first.
            unpaid ? "lg:grid-cols-[minmax(0,1fr)_24rem] lg:grid-rows-[auto_1fr]" : ""
          }`}
        >
          <header>
            <h1 className={`${PAGE_TITLE} flex flex-wrap items-center gap-x-3.5 gap-y-2`}>
              {charge.sites.map(({ site, logo }) => (
                <SiteLogo key={site} site={site} logo={logo} height={32} />
              ))}
              {dropName(charge.dropLabel)}
            </h1>
            {charge.paidAt && (
              <p className="mt-2 text-sm text-[var(--color-muted)]">{paidStatus(charge)}</p>
            )}
          </header>
          {unpaid && <ChargePayment charge={charge} />}
          <Lines charge={charge} />
        </div>
      </main>

      <SiteFooter />
    </>
  );
}

/** Each product's fee, and what they come to. */
function Lines({ charge }: { charge: MemberChargeDetail }) {
  const sum = chargeSum(charge);
  return (
    <section aria-label="Fees">
      <div className={LIST}>
        <ul>
          {charge.lines.map((line) => (
            <li key={line.id} className={`${LIST_ROW} py-3`}>
              <ProductImage src={line.imageUrl} size="size-12" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold break-words text-white">{line.label}</span>
                <span className="block text-[var(--color-muted)]">
                  {count(line.qty)} at {money(line.feeCents)}
                </span>
              </span>
              <span className="font-semibold text-white tabular-nums">
                {money(line.subtotalCents)}
              </span>
            </li>
          ))}
        </ul>
        {sum.length > 0 && (
          <dl className="mx-5 space-y-1.5 border-t border-[var(--color-edge)] py-4 text-sm sm:mx-4">
            {sum.map((row) => (
              <div
                key={row.key}
                className={`flex justify-between gap-4 ${row.strong ? "text-lg font-bold text-white" : ""}`}
              >
                <dt>{row.label}</dt>
                <dd className="tabular-nums">
                  {row.cents < 0 && "−"}
                  {money(Math.abs(row.cents))}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
}
