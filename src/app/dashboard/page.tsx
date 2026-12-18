import Image from "next/image";
import Link from "next/link";
import { DropCheckouts } from "@/components/drop-checkouts";
import { FeeChargeRow } from "@/components/billing/fee-charge-row";
import { MemberCheckoutList } from "@/components/member-checkout-list";
import { OrderTrackingBar } from "@/components/orders/order-tracking-bar";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { Status, StatusDot } from "@/components/ui/status";
import {
  COUNT_WARN,
  NAV_LINK,
  NAV_LINK_OFF,
  PAGE_WIDTH,
  PANEL,
  SECTION_BAR,
  SECTION_TITLE,
} from "@/components/ui/styles";
import { FAILURE_CHIP, FAILURE_TONE } from "@/components/vault/failure-styles";
import { getPendingConfirmationCount } from "@/db/queries/admin-charges";
import { getPendingChangeCount } from "@/db/queries/admin-vault";
import { getMemberDropCheckouts } from "@/db/queries/drop-checkouts";
import { getMemberFees, type FeeRow } from "@/db/queries/fees";
import { getMemberDashboard, type MemberChargeSummary } from "@/db/queries/member";
import { getOrderTracking } from "@/db/queries/order-tracking";
import { getOpenGenCount } from "@/db/queries/services";
import { getEmailsNeedingAppPassword, getMemberProfiles } from "@/db/queries/vault";
import { otherPayee, payHint } from "@/lib/billing/payees";
import { count, plural, relativeTime } from "@/lib/format";
import { money } from "@/lib/money";
import { signOutOfSite } from "@/lib/auth/actions";
import { hasAdminArea, operatorId, vaultScopeFor } from "@/lib/auth/admin-scope";
import { chargeScopeOf, requireMember } from "@/lib/auth/guard";
import { claimableKindsOf, genKindsOf } from "@/lib/auth/staff";

// Never a build-time artifact and never cached: this is one member's private data.
export const dynamic = "force-dynamic";

const PAYMENT_URL = process.env.DISCORD_PAYMENT_URL ?? null;

const DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "America/Chicago",
};

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", DATE_FORMAT).format(date);
}

/** When a mailbox that asked us to slow down is read again: "in about 5 hours". No timezone to get wrong. */
function untilLabel(until: Date, now = new Date()): string {
  const hours = Math.ceil((until.getTime() - now.getTime()) / 3_600_000);
  return hours <= 1 ? "within the hour" : `in about ${hours} hours`;
}

