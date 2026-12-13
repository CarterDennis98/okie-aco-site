import Link from "next/link";
import { AdminNav } from "@/components/admin-nav";
import { AcoCredit } from "@/components/billing/aco-credit";
import { AdHocFee } from "@/components/billing/ad-hoc-fee";
import { ChargeRow } from "@/components/billing/charge-row";
import { FeeSection } from "@/components/billing/fee-section";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import {
  BUTTON_OUTLINE,
  BUTTON_OUTLINE_SM,
  BUTTON_QUIET,
  COUNT_WARN,
  FIELD,
  FILTER,
  FILTER_GROUP,
  FILTER_OFF,
  FILTER_ON,
  LABEL,
  PANEL,
  TABLE_HEAD,
  WIDE_PAGE,
} from "@/components/ui/styles";
import {
  PAGE_SIZE,
  getAdminChargeTotals,
  getAdminCharges,
  getChargePayees,
  getDropDates,
  type ChargeFilter,
} from "@/db/queries/admin-charges";
import { getAdHocSites } from "@/db/queries/ad-hoc";
import { getAdminFees } from "@/db/queries/fees";
import { getAcoCreditHolders, getCreditMemberOptions } from "@/db/queries/aco-credit";
import { getPendingChangeCount } from "@/db/queries/admin-vault";
import { ALL_SITES, operatorId, vaultScopeFor } from "@/lib/auth/admin-scope";
import { chargeScopeOf, requireAnyAdmin } from "@/lib/auth/guard";
import { payeeForSite, payeeLabel } from "@/lib/billing/payees";
import { count, plural } from "@/lib/format";
import { money } from "@/lib/money";

/**
 * Charges, and the queue of payments waiting to be confirmed.
 *
 * `requireAnyAdmin()` is called here, in the page, not in a layout: a layout doesn't
 * re-render on client navigation and doesn't wrap Server Actions. It 404s rather than
 * 403s, so a non-admin can't tell this route exists.
 *
 * SCOPED BY WHO IS OWED. A runner sees only the charges owed to them -- Chess, his
 * Crunchyroll fees -- with no way to widen it: the payee comes from the guard, never the
 * URL. A full admin sees everyone's, and can narrow to one payee, which is how the operator
 * checks what Chess is owed after a drop.
 *
 * The default view is `claimed` -- the rows that need a decision -- rather than every
 * charge ever billed. A queue that opens on 85 rows is a list; one that opens on the
 * three someone is waiting to hear about is a queue.
 */
export const dynamic = "force-dynamic";

export const metadata = { robots: { index: false, follow: false } };

const FILTERS: { key: ChargeFilter; label: string }[] = [
  { key: "claimed", label: "Awaiting confirmation" },
  { key: "unpaid", label: "All unpaid" },
  { key: "paid", label: "Paid" },
  { key: "all", label: "Everything" },
];

const cell = "px-3 py-2.5 text-left align-middle";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * A pager link with nowhere to go: kept in place, dimmed the way a disabled button is. Opacity
 * rather than a muted colour, because BUTTON_OUTLINE_SM owns the text colour.
 */
const PAGER_END = "pointer-events-none opacity-60";

