import "server-only";

import { prisma } from "@/db/client";
import type { DeliveryStatus, GenKind, GenStatus } from "@/generated/prisma/enums";
import type { Viewer } from "@/lib/auth/guard";
import { genKindsOf } from "@/lib/auth/staff";
import { DEFAULT_PRICES, type GenPrices, type GenSpecialRule } from "@/lib/services/pricing";
import { providerForEmail } from "@/lib/vault/email-providers";

/**
 * Reads for generation services.
 *
 * Member reads take `discordUserId` from the guard, like every member query. The one read that
 * takes an id from the URL -- a request's own page -- carries both predicates for a member
 * (`{ id, discordUserId }`), so a guessed id is a missing one. Staff see every request of the
 * kinds they work (auth/staff.ts genKindsOf): the Services team theirs, peacemaker the Premium
 * Bandai ones, a full admin both.
 *
 * Nothing here decrypts. The Target and Bandai logins are never selected: a page learns only
 * how many there are, and the plaintext comes out through an action that logs the reveal.
 */

export async function getGenPricing(): Promise<GenPrices> {
  const row = await prisma.genPricing.findUnique({ where: { id: 1 } });
  if (!row) return { ...DEFAULT_PRICES };
  return {
    hmeCents: row.hmeCents,
    targetCents: row.targetCents,
    pkcCents: row.pkcCents,
    maxEmails: row.maxEmails,
  };
}

export async function getGenSpecials(activeOnly: boolean): Promise<GenSpecialRule[]> {
  const rows = await prisma.genSpecial.findMany({
    where: activeOnly ? { active: true } : undefined,
    orderBy: [{ active: "desc" }, { createdAt: "asc" }],
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    requiresHme: row.requiresHme,
    requiresTarget: row.requiresTarget,
    requiresPkc: row.requiresPkc,
    minEmails: row.minEmails,
    kind: row.kind,
    value: row.value,
    active: row.active,
  }));
}

/** A request as a list shows it. */
export type GenRequestRow = {
  id: string;
  number: number;
  discordUserId: string;
  memberName: string;
  kind: GenKind;
  /** Null on a Bandai request: peacemaker brings the email accounts. */
  emailSource: "HME" | "OWN" | null;
  emailCount: number;
  wantsTarget: boolean;
  wantsPkc: boolean;
  totalCents: number;
  specialName: string | null;
  status: GenStatus;
  claimedBy: string | null;
  claimerName: string | null;
  createdAt: Date;
  claimedAt: Date | null;
  paidAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
};

const ROW_SELECT = {
  id: true,
  number: true,
  discordUserId: true,
  kind: true,
  emailSource: true,
  emailCount: true,
  wantsTarget: true,
  wantsPkc: true,
  totalCents: true,
  specialName: true,
  status: true,
  claimedBy: true,
  createdAt: true,
  claimedAt: true,
  paidAt: true,
  completedAt: true,
  cancelledAt: true,
  member: { select: { username: true, globalName: true } },
} as const;

type RawRow = {
  id: string;
  number: number;
  discordUserId: string;
  kind: GenKind;
  emailSource: "HME" | "OWN" | null;
  emailCount: number;
  wantsTarget: boolean;
  wantsPkc: boolean;
  totalCents: number;
  specialName: string | null;
  status: GenStatus;
  claimedBy: string | null;
  createdAt: Date;
  claimedAt: Date | null;
  paidAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  member: { username: string; globalName: string | null };
};

async function withClaimerNames(rows: RawRow[]): Promise<GenRequestRow[]> {
  const claimers = [...new Set(rows.map((r) => r.claimedBy).filter((id): id is string => !!id))];
  const names = new Map(
    (claimers.length
      ? await prisma.discordMember.findMany({
          where: { discordUserId: { in: claimers } },
          select: { discordUserId: true, username: true, globalName: true },
        })
      : []
    ).map((m) => [m.discordUserId, m.globalName ?? m.username]),
  );
  return rows.map(({ member, ...row }) => ({
    ...row,
    memberName: member.globalName ?? member.username,
    claimerName: row.claimedBy ? (names.get(row.claimedBy) ?? row.claimedBy) : null,
  }));
}

