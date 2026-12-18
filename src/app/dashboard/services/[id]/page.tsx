import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { BandaiWorkEditor } from "@/components/services/bandai-work-editor";
import { GenStaffControls, GenWithdrawButton } from "@/components/services/gen-request-actions";
import { GenMailboxes } from "@/components/services/gen-mailboxes";
import { CopyBox, GenResults } from "@/components/services/gen-results";
import { GenStatusBadge } from "@/components/services/gen-status";
import { GenWorkEditor } from "@/components/services/gen-work-editor";
import { LeadDot } from "@/components/ui/status";
import { PAGE_TITLE, PAGE_WIDTH, PANEL, SECTION_BAR, SECTION_TITLE } from "@/components/ui/styles";
import type { DeliveryStatus } from "@/generated/prisma/enums";
import { getGenRequestFor, getGenRequestMailboxes } from "@/db/queries/services";
import { getStaffPayment } from "@/db/queries/staff";
import { requireMember } from "@/lib/auth/guard";
import { BANDAI_GEN_NAME, genKindsOf, mayClaimKind } from "@/lib/auth/staff";
import { money } from "@/lib/money";
import { requestSummary } from "@/lib/services/messages";
import { BANDAI_LABEL, SERVICE_LABELS } from "@/lib/services/pricing";
import { hasConfirmedPaymentInfo, paymentLine, STAFF_PAYMENT_MISSING } from "@/lib/staff/payment";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const WHEN: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Chicago",
};
const when = (date: Date) => new Intl.DateTimeFormat("en-US", WHEN).format(date);

/** What the team needs to know about a DM, in a few words. */
const DM_WORDS: Record<DeliveryStatus, string> = {
  PENDING: "sending",
  SENT: "delivered",
  DMS_CLOSED: "not delivered — their DMs are closed, tell them yourself",
  UNKNOWN_USER: "not delivered — Discord doesn't know them",
  SKIPPED: "not sent — the site's bot token isn't set",
  ERROR: "not delivered — tell them yourself",
};

const DM_KINDS: Record<string, string> = {
  gen_bandai_new: `New-request DM to ${BANDAI_GEN_NAME}`,
  gen_claimed: "Claim DM",
  gen_released: "Back-in-the-queue DM",
  gen_completed: "Done DM",
  gen_cancelled: "Cancelled DM",
};

/**
 * One generation request: what was asked and quoted, where it stands, and what happens next.
 *
 * The member sees their own (both predicates, in getGenRequestFor); staff see every one of the
 * kinds they work -- the Services team theirs, peacemaker the Premium Bandai ones, a full admin
 * both -- and whoever claimed it works it from here. Anyone else gets the same 404 as a request
 * that doesn't exist.
 */
