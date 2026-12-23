import Link from "next/link";
import { notFound } from "next/navigation";
import { DiscordContact } from "@/components/discord-contact";
import { MemberHeader } from "@/components/member-header";
import { CopyBox } from "@/components/services/copy-box";
import { GenResults } from "@/components/services/gen-results";
import { MemberInbox } from "@/components/services/member-inbox";
import { CancelMyRequest, StaffActions } from "@/components/services/request-actions";
import { UnsavedWork } from "@/components/services/unsaved-work";
import { BandaiWorkForm, WorkForm } from "@/components/services/work-form";
import { SiteFooter } from "@/components/site-shell";
import { PayTo } from "@/components/staff/pay-to";
import { PanelFacts } from "@/components/ui/facts";
import { Disclosure, History } from "@/components/ui/history";
import {
  LIST,
  LIST_PAD,
  MEMBER_PAGE,
  PAGE_TITLE,
  PANEL,
  SECTION_TITLE,
} from "@/components/ui/styles";
import {
  getGenRequestFor,
  getGenRequestMailboxes,
  type GenRequestDetail,
} from "@/db/queries/services";
import { getStaffPayment } from "@/db/queries/staff";
import { requireMember } from "@/lib/auth/guard";
import { BANDAI_GEN_NAME, genKindsOf, mayClaimKind } from "@/lib/auth/staff";
import { count, person } from "@/lib/format";
import { money } from "@/lib/money";
import { requestSummary } from "@/lib/services/messages";
import { BANDAI_LABEL, SERVICE_LABELS } from "@/lib/services/pricing";
import { statusWord } from "@/lib/services/status";
import { profilesHref } from "@/lib/vault/profile-tabs";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LINK = "underline decoration-[var(--color-edge-strong)] underline-offset-2 hover:text-white";