/** A member's own requests, newest first. */
export async function getMemberGenRequests(discordUserId: string): Promise<GenRequestRow[]> {
  const rows = await prisma.genRequest.findMany({
    where: { discordUserId },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: ROW_SELECT,
  });
  return withClaimerNames(rows);
}

export type GenQueue = {
  /** Waiting for someone, oldest first. */
  open: GenRequestRow[];
  /** Claimed or paid, not yet done -- everyone's, the viewer's first. */
  active: GenRequestRow[];
  /** Done or cancelled, newest first, the last 50. */
  closed: GenRequestRow[];
};

/**
 * One kind's queue: the Services team's, or peacemaker's Premium Bandai requests. Callers have
 * passed requireGenWorker() and checked the viewer works this kind.
 */
export async function getGenQueue(viewerId: string, kind: GenKind): Promise<GenQueue> {
  const [open, active, closed] = await Promise.all([
    prisma.genRequest.findMany({
      where: { kind, status: "OPEN" },
      orderBy: { createdAt: "asc" },
      select: ROW_SELECT,
    }),
    prisma.genRequest.findMany({
      where: { kind, status: { in: ["CLAIMED", "PAID"] } },
      orderBy: { claimedAt: "asc" },
      select: ROW_SELECT,
    }),
    prisma.genRequest.findMany({
      where: { kind, status: { in: ["COMPLETED", "CANCELLED"] } },
      orderBy: { updatedAt: "desc" },
      take: 50,
      select: ROW_SELECT,
    }),
  ]);
  const mineFirst = [...active].sort(
    (a, b) => Number(b.claimedBy === viewerId) - Number(a.claimedBy === viewerId),
  );
  const [openRows, activeRows, closedRows] = await Promise.all([
    withClaimerNames(open),
    withClaimerNames(mineFirst),
    withClaimerNames(closed),
  ]);
  return { open: openRows, active: activeRows, closed: closedRows };
}

/**
 * What the Services nav badge counts: requests nobody has claimed, of the kinds the viewer can
 * claim (auth/staff.ts claimableKindsOf) -- so a full admin isn't nagged about Bandai ones.
 */
export async function getOpenGenCount(kinds: readonly GenKind[]): Promise<number> {
  if (kinds.length === 0) return 0;
  return prisma.genRequest.count({ where: { status: "OPEN", kind: { in: [...kinds] } } });
}

/** How many of a team member's own claimed requests still need them. */
export async function getMyActiveGenCount(discordUserId: string): Promise<number> {
  return prisma.genRequest.count({
    where: { claimedBy: discordUserId, status: { in: ["CLAIMED", "PAID"] } },
  });
}

export type GenRequestDetail = GenRequestRow & {
  ownEmails: string | null;
  note: string | null;
  /** The inbox the member picked for the codes. Null on requests from before the form asked. */
  mailboxEmail: string | null;
  hmeUnitCents: number;
  targetUnitCents: number;
  pkcUnitCents: number;
  bandaiUnitCents: number;
  subtotalCents: number;
  discountCents: number;
  cancelledBy: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  paidMarkedBy: string | null;
  hmeEmails: string | null;
  hmeDelivered: number;
  targetDelivered: number;
  pkcDoneAt: Date | null;
  bandaiEmailsDelivered: number;
  bandaiLoginsDelivered: number;
  /** The last DM of each kind about this request, and whether it arrived. */
  dms: { kind: string; status: DeliveryStatus; createdAt: Date }[];
};

/**
 * One request, for its page: the member's own, or any of the kinds they work for staff. Null
 * for anything else, which the page turns into a 404.
 */