export default async function GenRequestPage({ params }: PageProps<"/dashboard/services/[id]">) {
  const viewer = await requireMember();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const request = await getGenRequestFor(id, viewer);
  if (!request) notFound();

  const bandai = request.kind === "BANDAI";
  const isOwner = request.discordUserId === viewer.discordUserId;
  const asStaff = genKindsOf(viewer).includes(request.kind);
  const isWorker = asStaff && (request.claimedBy === viewer.discordUserId || viewer.isAdmin);
  const canClaim = mayClaimKind(viewer, request.kind);
  const inProgress = request.status === "CLAIMED" || request.status === "PAID";

  const [claimerPayment, myPayment, mailboxes] = await Promise.all([
    inProgress && request.claimedBy ? getStaffPayment(request.claimedBy) : Promise.resolve(null),
    canClaim && request.status === "OPEN" ? getStaffPayment(viewer.discordUserId) : Promise.resolve(null),
    // Where the new accounts' codes land: for whoever is working it, while it's being worked.
    // Never on a Bandai request: peacemaker uses his own email accounts, not the member's.
    isWorker && inProgress && !bandai ? getGenRequestMailboxes(request.discordUserId) : Promise.resolve(null),
  ]);

  const asked = {
    kind: request.kind,
    emailSource: request.emailSource,
    emailCount: request.emailCount,
    wantsTarget: request.wantsTarget,
    wantsPkc: request.wantsPkc,
  };
  const lines = [
    bandai ? { label: BANDAI_LABEL, unit: request.bandaiUnitCents } : null,
    request.emailSource === "HME" ? { label: SERVICE_LABELS.hme, unit: request.hmeUnitCents } : null,
    request.wantsTarget ? { label: SERVICE_LABELS.target, unit: request.targetUnitCents } : null,
    request.wantsPkc ? { label: SERVICE_LABELS.pkc, unit: request.pkcUnitCents } : null,
  ].filter((line): line is { label: string; unit: number } => line !== null);

  const claimer = request.claimerName ?? "the team member";

  return (
    <>
      <SiteHeader signedIn />

      <main className={`mx-auto ${PAGE_WIDTH} px-5 py-10 sm:py-14`}>
        {/* One request, read top to bottom: kept to a readable width at the page’s left edge,
            under the logo, rather than stretched across all of it. */}
        <div className="max-w-4xl">
          <Link
            href={asStaff && !isOwner ? "/dashboard/services" : "/dashboard/profiles#generation-services"}
            className="text-sm text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)]"
          >
            ← {asStaff && !isOwner ? (viewer.isServices ? "Services queue" : "Premium Bandai queue") : "Profiles"}
          </Link>

          <header className="mt-5 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div>
              <h1 className={PAGE_TITLE}>
                {bandai ? "Premium Bandai request" : "Generation request"} #{request.number}
              </h1>
              <p className="mt-2 text-sm text-[var(--color-muted)]">
                {asStaff && !isOwner ? `${request.memberName} · ` : ""}
                {requestSummary(asked, isOwner ? "your" : "their")}
              </p>
            </div>
            <GenStatusBadge status={request.status} viewpoint={asStaff && !isOwner ? "staff" : "member"} className="mt-2" />
          </header>

          {/* What happens next, for whoever is reading. */}
          <div className="mt-6 space-y-4">
            {isOwner && <MemberNext request={request} claimer={claimer} claimerPayment={claimerPayment} />}

            {asStaff && (
              <div className={`${PANEL} space-y-3 px-5 py-4`}>
                <StaffNext request={request} isWorker={isWorker} canClaim={canClaim} claimer={claimer} />
                <GenStaffControls
                  id={request.id}
                  number={request.number}
                  status={request.status}
                  isWorker={isWorker}
                  canClaim={canClaim}
                  claimBlockedReason={
                    request.status === "OPEN" && !hasConfirmedPaymentInfo(myPayment) ? STAFF_PAYMENT_MISSING : null
                  }
                />
                {request.dms.length > 0 && (
                  <ul className="space-y-0.5 border-t border-[var(--color-edge)] pt-3 text-xs text-[var(--color-muted)]">
                    {request.dms.map((dm) => (
                      <li key={dm.kind}>
                        {DM_KINDS[dm.kind] ?? dm.kind}: {DM_WORDS[dm.status]} · {when(dm.createdAt)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {request.status === "PAID" && isWorker && (
            <section className="mt-10">
              <h2 className={`${SECTION_TITLE} mb-3`}>
                <span aria-hidden className={SECTION_BAR} />
                Hand back the work
              </h2>
              {bandai ? (
                <BandaiWorkEditor
                  id={request.id}
                  count={request.emailCount}
                  emailsDelivered={request.bandaiEmailsDelivered}
                  loginsDelivered={request.bandaiLoginsDelivered}
                />
              ) : (
                <GenWorkEditor
                  id={request.id}
                  emailSource={request.emailSource ?? "OWN"}
                  emailCount={request.emailCount}
                  wantsTarget={request.wantsTarget}
                  wantsPkc={request.wantsPkc}
                  savedHmes={request.hmeEmails}
                  targetDelivered={request.targetDelivered}
                  pkcDone={Boolean(request.pkcDoneAt)}
                />
              )}
            </section>
          )}

          {mailboxes && (
            <section className="mt-10">
              <h2 className={`${SECTION_TITLE} mb-3`}>
                <span aria-hidden className={SECTION_BAR} />
                IMAP settings
              </h2>
              {/* The inbox they picked for this request. A request from before the form asked for
                  one has none, and gets every inbox they've saved, as it always did. */}
              {request.mailboxEmail ? (
                <>
                  <p className="mb-3 max-w-2xl text-sm text-[var(--color-muted)]">
                    The inbox {request.memberName} picked for this request&rsquo;s verification codes.
                    Revealing its password is logged against your name.
                  </p>
                  {mailboxes.some((box) => box.email === request.mailboxEmail) ? (
                    <GenMailboxes
                      requestId={request.id}
                      memberName={request.memberName}
                      mailboxes={mailboxes.filter((box) => box.email === request.mailboxEmail)}
                    />
                  ) : (
                    <p className={`${PANEL} px-5 py-4 text-sm text-[var(--color-fg)]`}>
                      {request.memberName} picked <span className="break-all text-white">{request.mailboxEmail}</span>,
                      but has since removed its app password. Ask them to add it again under Profiles → Email app
                      passwords.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="mb-3 max-w-2xl text-sm text-[var(--color-muted)]">
                    {request.memberName}&rsquo;s inboxes, for the verification codes. Revealing a password is
                    logged against your name.
                  </p>
                  <GenMailboxes requestId={request.id} memberName={request.memberName} mailboxes={mailboxes} />
                </>
              )}
            </section>
          )}

          {request.status === "COMPLETED" && (isOwner || isWorker) && hasResults(request) && (
            <section className="mt-10">
              <h2 className={`${SECTION_TITLE} mb-3`}>
                <span aria-hidden className={SECTION_BAR} />
                {isOwner ? "Your results" : "Results"}
              </h2>
              <GenResults
                id={request.id}
                number={request.number}
                hmeCount={request.hmeDelivered}
                targetCount={request.targetDelivered}
                bandaiLoginCount={request.bandaiLoginsDelivered}
                bandaiEmailCount={request.bandaiEmailsDelivered}
              />
            </section>
          )}

          <section className="mt-10">
            <h2 className={`${SECTION_TITLE} mb-3`}>
              <span aria-hidden className={SECTION_BAR} />
              The request
            </h2>
            <div className={`${PANEL} px-5 py-4`}>
              <table className="w-full text-sm">
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.label}>
                      <td className="py-0.5 text-[var(--color-muted)]">
                        {line.label}{" "}
                        <span className="tabular-nums">
                          · {request.emailCount} × {money(line.unit)}
                        </span>
                      </td>
                      <td className="py-0.5 text-right tabular-nums">{money(request.emailCount * line.unit)}</td>
                    </tr>
                  ))}
                  {request.discountCents > 0 && (
                    <tr>
                      <td className="py-0.5 text-[var(--color-good)]">{request.specialName ?? "Special"}</td>
                      <td className="py-0.5 text-right tabular-nums text-[var(--color-good)]">
                        −{money(request.discountCents)}
                      </td>
                    </tr>
                  )}
                  <tr className="border-t border-[var(--color-edge)]">
                    <td className="pt-2 font-semibold text-white">Total</td>
                    <td className="pt-2 text-right text-base font-bold tabular-nums text-white">
                      {money(request.totalCents)}
                    </td>
                  </tr>
                </tbody>
              </table>
              {request.mailboxEmail && (
                <p className="mt-4 border-t border-[var(--color-edge)] pt-3 text-sm break-all text-[var(--color-fg)]">
                  <span className="text-xs text-[var(--color-muted)]">Codes read from: </span>
                  {request.mailboxEmail}
                </p>
              )}
              {request.note && (
                <p
                  className={`${request.mailboxEmail ? "mt-2" : "mt-4 border-t border-[var(--color-edge)] pt-3"} text-sm text-[var(--color-fg)]`}
                >
                  <span className="text-xs text-[var(--color-muted)]">Note: </span>
                  {request.note}
                </p>
              )}
            </div>

            {request.emailSource === "OWN" && request.ownEmails && (
              <div className={`${PANEL} mt-4 px-5 py-4`}>
                <CopyBox
                  id={`own-${request.id}`}
                  label={`${isOwner ? "Your" : "Their"} emails (${request.emailCount})`}
                  text={request.ownEmails}
                  filename={`okie-request-${request.number}-emails.txt`}
                />
              </div>
            )}
          </section>

          <section className="mt-10">
            <h2 className={`${SECTION_TITLE} mb-3`}>
              <span aria-hidden className={SECTION_BAR} />
              History
            </h2>
            <ol className={`${PANEL} space-y-2 px-5 py-4 text-sm`}>
              <Step tone="neutral">Sent {when(request.createdAt)}</Step>
              {request.claimedAt && (
                <Step tone="neutral">
                  Claimed by {claimer} {when(request.claimedAt)}
                </Step>
              )}
              {request.paidAt && <Step tone="good">Payment confirmed {when(request.paidAt)}</Step>}
              {request.completedAt && <Step tone="good">Done {when(request.completedAt)}</Step>}
              {request.cancelledAt && (
                <Step tone="neutral">
                  Cancelled {when(request.cancelledAt)}
                  {request.cancelledByName && request.cancelledBy !== request.discordUserId
                    ? ` by ${request.cancelledByName}`
                    : ""}
                  {request.cancelReason ? ` — ${request.cancelReason}` : ""}
                </Step>
              )}
            </ol>
          </section>
        </div>
      </main>

      <SiteFooter />
    </>
  );
}

function Step({ tone, children }: { tone: "good" | "neutral"; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-[var(--color-fg)]">
      <LeadDot tone={tone} />
      <span>{children}</span>
    </li>
  );
}

type Detail = NonNullable<Awaited<ReturnType<typeof getGenRequestFor>>>;

/** Anything handed back that's opened from the results panel. */
function hasResults(request: Detail): boolean {
  return (
    request.hmeDelivered > 0 ||
    request.targetDelivered > 0 ||
    request.bandaiLoginsDelivered > 0 ||
    request.bandaiEmailsDelivered > 0
  );
}

/** For the member: where their request stands and what they do next. */
function MemberNext({
  request,
  claimer,
  claimerPayment,
}: {
  request: Detail;
  claimer: string;
  claimerPayment: Awaited<ReturnType<typeof getStaffPayment>>;
}) {
  switch (request.status) {
    case "OPEN":
      return (
        <div className={`${PANEL} space-y-3 px-5 py-4`}>
          <p className="text-sm text-[var(--color-fg)]">
            {request.kind === "BANDAI"
              ? `Waiting for ${BANDAI_GEN_NAME} to claim it. The Okie bot will DM you when he does, and how to pay him.`
              : "Waiting for someone on the team to claim it. The Okie bot will DM you who it is and how to pay them."}
          </p>
          <GenWithdrawButton id={request.id} />
        </div>
      );
    case "CLAIMED":
      return (
        <div className={`${PANEL} px-5 py-4`}>
          <p className="text-sm font-semibold text-white">
            {claimer} claimed it — pay them {money(request.totalCents)} to get it started.
          </p>
          {claimerPayment && claimerPayment.handles.length > 0 && (
            <p className="mt-2 text-sm text-[var(--color-fg)]">
              {paymentLine(claimerPayment)}
              {claimerPayment.note && (
                <span className="block text-xs text-[var(--color-muted)]">{claimerPayment.note}</span>
              )}
            </p>
          )}
          <p className="mt-2 text-xs text-[var(--color-muted)]">
            They&rsquo;ll mark it paid once it arrives, and start then. Questions? DM {claimer} on
            Discord.
          </p>
        </div>
      );
    case "PAID":
      return (
        <div className={`${PANEL} px-5 py-4`}>
          <p className="text-sm font-semibold text-white">Payment confirmed — {claimer} is working on it.</p>
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            You&rsquo;ll get a DM from the Okie bot when it&rsquo;s done, and your results will be here.
          </p>
        </div>
      );
    case "COMPLETED":
      return (
        <div className={`${PANEL} px-5 py-4`}>
          <p className="text-sm font-semibold text-white">Done.</p>
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            {request.wantsPkc ? "Your Pokémon Center sign-ups are done. " : ""}
            {hasResults(request) ? "Your credentials are below." : ""}{" "}
            Questions? DM {claimer} on Discord.
          </p>
        </div>
      );
    case "CANCELLED":
      return (
        <div className={`${PANEL} px-5 py-4`}>
          <p className="text-sm font-semibold text-white">Cancelled.</p>
          {request.cancelReason && (
            <p className="mt-1 text-xs text-[var(--color-muted)]">{request.cancelReason}</p>
          )}
        </div>
      );
  }
}

/** For the team: where it stands, from their side. */
function StaffNext({
  request,
  isWorker,
  canClaim,
  claimer,
}: {
  request: Detail;
  isWorker: boolean;
  canClaim: boolean;
  claimer: string;
}) {
  const bandai = request.kind === "BANDAI";
  const progress = [
    bandai ? `${request.bandaiLoginsDelivered} of ${request.emailCount} Bandai logins` : null,
    bandai ? `${request.bandaiEmailsDelivered} of ${request.emailCount} email accounts` : null,
    request.emailSource === "HME" ? `${request.hmeDelivered} of ${request.emailCount} HMEs` : null,
    request.wantsTarget ? `${request.targetDelivered} of ${request.emailCount} Target logins` : null,
    request.wantsPkc ? (request.pkcDoneAt ? "PKC sign-ups done" : "PKC sign-ups not done") : null,
  ].filter(Boolean);

  switch (request.status) {
    case "OPEN":
      return (
        <p className="text-sm text-[var(--color-fg)]">
          {canClaim
            ? `Nobody has claimed this yet. Claiming DMs ${request.memberName} your payment info.`
            : `Waiting for ${BANDAI_GEN_NAME} to claim it; only he makes Premium Bandai accounts.`}
        </p>
      );
    case "CLAIMED":
      return (
        <p className="text-sm text-[var(--color-fg)]">
          {isWorker
            ? `Yours. Waiting for ${request.memberName} to pay ${money(request.totalCents)} — press Payment received once it's arrived.`
            : `Claimed by ${claimer}, waiting on payment.`}
        </p>
      );
    case "PAID":
      return (
        <p className="text-sm text-[var(--color-fg)]">
          {isWorker ? "Paid — over to you." : `Paid; ${claimer} is working on it.`}{" "}
          <span className="text-[var(--color-muted)]">{progress.join(" · ")}</span>
        </p>
      );
    case "COMPLETED":
      return (
        <p className="text-sm text-[var(--color-fg)]">
          Closed. <span className="text-[var(--color-muted)]">{progress.join(" · ")}</span>
        </p>
      );
    case "CANCELLED":
      return <p className="text-sm text-[var(--color-fg)]">Cancelled.</p>;
  }
}