/**
 * One account request: what was asked for, where it stands, and what whoever is reading does next.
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

  const { status, memberName, emailCount } = request;
  const bandai = request.kind === "BANDAI";
  const isOwner = request.discordUserId === viewer.discordUserId;
  const asStaff = genKindsOf(viewer).includes(request.kind);
  const isWorker = asStaff && (request.claimedBy === viewer.discordUserId || viewer.isAdmin);
  const canClaim = mayClaimKind(viewer, request.kind);
  const inProgress = status === "CLAIMED" || status === "PAID";
  const working = status === "PAID" && isWorker;
  const claimer = request.claimerName ?? "the team";
  const title = requestSummary(request, isOwner ? "your" : "their");

  const [claimerPayment, myPayment, mailboxes] = await Promise.all([
    isOwner && status === "CLAIMED" && request.claimedBy
      ? getStaffPayment(request.claimedBy)
      : Promise.resolve(null),
    canClaim && status === "OPEN" ? getStaffPayment(viewer.discordUserId) : Promise.resolve(null),
    // Where the new accounts' codes land: for whoever is working it, while it's being worked.
    // Never on a Bandai request: peacemaker brings the email accounts, not the member.
    isWorker && inProgress && !bandai
      ? getGenRequestMailboxes(request.discordUserId)
      : Promise.resolve(null),
  ]);

  return (
    <>
      <MemberHeader viewer={viewer} />

      <main className={MEMBER_PAGE}>
        <Link
          href={isOwner ? profilesHref({ tab: "requests" }) : "/dashboard/services"}
          className="-my-3 inline-block py-3 text-sm text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)]"
        >
          ← {isOwner ? "Account requests" : "Services"}
        </Link>

        <UnsavedWork>
          <div className="mt-5 flex flex-col gap-x-12 gap-y-6 lg:flex-row lg:items-start lg:justify-between">
            <header className="min-w-0">
              <h1 className={`${PAGE_TITLE} break-words`}>{title}</h1>
              <div className="mt-4">
                <PanelFacts
                  facts={{
                    Request: `#${request.number}`,
                    Member: isOwner ? null : person(memberName, request.memberUsername),
                    "Claimed by":
                      request.claimedBy && request.claimedBy !== viewer.discordUserId
                        ? person(claimer, request.claimerUsername)
                        : null,
                    Status:
                      status === "OPEN" && bandai && !canClaim
                        ? `Waiting for ${BANDAI_GEN_NAME}`
                        : statusWord(request),
                    // On the card beside it while it's theirs to pay.
                    Total: isOwner && status === "CLAIMED" ? null : money(request.totalCents),
                    // The member's is a line of their price.
                    Special: isOwner ? null : request.specialName,
                    "Codes arrive in":
                      isOwner && (status === "OPEN" || inProgress) ? request.mailboxEmail : null,
                    Note: request.note,
                    // The member cancelling their own gives no reason.
                    "Why it was cancelled":
                      request.cancelledBy === request.discordUserId ? null : request.cancelReason,
                  }}
                />
              </div>
              <div className="mt-4 space-y-2 empty:hidden">
                {!isOwner && (
                  <DiscordContact
                    discordUserId={request.discordUserId}
                    name={memberName}
                    username={request.memberUsername}
                  />
                )}
                {isOwner && request.claimedBy && request.claimedBy !== viewer.discordUserId && (
                  <DiscordContact
                    discordUserId={request.claimedBy}
                    name={claimer}
                    username={request.claimerUsername}
                  />
                )}
              </div>
              {isOwner && status === "OPEN" && (
                <p className="mt-4 text-sm">
                  You’ll get a DM when someone claims it, with how to pay them.
                </p>
              )}
              {isOwner && status === "PAID" && (
                <p className="mt-4 text-sm">You’ll get a DM when it’s done.</p>
              )}
              {asStaff && <UndeliveredDm request={request} viewerId={viewer.discordUserId} />}
            </header>

            <div className="flex shrink-0 flex-col gap-6 lg:items-end">
              {asStaff ? (
                <StaffActions
                  request={{
                    id: request.id,
                    title,
                    memberName,
                    totalCents: request.totalCents,
                    status,
                  }}
                  isWorker={isWorker}
                  canClaim={canClaim}
                  payment={myPayment}
                  made={madeSoFar(request)}
                />
              ) : (
                status === "OPEN" && <CancelMyRequest id={request.id} />
              )}
              {isOwner && status === "CLAIMED" && (
                <section className={`${PANEL} w-full px-5 py-5 lg:w-96`}>
                  <h2 className="text-xl font-bold tracking-tight text-white">
                    Pay {claimer} {money(request.totalCents)}
                  </h2>
                  <div className="mt-4">
                    <PayTo name={claimer} payment={claimerPayment} />
                  </div>
                  <p className="mt-4 text-sm">{claimer} starts once it arrives.</p>
                </section>
              )}
            </div>
          </div>

          {working && (
            <section className="mt-10">
              <h2 className={`${SECTION_TITLE} min-h-11`}>Accounts made</h2>
              {bandai ? (
                <BandaiWorkForm
                  id={request.id}
                  count={emailCount}
                  savedLogins={request.bandaiLoginsDelivered}
                  savedEmails={request.bandaiEmailsDelivered}
                />
              ) : (
                <WorkForm
                  id={request.id}
                  number={request.number}
                  count={emailCount}
                  memberName={memberName}
                  wantsHmes={request.emailSource === "HME"}
                  wantsTarget={request.wantsTarget}
                  wantsPkc={request.wantsPkc}
                  ownEmails={request.ownEmails}
                  savedHmes={request.hmeEmails}
                  savedTargets={request.targetDelivered}
                  pkcDone={Boolean(request.pkcDoneAt)}
                />
              )}
            </section>
          )}
        </UnsavedWork>

        {mailboxes && (
          <MemberInbox
            requestId={request.id}
            memberName={memberName}
            picked={request.mailboxEmail}
            mailboxes={mailboxes}
          />
        )}

        {status === "COMPLETED" && (isOwner || isWorker) && hasResults(request) && (
          <section className="mt-10">
            <h2 className={`${SECTION_TITLE} min-h-11`}>
              {isOwner ? "Your accounts" : "Accounts made"}
            </h2>
            <GenResults id={request.id} number={request.number} />
            {isOwner && (request.targetDelivered > 0 || request.bandaiLoginsDelivered > 0) && (
              <p className="mt-4 text-sm">
                Add the ones you want to use on the{" "}
                <Link href="/dashboard/profiles" className={LINK}>
                  Profiles page
                </Link>
                .
              </p>
            )}
          </section>
        )}

        {isOwner && <Price request={request} />}

        {/* Beside the work while it's being worked. */}
        {request.ownEmails && !working && (
          <Disclosure title={isOwner ? "Your emails" : `${memberName}’s emails`}>
            <CopyBox
              label={`${count(emailCount)} emails`}
              text={request.ownEmails}
              filename={`okie-request-${request.number}-emails.txt`}
            />
          </Disclosure>
        )}

        <History rows={historyOf(request)} />
      </main>

      <SiteFooter />
    </>
  );
}