export default async function DashboardPage() {
  // The guard lives in the page, not the layout, and its return value is the ONLY
  // source of the id below. Nothing here reads an id from the URL.
  const viewer = await requireMember();
  // Full admins and runners both get the admin links; each badge counts only what that admin
  // handles -- the changes waiting on their own bot, and the charges owed to them.
  const showAdmin = hasAdminArea(viewer.adminSites);
  const [
    data,
    fees,
    profileGroups,
    needingAppPassword,
    pendingConfirmation,
    pendingChanges,
    drops,
    openGen,
    tracking,
  ] = await Promise.all([
    getMemberDashboard(viewer.discordUserId),
    // Generation and Marketplace fees: owed to a person, not billed by /pas.
    getMemberFees(viewer.discordUserId),
    getMemberProfiles(viewer.discordUserId),
    getEmailsNeedingAppPassword(viewer.discordUserId),
    // Only admins see these badges, and only they pay for the queries.
    showAdmin ? getPendingConfirmationCount(chargeScopeOf(viewer)) : Promise.resolve(0),
    showAdmin ? getPendingChangeCount(vaultScopeFor(viewer).scope) : Promise.resolve(0),
    // The operator's house profiles are never billed, so they have no charges and no
    // per-drop breakdown. This is that breakdown, and it replaces the balance box they
    // could only ever see $0 in.
    viewer.isAdmin ? getMemberDropCheckouts(viewer.discordUserId) : Promise.resolve(null),
    // Generation requests nobody has claimed, of the kinds this person claims: the Services
    // team's badge, or peacemaker's for Premium Bandai. Zero, unqueried, for anyone else.
    getOpenGenCount(claimableKindsOf(viewer)),
    // Order tracking's bar above their checkouts (lib/orders).
    getOrderTracking(viewer.discordUserId),
  ]);

  const allProfiles = profileGroups.flatMap((g) => g.profiles);
  const activeProfiles = allProfiles.filter((p) => p.active).length;
  const expiredCards = allProfiles.filter((p) => p.cardExpired).length;
  // Failed checkouts since they were last changed -- see lib/vault/failure-flags.ts.
  const flaggedProfiles = allProfiles.filter((p) => p.failures).length;
  const highRiskProfiles = allProfiles.filter((p) => p.failures?.risk === "high").length;
  // Flagged by a runner, out of the bot until changed -- see lib/vault/profile-errors.ts.
  const profileErrors = allProfiles.filter((p) => p.error).length;

  // Generation and Marketplace fees still owed -- marked sent or not, like a PAS charge: it's
  // owed until the person it's owed to says it arrived. Each goes to whoever took it on, so
  // they're said per person, after the PAS ones, and never counted toward the payment button.
  const feesOwed = fees.filter((fee) => fee.status !== "paid");
  const feesOwedByPayee = [...Map.groupBy(feesOwed, (fee) => fee.payeeId)]
    .map(([payeeId, list]) => ({
      payeeId,
      name: list[0].payeeName,
      cents: list.reduce((sum, fee) => sum + fee.owedCents, 0),
      kinds: new Set(list.map((fee) => fee.kind)),
    }))
    .sort((a, b) => b.cents - a.cents);
  const owedTotal = data.unpaidTotalCents + feesOwed.reduce((sum, fee) => sum + fee.owedCents, 0);
  const owedCount = data.unpaidCount + feesOwed.length;

  // Who they owe besides the operator. When anyone is, the balance box says how much goes to
  // whom: one total and one payment button would send Chess's Crunchyroll fees -- or a
  // seller's Marketplace fee -- to the operator. The operator's share keeps its Discord
  // payment link, exactly as before.
  const owedToOthers =
    data.owedByPayee.some((entry) => otherPayee(entry.payeeId)) || feesOwed.length > 0;
  const owesOperator = data.owedByPayee.some((entry) => !otherPayee(entry.payeeId));

  // One list, newest first: PAS charges by their drop, fees by the day they became owed.
  const chargeList: (
    | { kind: "pas"; date: Date; charge: MemberChargeSummary }
    | { kind: "fee"; date: Date; fee: FeeRow }
  )[] = [
    ...data.charges.map((charge) => ({ kind: "pas" as const, date: charge.windowStart, charge })),
    ...fees.map((fee) => ({ kind: "fee" as const, date: fee.date, fee })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime());

  return (
    <>
      <SiteHeader signedIn />

      <main className={`mx-auto ${PAGE_WIDTH} px-5 py-10 sm:py-14`}>
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {viewer.avatarUrl ? (
              <Image
                src={viewer.avatarUrl}
                alt=""
                width={48}
                height={48}
                className="size-12 rounded-full border border-[var(--color-edge)]"
              />
            ) : (
              <div
                aria-hidden
                className="grid size-12 place-items-center rounded-full border border-[var(--color-edge)] bg-[var(--color-elevated)] text-lg font-bold text-[var(--color-muted)]"
              >
                {viewer.displayName.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div>
              <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-white">
                {viewer.displayName}
                {viewer.isOg && (
                  <span className="rounded-control bg-[var(--color-brand)] px-1.5 py-1 text-xs leading-none font-bold text-[var(--color-on-brand)]">
                    OG
                  </span>
                )}
              </h1>
              <p className="text-sm text-[var(--color-muted)]">
                {count(data.lifetimeCheckouts)} {plural(data.lifetimeCheckouts, "checkout")} ·{" "}
                {count(data.lifetimeUnits)} {plural(data.lifetimeUnits, "unit")}
              </p>
              {/* A stand-in account sees this member's page as its own (lib/auth/stand-ins.ts).
                  Said, so nobody wonders why the name above isn't the one they signed in with. */}
              {viewer.signedInAs && (
                <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                  Signed in as{" "}
                  <span className="text-[var(--color-fg)]">{viewer.signedInAs.displayName}</span>,
                  standing in for this account.
                </p>
              )}
            </div>
          </div>

          {/* Wraps rather than overflowing: the operator's row is seven links long, and on a
              phone it would otherwise push "Sign out" off the screen. */}
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/dashboard/profiles" className={`${NAV_LINK} ${NAV_LINK_OFF}`}>
              Profiles
            </Link>
            {/* Target Products: which ones to be run for. Every member's. "SKUs" here, to keep
                a long row of links short. */}
            <Link href="/dashboard/products" className={`${NAV_LINK} ${NAV_LINK_OFF}`}>
              SKUs
            </Link>
            {/* Raffle wins and PKC invites the team is passing on. Every member's. */}
            <Link href="/dashboard/marketplace" className={`${NAV_LINK} ${NAV_LINK_OFF}`}>
              Marketplace
            </Link>
            {/* The generation-services queue: the Services role, peacemaker for Premium Bandai
                requests, or a full admin. */}
            {genKindsOf(viewer).length > 0 && (
              <Link href="/dashboard/services" className={`${NAV_LINK} ${NAV_LINK_OFF}`}>
                Services
                {openGen > 0 && (
                  <>
                    <span aria-hidden className={`${COUNT_WARN} absolute -top-0.5 -right-0.5`}>
                      {openGen > 99 ? "99+" : openGen}
                    </span>
                    <span className="sr-only">
                      , {openGen} request{openGen === 1 ? "" : "s"} waiting to be claimed
                    </span>
                  </>
                )}
              </Link>
            )}
            {showAdmin && (
              <>
                <Link href="/admin/charges" className={`${NAV_LINK} ${NAV_LINK_OFF}`}>
                  Charges
                  {pendingConfirmation > 0 && (
                    <>
                      <span aria-hidden className={`${COUNT_WARN} absolute -top-0.5 -right-0.5`}>
                        {pendingConfirmation > 99 ? "99+" : pendingConfirmation}
                      </span>
                      {/* Announced as words: a badge reading "3" next to "Charges" means
                          nothing to a screen reader on its own. */}
                      <span className="sr-only">, {pendingConfirmation} awaiting confirmation</span>
                    </>
                  )}
                </Link>
                <Link href="/admin/profiles" className={`${NAV_LINK} ${NAV_LINK_OFF}`}>
                  Admin
                  {pendingChanges > 0 && (
                    // Same treatment as the Charges badge beside it. Both queues are the
                    // operator confirming something a member reported, so they read as one
                    // family.
                    <>
                      <span aria-hidden className={`${COUNT_WARN} absolute -top-0.5 -right-0.5`}>
                        {pendingChanges > 99 ? "99+" : pendingChanges}
                      </span>
                      <span className="sr-only">
                        , {pendingChanges} profile change{pendingChanges === 1 ? "" : "s"} pending
                        confirmation
                      </span>
                    </>
                  )}
                </Link>
                {/* App passwords, which belong to people rather than retailers -- see
                    /admin/imap. Its own entry because it is where drop-day "their codes
                    aren't arriving" starts, and hunting for it under a retailer cost time
                    at exactly the wrong moment. A full admin's only: a runner gets the app
                    passwords behind their own profiles from the export on the profiles page,
                    never this page's view of every mailbox. */}
                {viewer.isAdmin && (
                  <Link href="/admin/imap" className={`${NAV_LINK} ${NAV_LINK_OFF}`}>
                    IMAP
                  </Link>
                )}
                {/* Quick exports load the operator's own bots, so the tab is theirs alone --
                    and the page 404s for anyone else, whatever the link does. */}
                {viewer.discordUserId === operatorId() && (
                  <Link href="/admin/export" className={`${NAV_LINK} ${NAV_LINK_OFF}`}>
                    Export
                  </Link>
                )}
              </>
            )}
            <form action={signOutOfSite}>
              <button type="submit" className={`${NAV_LINK} ${NAV_LINK_OFF}`}>
                Sign out
              </button>
            </form>
          </div>
        </header>

        {/* THE OPERATOR GETS NO BALANCE BOX. Their profiles are billable: false by design,
            so it read "You owe $0 · You're all settled up" on every load -- a permanent
            reassurance about a number that cannot change. What they actually need in that
            spot is what they checked out, per drop, per profile: the same breakdown members
            reach through their charges. */}
        {drops ? (
          <section className="mt-8">
            <h2 className={`${SECTION_TITLE} mb-4`}>
              <span aria-hidden className={SECTION_BAR} />
              Your checkouts by drop
            </h2>
            <DropCheckouts data={drops} />
          </section>
        ) : (
          /* Balance first -- it's the one thing a member opens this page to find. Amount
             left, action right, both vertically centred: stacked to the left it left
             three quarters of a full-width box empty. */
          <section
            className={`${PANEL} mt-8 flex flex-wrap items-center justify-between gap-x-8 gap-y-5 p-6`}
          >
            <div>
              <p className="text-xs font-medium text-[var(--color-muted)]">You owe</p>
              {/* Proportional figures, not tabular: equal-width digits make a large
                  standalone number look loose. */}
              <p className="mt-1.5 text-5xl font-bold tracking-tight text-white">
                {money(owedTotal)}
              </p>
              <p className="mt-2 text-sm text-[var(--color-muted)]">
                {owedCount === 0
                  ? "You're all settled up."
                  : `Across ${owedCount} unpaid ${plural(owedCount, "charge")} — see the breakdown below.`}
              </p>
              {owedToOthers && (
                <ul className="mt-3 space-y-1.5 text-sm text-[var(--color-fg)]">
                  {data.owedByPayee.map((entry) => {
                    const payee = otherPayee(entry.payeeId);
                    return (
                      <li key={entry.payeeId}>
                        <span className="font-semibold text-white tabular-nums">
                          {money(entry.cents)}
                        </span>{" "}
                        to {payee ? payee.name : "Okie ACO"}
                        {payee && (
                          <span className="block text-xs text-[var(--color-muted)]">
                            {payHint(payee)}
                          </span>
                        )}
                      </li>
                    );
                  })}
                  {/* Paid to the person, by the handles on each fee's own page. */}
                  {feesOwedByPayee.map((entry) => (
                    <li key={`fee-${entry.payeeId}`}>
                      <span className="font-semibold text-white tabular-nums">
                        {money(entry.cents)}
                      </span>{" "}
                      to {entry.name}
                      <span className="block text-xs text-[var(--color-muted)]">
                        {[...entry.kinds]
                          .map((kind) => (kind === "generation" ? "Generation" : "Marketplace"))
                          .join(" and ")}{" "}
                        — how to pay is on each below.
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {/* Credit they can't spend by hand -- the bot takes it off their next fees -- so
                  it's said as what it will do, not as money to use. Green: it's theirs. */}
              {data.acoCredit.balanceCents > 0 && (
                <p className="mt-3 text-sm text-[var(--color-fg)]">
                  <span className="font-semibold text-[var(--color-good)] tabular-nums">
                    {money(data.acoCredit.balanceCents)}
                  </span>{" "}
                  ACO credit — comes off your next Okie ACO fees automatically.
                  {data.acoCredit.lastNote && (
                    <span className="block text-xs text-[var(--color-muted)]">
                      {data.acoCredit.lastNote}
                    </span>
                  )}
                </p>
              )}
            </div>

            {owedCount > 0 ? (
              // The operator's payment channel, and only for what is owed to the operator.
              // A member who owes nobody but Chess has his handles on the left instead.
              owesOperator &&
              PAYMENT_URL && (
                <a
                  href={PAYMENT_URL}
                  // A NEW TAB, at a member's request: this points into Discord, so the old
                  // behaviour replaced the dashboard with a channel and left them to find
                  // their way back to the balance they were about to pay. `rel` is not
                  // optional with `target="_blank"` -- without it the opened page gets a
                  // `window.opener` handle back to this one.
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-control bg-[var(--color-brand)] px-6 py-3 font-semibold text-[var(--color-on-brand)] transition-colors hover:bg-[var(--color-brand-dark)]"
                >
                  {/* Named when there is someone else to pay, so it can't be taken for "how
                      to pay everything above". */}
                  {owedToOthers ? "Okie ACO payment methods" : "Payment methods"}
                  {/* Marks it as leaving the site, the same way the app-password links do.
                      Hidden from assistive tech, which announces the new tab itself. */}
                  <span aria-hidden> ↗</span>
                </a>
              )
            ) : (
              // Something on the right in the settled state too, so the box doesn't read
              // as lopsided the one time there's no call to action -- and green rather
              // than grey, because settled up is the good outcome, not an absence. A mark
              // and a word, not a pill: it's a status, and pills are for switches and counts.
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--color-good)]">
                <svg
                  viewBox="0 0 24 24"
                  className="size-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                >
                  <path d="m5 13 4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Nothing owed
              </span>
            )}
          </section>
        )}

        <section className="mt-12">
          <h2 className={`${SECTION_TITLE} mb-4`}>
            <span aria-hidden className={SECTION_BAR} />
            Charges
          </h2>

          {chargeList.length === 0 ? (
            <p className={`${PANEL} px-5 py-10 text-center text-sm text-[var(--color-muted)]`}>
              No charges yet. Drop, Generation and Marketplace fees show up here.
            </p>
          ) : (
            <ul className={`${PANEL} divide-y divide-[var(--color-edge)] overflow-hidden`}>
              {chargeList.map((item) => {
                if (item.kind === "fee")
                  return <FeeChargeRow key={`${item.fee.kind}-${item.fee.id}`} fee={item.fee} />;
                const { charge } = item;
                return (
                  <li key={charge.id}>
                    {/* `group` so the chevron can respond to a hover anywhere on the row,
                      not just on itself. */}
                    <Link
                      href={`/dashboard/charges/${charge.id}`}
                      className="group flex items-center gap-4 px-5 py-4 transition-colors hover:bg-[var(--color-elevated)]/40"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2 text-sm font-semibold text-white">
                          {charge.dropLabel}
                          {/* A dot and a word for each state, so the colour is never the only
                            signal. */}
                          {charge.paidAt ? (
                            <Status tone="good">Paid</Status>
                          ) : charge.paidCents > 0 ? (
                            // Part-paid outranks the sent claim: money actually received is
                            // a firmer fact than a claim about money, and it is what changes
                            // the number they owe.
                            <Status
                              tone="warn"
                              title={`${money(charge.paidCents)} of ${money(charge.totalCents)} received`}
                            >
                              Part paid
                            </Status>
                          ) : charge.paidClaimedAt ? (
                            <Status
                              tone="warn"
                              title="You marked this sent — waiting on confirmation"
                            >
                              Sent
                            </Status>
                          ) : (
                            <Status tone="brand">Unpaid</Status>
                          )}
                          {/* Who it goes to, when it isn't the operator: the one thing that
                            changes where the money is sent. */}
                          {otherPayee(charge.payeeId) && (
                            <span className="text-xs font-medium text-[var(--color-muted)]">
                              to {otherPayee(charge.payeeId)!.name}
                            </span>
                          )}
                        </p>
                        <p className="mt-1 text-xs text-[var(--color-muted)]">
                          {formatDate(charge.windowStart)} · {count(charge.unitCount)}{" "}
                          {plural(charge.unitCount, "unit")} across {charge.lineCount}{" "}
                          {plural(charge.lineCount, "product")}
                          {/* Deliberately says nothing about OG or a rate -- the discount's
                            existence is not public. The amount is on the charge page. */}
                          {charge.discountCents > 0 && " · discount applied"}
                          {charge.creditCents > 0 &&
                            (charge.totalCents === 0
                              ? " · covered by ACO credit"
                              : " · ACO credit applied")}
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className="text-lg font-bold text-white tabular-nums">
                          {/* What is LEFT once something has been received. The full total
                            is on the charge page; the number here is the one that answers
                            "what do I still owe". */}
                          {money(
                            charge.paidAt
                              ? charge.totalCents
                              : charge.totalCents - charge.paidCents,
                          )}
                        </span>
                        {/* The row's only standing "this opens something" cue -- a hover
                          background alone says nothing until you're already on it. Muted
                          at rest so it reads as affordance rather than decoration, and
                          it brightens and nudges right on hover. Decorative, so
                          aria-hidden: the link's own text is the accessible name. */}
                        <svg
                          aria-hidden
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="size-4 shrink-0 text-[var(--color-muted)] transition-[color,transform] duration-200 group-hover:text-[var(--color-fg)] motion-safe:group-hover:translate-x-0.5"
                        >
                          <path d="m9 18 6-6-6-6" />
                        </svg>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* #orders: where the order-update DMs link to. scroll-mt clears the sticky header. */}
        <section id="orders" className="mt-12 scroll-mt-24">
          <h2 className={`${SECTION_TITLE} mb-4`}>
            <span aria-hidden className={SECTION_BAR} />
            Your checkouts
          </h2>
          {/* Only for members with Target or Pokémon Center logins or orders: the two retailers
              whose order emails are read. */}
          {tracking.relevant && (
            <OrderTrackingBar
              on={tracking.on}
              following={tracking.following}
              checkedLabel={tracking.lastCheckedAt ? relativeTime(tracking.lastCheckedAt) : null}
              refused={tracking.refused}
              waiting={tracking.waiting.map(({ email, until }) => ({
                email,
                untilLabel: untilLabel(until),
              }))}
              uncovered={tracking.uncovered}
            />
          )}
          <MemberCheckoutList checkouts={data.recentCheckouts} />
          {/* Say so when the list is a subset. Silently stopping at the cap reads as
              "this is everything", which for a heavy account is off by hundreds. */}
          {data.lifetimeCheckouts > data.recentCheckouts.length && (
            <p className="mt-3 text-xs text-[var(--color-muted)]">
              Showing your {count(data.recentCheckouts.length)} most recent of{" "}
              {count(data.lifetimeCheckouts)}.
            </p>
          )}
        </section>

        {/* Entry point to the profile manager. The old inline "Linked profiles" list
            lived here; a summary plus a way in is more useful than the list was. */}
        <section className="mt-12">
          <h2 className={`${SECTION_TITLE} mb-4`}>
            <span aria-hidden className={SECTION_BAR} />
            Your profiles
          </h2>

          <Link
            href="/dashboard/profiles"
            className={`${PANEL} group flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-6 transition-colors hover:border-[var(--color-edge-strong)]`}
          >
            <div>
              <p className="text-sm text-[var(--color-fg)]">
                {allProfiles.length === 0
                  ? "No checkout profiles yet — add one so we can check out for you."
                  : `${count(activeProfiles)} active of ${count(allProfiles.length)} ${plural(allProfiles.length, "profile")} across ${count(profileGroups.length)} ${plural(profileGroups.length, "retailer")}.`}
              </p>
              <p className="mt-1.5 text-xs text-[var(--color-muted)]">
                Addresses, cards, and logins. Update them here instead of sending details over.
              </p>

              {(expiredCards > 0 ||
                needingAppPassword.length > 0 ||
                flaggedProfiles > 0 ||
                profileErrors > 0) && (
                <p className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
                  {/* First: these are already out of the bot, not just at risk. */}
                  {profileErrors > 0 && (
                    <span className={FAILURE_CHIP.high}>
                      <StatusDot tone="brand" />
                      {count(profileErrors)} {plural(profileErrors, "profile")} flagged with an
                      error
                    </span>
                  )}
                  {flaggedProfiles > 0 && (
                    <span className={FAILURE_CHIP[highRiskProfiles > 0 ? "high" : "flagged"]}>
                      <StatusDot tone={FAILURE_TONE[highRiskProfiles > 0 ? "high" : "flagged"]} />
                      {count(flaggedProfiles)} {plural(flaggedProfiles, "profile")} with failed
                      checkouts
                    </span>
                  )}
                  {expiredCards > 0 && (
                    <Status tone="brand">
                      {count(expiredCards)} expired {plural(expiredCards, "card")}
                    </Status>
                  )}
                  {needingAppPassword.length > 0 && (
                    <Status tone="warn">
                      {count(needingAppPassword.length)} without an app password
                    </Status>
                  )}
                </p>
              )}
            </div>

            <span className="flex items-center gap-2 text-sm font-semibold text-[var(--color-fg)]">
              {allProfiles.length === 0 ? "Add a profile" : "Manage"}
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-4 transition-transform duration-200 motion-safe:group-hover:translate-x-0.5"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </span>
          </Link>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