export async function getGenRequestFor(
  id: string,
  viewer: Pick<Viewer, "discordUserId" | "isServices" | "isAdmin">,
): Promise<GenRequestDetail | null> {
  const kinds = genKindsOf(viewer);
  const row = await prisma.genRequest.findFirst({
    where:
      kinds.length > 0
        ? { id, OR: [{ kind: { in: kinds } }, { discordUserId: viewer.discordUserId }] }
        : { id, discordUserId: viewer.discordUserId },
    select: {
      ...ROW_SELECT,
      ownEmails: true,
      note: true,
      mailboxEmail: true,
      hmeUnitCents: true,
      targetUnitCents: true,
      pkcUnitCents: true,
      bandaiUnitCents: true,
      subtotalCents: true,
      discountCents: true,
      cancelledBy: true,
      cancelReason: true,
      paidMarkedBy: true,
      hmeEmails: true,
      hmeDelivered: true,
      targetDelivered: true,
      pkcDoneAt: true,
      bandaiEmailsDelivered: true,
      bandaiLoginsDelivered: true,
    },
  });
  if (!row) return null;

  const [[named], dms, canceller] = await Promise.all([
    withClaimerNames([row]),
    prisma.discordDm.findMany({
      where: { entityId: row.id },
      orderBy: { createdAt: "desc" },
      select: { kind: true, status: true, createdAt: true },
    }),
    row.cancelledBy
      ? prisma.discordMember.findUnique({
          where: { discordUserId: row.cancelledBy },
          select: { username: true, globalName: true },
        })
      : Promise.resolve(null),
  ]);
  const latest = new Map<string, (typeof dms)[number]>();
  for (const dm of dms) if (!latest.has(dm.kind)) latest.set(dm.kind, dm);

  return {
    ...named,
    ownEmails: row.ownEmails,
    note: row.note,
    mailboxEmail: row.mailboxEmail,
    hmeUnitCents: row.hmeUnitCents,
    targetUnitCents: row.targetUnitCents,
    pkcUnitCents: row.pkcUnitCents,
    bandaiUnitCents: row.bandaiUnitCents,
    subtotalCents: row.subtotalCents,
    discountCents: row.discountCents,
    cancelledBy: row.cancelledBy,
    cancelledByName: canceller ? (canceller.globalName ?? canceller.username) : row.cancelledBy,
    cancelReason: row.cancelReason,
    paidMarkedBy: row.paidMarkedBy,
    hmeEmails: row.hmeEmails,
    hmeDelivered: row.hmeDelivered,
    targetDelivered: row.targetDelivered,
    pkcDoneAt: row.pkcDoneAt,
    bandaiEmailsDelivered: row.bandaiEmailsDelivered,
    bandaiLoginsDelivered: row.bandaiLoginsDelivered,
    dms: [...latest.values()],
  };
}

export type GenMailbox = {
  email: string;
  /** Addresses that forward into it, so codes sent to them land here too. */
  aliases: string[];
  /** The saved server, or the provider's for its domain; null when found from DNS at login. */
  imapHost: string | null;
  imapPort: number;
  verifiedAt: Date | null;
  lastError: string | null;
};

/**
 * The requester's IMAP mailboxes, for whoever is working their request: where the verification
 * codes for the accounts being made will land. No passwords -- those come only through the
 * audited reveal (revealGenMailboxPassword).
 */
export async function getGenRequestMailboxes(memberId: string): Promise<GenMailbox[]> {
  const rows = await prisma.emailCredential.findMany({
    where: { discordUserId: memberId },
    orderBy: { email: "asc" },
    select: {
      email: true,
      imapHost: true,
      imapPort: true,
      verifiedAt: true,
      lastError: true,
      aliases: { select: { email: true }, orderBy: { email: "asc" } },
    },
  });
  return rows.map((row) => {
    const provider = providerForEmail(row.email);
    return {
      email: row.email,
      aliases: row.aliases.map((alias) => alias.email),
      imapHost: row.imapHost ?? provider?.imapHost ?? null,
      imapPort: row.imapPort ?? provider?.imapPort ?? 993,
      verifiedAt: row.verifiedAt,
      lastError: row.lastError,
    };
  });
}