/** Anything handed back that's opened from the page: Pokémon Center sign-ups leave nothing. */
function hasResults(request: GenRequestDetail): boolean {
  return (
    request.hmeDelivered > 0 ||
    request.targetDelivered > 0 ||
    request.bandaiLoginsDelivered > 0 ||
    request.bandaiEmailsDelivered > 0
  );
}

/** What's saved of each thing asked for. */
function madeSoFar(request: GenRequestDetail): Record<string, { saved: number; of: number }> {
  const of = request.emailCount;
  return {
    ...(request.emailSource === "HME" && { HMEs: { saved: request.hmeDelivered, of } }),
    ...(request.wantsTarget && { "Target logins": { saved: request.targetDelivered, of } }),
    ...(request.wantsPkc && {
      [SERVICE_LABELS.pkc]: { saved: request.pkcDoneAt ? of : 0, of },
    }),
    ...(request.kind === "BANDAI" && {
      "Premium Bandai logins": { saved: request.bandaiLoginsDelivered, of },
      "Email account logins": { saved: request.bandaiEmailsDelivered, of },
    }),
  };
}

/** What the total is made of, where that's more than one thing. */
function Price({ request }: { request: GenRequestDetail }) {
  const { emailCount } = request;
  const lines: [label: string, unitCents: number][] = [
    ...(request.kind === "BANDAI"
      ? [[BANDAI_LABEL, request.bandaiUnitCents] as [string, number]]
      : []),
    ...(request.emailSource === "HME"
      ? [[SERVICE_LABELS.hme, request.hmeUnitCents] as [string, number]]
      : []),
    ...(request.wantsTarget
      ? [[SERVICE_LABELS.target, request.targetUnitCents] as [string, number]]
      : []),
    ...(request.wantsPkc ? [[SERVICE_LABELS.pkc, request.pkcUnitCents] as [string, number]] : []),
  ];
  if (lines.length === 1 && request.discountCents === 0) return null;
  return (
    <section className="mt-10">
      <h2 className={`${SECTION_TITLE} min-h-11`}>Price</h2>
      <div className={`${LIST} ${LIST_PAD} py-4`}>
        <PanelFacts
          facts={{
            ...Object.fromEntries(
              lines.map(([label, unit]) => [
                `${count(emailCount)} ${label} at ${money(unit)}`,
                money(emailCount * unit),
              ]),
            ),
            ...(request.discountCents > 0 && {
              [request.specialName ?? "Special"]: `−${money(request.discountCents)}`,
            }),
          }}
        />
      </div>
    </section>
  );
}

/** When the last DM about it didn't arrive, whoever is reading has to pass it on themselves. */
function UndeliveredDm({ request, viewerId }: { request: GenRequestDetail; viewerId: string }) {
  const last = request.dms[0];
  if (!last || last.status === "SENT" || last.status === "PENDING") return null;
  // A new Premium Bandai request is DMed to peacemaker; everything else to the member.
  const toMaker = last.kind === "gen_bandai_new";
  if (toMaker ? request.status !== "OPEN" : request.discordUserId === viewerId) return null;
  return (
    <p className="mt-4 text-sm text-[var(--color-warn)]">
      The Okie bot couldn’t DM {toMaker ? BANDAI_GEN_NAME : request.memberName} about this. Message
      them yourself.
    </p>
  );
}

function historyOf(request: GenRequestDetail) {
  const claimer = request.claimerName ?? "the team";
  const steps: [at: Date | null, what: string][] = [
    [request.createdAt, `Sent by ${request.memberName}`],
    [request.claimedAt, `Claimed by ${claimer}`],
    [request.paidAt, "Paid"],
    [request.completedAt, "Done"],
    [
      request.cancelledAt,
      request.cancelledByName ? `Cancelled by ${request.cancelledByName}` : "Cancelled",
    ],
  ];
  return steps.flatMap(([at, what]) =>
    at ? [{ at, what: <span className="text-white">{what}</span> }] : [],
  );
}