export default async function AdminChargesPage({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string;
    q?: string;
    from?: string;
    to?: string;
    page?: string;
    payee?: string;
  }>;
}) {
  const viewer = await requireAnyAdmin();
  const params = await searchParams;
  const filter: ChargeFilter = FILTERS.some((f) => f.key === params.filter)
    ? (params.filter as ChargeFilter)
    : "claimed";

  const search = params.q?.trim() || undefined;
  const from = ISO_DATE.test(params.from ?? "") ? params.from : undefined;
  const to = ISO_DATE.test(params.to ?? "") ? params.to : undefined;
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);

  // A runner's scope is fixed by the guard. A full admin's `?payee=` is honoured only
  // when somebody is actually owed under it -- an unknown value falls back to everyone,
  // the same rule the status filter applies.
  const scoped = chargeScopeOf(viewer);
  const payees = scoped ? [] : await getChargePayees();
  const payee =
    scoped ?? (params.payee && payees.includes(params.payee) ? params.payee : undefined);

  const [result, totals, drops, pendingChanges, adHocSites, fees] = await Promise.all([
    getAdminCharges({ filter, search, from, to, page, payeeId: payee }),
    getAdminChargeTotals(payee),
    getDropDates(payee),
    // The viewer's own queue -- what the badge on the Profiles link is asking them to do.
    getPendingChangeCount(vaultScopeFor(viewer).scope),
    // Where they can bill by hand: retailers they run, with profiles assigned to them.
    getAdHocSites(
      viewer.discordUserId,
      viewer.adminSites === ALL_SITES ? undefined : viewer.adminSites,
    ),
    // Generation and Marketplace fees under the same scope and filters. Not bills: each is
    // owed to whoever took the request or sold the win, and settled on its own page.
    getAdminFees({ payeeId: payee, filter, search, from, to }),
  ]);
  // Who each of those retailers' fees is owed to, as the review step will say it.
  const adHocOptions = adHocSites.map((site) => ({
    ...site,
    owedTo: payeeLabel(payeeForSite(site.siteKey)?.id ?? operatorId() ?? "", viewer.discordUserId),
  }));
  const rows = result.rows;

  // ACO credit is the operator's to give -- it comes off the operator's own fees -- so the
  // control and the balances are theirs alone, not every full admin's. See credit-actions.ts.
  const isOperator = viewer.isAdmin && viewer.discordUserId === operatorId();
  const [creditMembers, creditHolders] = isOperator
    ? await Promise.all([getCreditMemberOptions(), getAcoCreditHolders()])
    : [[], []];
  const creditOutstanding = creditHolders.reduce((sum, holder) => sum + holder.balanceCents, 0);

  // Carried onto the filter tabs and the pager so one control never silently clears
  // another. The payee rides along only for a full admin; a runner's is never a param.
  const carry = (over: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams();
    const merged = {
      filter,
      q: search,
      from,
      to,
      page,
      payee: scoped ? undefined : payee,
      ...over,
    };
    for (const [key, value] of Object.entries(merged)) {
      if (value === undefined || value === "" || (key === "page" && value === 1)) continue;
      next.set(key, String(value));
    }
    const qs = next.toString();
    return qs ? `/admin/charges?${qs}` : "/admin/charges";
  };

  return (
    <>
      <SiteHeader signedIn wide />

      <main className={`mx-auto ${WIDE_PAGE} px-5 py-10 sm:py-14`}>
        <AdminNav
          current="charges"
          showImap={viewer.isAdmin}
          showExport={isOperator}
          pendingChanges={pendingChanges}
        />

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-white">Charges</h1>
          <div className="flex flex-wrap items-center gap-2">
            {isOperator && <AcoCredit members={creditMembers} />}
            {/* For a checkout /pas run can't see -- Premium Bandai has no webhook. Offered on
                the retailers the viewer runs, against the profiles assigned to them. */}
            <AdHocFee sites={adHocOptions} />
          </div>
        </div>
        <p className="mt-2 text-sm text-[var(--color-muted)]">
          Signed in as {viewer.displayName}.{" "}
          {scoped ? "These are the charges members owe you. " : ""}Marking a charge received writes
          a receipt — the bill&rsquo;s own amounts are never changed.
        </p>

        {/* Who holds ACO credit, and why -- folded away, since it's a ledger to check rather
            than a queue to work. A negative balance can't come from the dialog (taking back is
            capped at what's left), so one showing here means something to look into. */}
        {isOperator && creditHolders.length > 0 && (
          <details className={`${PANEL} mt-5 px-4 py-3`}>
            <summary className="cursor-pointer text-sm text-[var(--color-fg)]">
              ACO credit: {count(creditHolders.length)} {plural(creditHolders.length, "member")}{" "}
              {creditHolders.length === 1 ? "holds" : "hold"}{" "}
              <span className="font-semibold text-white tabular-nums">
                {money(creditOutstanding)}
              </span>
            </summary>
            <ul className="mt-3 divide-y divide-[var(--color-edge)] text-sm">
              {creditHolders.map((holder) => (
                <li
                  key={holder.memberId}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
                >
                  <span className="text-white">{holder.name}</span>
                  <span className="flex flex-wrap items-baseline gap-x-3 text-xs text-[var(--color-muted)]">
                    {holder.last && (
                      <span>
                        Last {holder.last.amountCents > 0 ? "+" : "−"}
                        {money(Math.abs(holder.last.amountCents))}
                        {holder.last.note ? ` · ${holder.last.note}` : ""} ·{" "}
                        {holder.last.at.toLocaleDateString("en-US")}
                      </span>
                    )}
                    <span
                      className={
                        "text-sm font-semibold tabular-nums " +
                        (holder.balanceCents < 0 ? "text-[var(--color-warn)]" : "text-white")
                      }
                    >
                      {money(holder.balanceCents)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {/* --- who it is owed to --- */}
        {/* Only when there is a choice: with one payee on record the tabs would be a single
            button that does nothing. */}
        {payees.length > 1 && (
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-medium text-[var(--color-muted)]">Owed to</span>
            <div className={FILTER_GROUP}>
              {[undefined, ...payees].map((id) => (
                <Link
                  key={id ?? "everyone"}
                  href={carry({ payee: id, page: 1 })}
                  aria-current={id === payee ? "page" : undefined}
                  className={`${FILTER} ${id === payee ? FILTER_ON : FILTER_OFF}`}
                >
                  {id ? payeeLabel(id, viewer.discordUserId) : "Everyone"}
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* --- totals --- */}
        <div className="mt-8 grid gap-3 sm:grid-cols-3">
          <Stat
            label="Awaiting confirmation"
            value={money(totals.claimedCents)}
            sub={`${count(totals.claimedCount)} ${plural(totals.claimedCount, "charge")}`}
            highlight={totals.claimedCount > 0}
          />
          <Stat
            label="Outstanding"
            value={money(totals.outstandingCents)}
            sub={`${count(totals.outstandingCount)} ${plural(totals.outstandingCount, "charge")}`}
          />
          <Stat
            label="Collected"
            value={money(totals.paidCents)}
            sub={`${count(totals.paidCount)} ${plural(totals.paidCount, "charge")}`}
          />
        </div>

        {/* --- filters --- */}
        <div className={`${FILTER_GROUP} mt-6`}>
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={carry({ filter: f.key, page: 1 })}
              aria-current={f.key === filter ? "page" : undefined}
              className={`${FILTER} ${f.key === filter ? FILTER_ON : FILTER_OFF}`}
            >
              {f.label}
              {/* The amber count the nav badges use, not a filter's muted tally: this is the
                  queue somebody is waiting on, the same number the Charges badge reports. */}
              {f.key === "claimed" && totals.claimedCount > 0 && (
                <>
                  {" "}
                  <span className={COUNT_WARN}>{totals.claimedCount}</span>
                </>
              )}
            </Link>
          ))}
        </div>

        {/* A GET form: the resulting view is a URL, so a filtered list can be linked,
            bookmarked, and reloaded. `filter` rides along as a hidden field so searching
            doesn't silently drop you back to the default tab. */}
        <form method="get" action="/admin/charges" className="mt-4 flex flex-wrap items-end gap-3">
          <input type="hidden" name="filter" value={filter} />
          {!scoped && payee && <input type="hidden" name="payee" value={payee} />}
          <div>
            <label htmlFor="q" className={LABEL}>
              Member
            </label>
            <input
              id="q"
              name="q"
              defaultValue={search ?? ""}
              placeholder="username"
              className={`${FIELD} w-48`}
            />
          </div>
          <div>
            <label htmlFor="from" className={LABEL}>
              Drops from
            </label>
            <input id="from" name="from" type="date" defaultValue={from ?? ""} className={FIELD} />
          </div>
          <div>
            <label htmlFor="to" className={LABEL}>
              To
            </label>
            <input id="to" name="to" type="date" defaultValue={to ?? ""} className={FIELD} />
          </div>
          {/* The full-size outline, not _SM: it shares a bottom edge with the fields, and
              BUTTON_OUTLINE is their height. */}
          <button type="submit" className={BUTTON_OUTLINE}>
            Apply
          </button>
          {(search || from || to) && (
            <Link
              href={carry({ q: undefined, from: undefined, to: undefined, page: 1 })}
              className={`${BUTTON_QUIET} inline-flex min-h-11 items-center px-1 py-2 sm:min-h-0`}
            >
              Clear
            </Link>
          )}
          {drops.length > 0 && (
            <span className="ml-auto text-xs text-[var(--color-muted)]">
              Latest drop{" "}
              <Link
                href={carry({
                  from: drops[0].date.toISOString().slice(0, 10),
                  to: drops[0].date.toISOString().slice(0, 10),
                  page: 1,
                })}
                className="underline underline-offset-2 hover:text-[var(--color-fg)]"
              >
                {drops[0].label}
              </Link>
            </span>
          )}
        </form>

        <p className="mt-4 text-xs text-[var(--color-muted)]">
          {result.total === 0
            ? "No charges match."
            : `${count(result.total)} ${plural(result.total, "charge")} · ${money(result.totalCents)}` +
              (result.pageCount > 1
                ? ` · showing ${(result.page - 1) * PAGE_SIZE + 1}–${Math.min(result.page * PAGE_SIZE, result.total)}`
                : "")}
        </p>

        {rows.length === 0 ? (
          <p className={`${PANEL} mt-6 px-5 py-12 text-center text-sm text-[var(--color-muted)]`}>
            {filter === "claimed"
              ? "Nothing waiting. Members who mark a charge sent show up here."
              : "No charges match this filter."}
          </p>
        ) : (
          <div className={`${PANEL} mt-6 overflow-x-auto`}>
            <table className="w-full min-w-[46rem] text-sm">
              <thead>
                <tr className={`${TABLE_HEAD} border-b border-[var(--color-edge)]`}>
                  <th className={cell}>Member</th>
                  <th className={cell}>Drop</th>
                  <th className={cell}>Status</th>
                  <th className={`${cell} text-right`}>Amount</th>
                  <th className={`${cell} text-right`}>Action</th>
                </tr>
              </thead>
              {/* One <tbody> per charge, not one for the table: an expanded row is a
                  SECOND <tr>, and the two have to stay together when the divider borders
                  are drawn -- otherwise the line lands between a charge and its own
                  breakdown. Row markup lives in ChargeRow, which owns the expansion. */}
              {rows.map((row) => (
                <tbody key={row.id} className="border-b border-[var(--color-edge)] last:border-0">
                  <ChargeRow
                    row={row}
                    // Tagged only in the mixed view, and only when it isn't the viewer's
                    // own money -- the one place a charge could be mistaken for theirs.
                    owedTo={
                      !payee && row.payeeId !== viewer.discordUserId
                        ? payeeLabel(row.payeeId, viewer.discordUserId)
                        : null
                    }
                  />
                </tbody>
              ))}
            </table>
          </div>
        )}

        {result.pageCount > 1 && (
          <nav className="mt-4 flex items-center justify-between" aria-label="Pagination">
            <Link
              href={carry({ page: Math.max(1, result.page - 1) })}
              aria-disabled={result.page === 1}
              className={`${BUTTON_OUTLINE_SM} ${result.page === 1 ? PAGER_END : ""}`}
            >
              ← Newer
            </Link>
            <span className="text-xs text-[var(--color-muted)]">
              Page {result.page} of {result.pageCount}
            </span>
            <Link
              href={carry({ page: Math.min(result.pageCount, result.page + 1) })}
              aria-disabled={result.page === result.pageCount}
              className={`${BUTTON_OUTLINE_SM} ${result.page === result.pageCount ? PAGER_END : ""}`}
            >
              Older →
            </Link>
          </nav>
        )}

        {/* --- Generation and Marketplace fees: read here, settled on their own pages --- */}
        <FeeSection fees={fees} filter={filter} viewerId={viewer.discordUserId} />
      </main>

      <SiteFooter wide />
    </>
  );
}

function Stat({
  label,
  value,
  sub,
  highlight = false,
}: {
  label: string;
  value: string;
  sub: string;
  highlight?: boolean;
}) {
  return (
    // Amber on the figure, not the box: a highlighted tile keeps the quiet panel edge, the
    // same treatment as the Admin pending-changes notice.
    <div className={`${PANEL} px-4 py-3.5`}>
      <p className="text-xs font-medium text-[var(--color-muted)]">{label}</p>
      <p
        className={
          "mt-1 text-2xl font-bold tabular-nums " +
          (highlight ? "text-[var(--color-warn)]" : "text-white")
        }
      >
        {value}
      </p>
      <p className="mt-0.5 text-xs text-[var(--color-muted)]">{sub}</p>
    </div>
  );
}
