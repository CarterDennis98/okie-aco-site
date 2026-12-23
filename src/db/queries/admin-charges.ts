import "server-only";

import { prisma } from "@/db/client";
import type { Prisma } from "@/generated/prisma/client";

/**
 * The operator's view of what is owed.
 *
 * Callers MUST have passed `requireAnyAdmin()` first -- nothing here re-checks, matching
 * the split used by the vault queries: a query module that quietly enforced
 * authorization would make it tempting to skip the guard on the page.
 *
 * SCOPED BY WHO IS OWED. Every read takes an optional `payeeId`: a runner's calls MUST
 * pass their own, so Chess sees the Crunchyroll charges owed to him and nothing of the
 * operator's; a full admin passes one only to filter, which is how the operator sees what
 * Chess is owed after a drop. See `payeeScope` in the charges page.
 *
 * Dry runs are excluded everywhere, same as the member side. A dry run is a preview the
 * operator did against real data; nobody was DMed and nobody owes anything, so counting
 * one here would inflate the outstanding balance with money that was never asked for.
 *
 * Filtering and paging happen in SQL, not after the fetch. A charges list grows without
 * bound -- one drop is ~60 bills -- and "load everything then slice" is the version that
 * works for a year and then quietly starts timing out.
 */

const REAL_RUNS = { run: { dryRun: false } } as const;

export type ChargeFilter = "claimed" | "unpaid" | "paid";

/** Rows read at first, and added by each "Show more". Big enough that a normal drop fits. */
export const PAGE_SIZE = 50;

export type ChargeQuery = {
  filter: ChargeFilter;
  /** Only bills owed to this person. Omitted: everyone's -- full admins only. */
  payeeId?: string;
  /** Matches the member's username or display name, case-insensitively. */
  search?: string;
  /** Only this drop's, by its name. */
  drop?: string;
  /** How many rows to read. */
  show?: number;
};

export type AdminChargeRow = {
  id: string;
  /** Who the member pays for this charge. */
  payeeId: string;
  username: string;
  displayName: string;
  dropLabel: string;
  totalCents: number;
  /** Recorded as received so far. Below the total on an unpaid row means part-paid. */
  paidCents: number;
  paidAt: Date | null;
  /** How the last payment recorded on it came. */
  paidMethod: string | null;
  paidClaimedAt: Date | null;
  /** What they said they sent, when less than the whole balance. */
  paidClaimedCents: number | null;
  paidClaimedMethod: string | null;
  paidClaimedNote: string | null;
  /** Issued by hand on this site rather than by /pas run, so there are no checkouts behind it. */
  adHoc: boolean;
};

export type AdminChargePage = {
  rows: AdminChargeRow[];
  /** How many match, read or not. */
  total: number;
  /** What is still owed across every match, not just the rows read. */
  owedCents: number;
};

const STATUS: Record<ChargeFilter, Prisma.PasBillWhereInput> = {
  claimed: { paidAt: null, paidClaimedAt: { not: null } },
  unpaid: { paidAt: null },
  paid: { paidAt: { not: null } },
};

/** The payee predicate, or nothing. One helper so no read can spell it differently. */
function owedTo(payeeId: string | undefined): Prisma.PasBillWhereInput {
  return payeeId ? { payeeId } : {};
}

function buildWhere(query: ChargeQuery): Prisma.PasBillWhereInput {
  const search = query.search?.trim();

  return {
    ...STATUS[query.filter],
    ...owedTo(query.payeeId),
    run: { dryRun: false, ...(query.drop ? { dropLabel: query.drop } : {}) },
    ...(search
      ? {
          member: {
            OR: [
              { username: { contains: search, mode: "insensitive" } },
              { globalName: { contains: search, mode: "insensitive" } },
            ],
          },
        }
      : {}),
  };
}

/**
 * Sort order, per tab.
 *
 *   claimed  a queue: whoever has been waiting longest is dealt with first.
 *   paid     newest drop first. Ordering by when the button was clicked put a charge
 *            settled today above a whole newer drop, which reads as out of order.
 *   unpaid   claims first (oldest waiting), then newest drop. `nulls: "last"` does the
 *            grouping: every unclaimed row has a null `paidClaimedAt`, so they tie on
 *            that key and fall through to the drop date.
 *
 * The last key is always the drop date descending, which is what makes the grouping
 * readable -- within any status band, the newest drop is on top.
 */
function orderFor(filter: ChargeFilter): Prisma.PasBillOrderByWithRelationInput[] {
  const byDrop: Prisma.PasBillOrderByWithRelationInput[] = [
    { run: { windowStart: "desc" } },
    { createdAt: "desc" },
  ];

  switch (filter) {
    case "claimed":
      return [{ paidClaimedAt: "asc" }, ...byDrop];
    case "paid":
      return byDrop;
    case "unpaid":
      return [{ paidClaimedAt: { sort: "asc", nulls: "last" } }, ...byDrop];
  }
}

export async function getAdminCharges(query: ChargeQuery): Promise<AdminChargePage> {
  const where = buildWhere(query);

  const [total, aggregate, bills] = await Promise.all([
    prisma.pasBill.count({ where }),
    // Both columns, because what is owed is the DIFFERENCE: half of $42 paid is $21 still to chase.
    prisma.pasBill.aggregate({ where, _sum: { totalCents: true, paidCents: true } }),
    prisma.pasBill.findMany({
      where,
      select: {
        id: true,
        payeeId: true,
        totalCents: true,
        paidCents: true,
        paidAt: true,
        paidClaimedAt: true,
        paidClaimedCents: true,
        paidClaimedMethod: true,
        paidClaimedNote: true,
        member: { select: { username: true, globalName: true } },
        run: { select: { dropLabel: true, adHoc: true } },
        payments: { orderBy: { recordedAt: "desc" }, take: 1, select: { method: true } },
      },
      orderBy: orderFor(query.filter),
      take: query.show ?? PAGE_SIZE,
    }),
  ]);

  return {
    rows: bills.map((b) => ({
      id: b.id,
      payeeId: b.payeeId,
      username: b.member.username,
      displayName: b.member.globalName ?? b.member.username,
      dropLabel: b.run.dropLabel,
      totalCents: b.totalCents,
      paidCents: b.paidCents,
      paidAt: b.paidAt,
      paidMethod: b.payments[0]?.method ?? null,
      paidClaimedAt: b.paidClaimedAt,
      paidClaimedCents: b.paidClaimedCents,
      paidClaimedMethod: b.paidClaimedMethod,
      paidClaimedNote: b.paidClaimedNote,
      adHoc: b.run.adHoc,
    })),
    total,
    owedCents: Math.max(0, (aggregate._sum.totalCents ?? 0) - (aggregate._sum.paidCents ?? 0)),
  };
}

/**
 * The newest drops that have produced a real bill, by name, for the drop filter. One name for
 * every fee issued by hand on the same retailer and day, though each has a run of its own.
 */
export async function getDropLabels(payeeId?: string): Promise<string[]> {
  const runs = await prisma.pasRun.findMany({
    // A drop only counts when it billed something owed to this payee -- otherwise Chess would be
    // offered a Target night he has no charges in.
    where: { dryRun: false, bills: { some: owedTo(payeeId) } },
    select: { dropLabel: true },
    distinct: ["dropLabel"],
    orderBy: { windowStart: "desc" },
    take: 50,
  });
  return runs.map((run) => run.dropLabel);
}

/**
 * How many claims are waiting on the operator, for the nav badge.
 *
 * Unlike the rest of this module, this one is called from a page guarded by
 * `requireMember()` rather than `requireAdmin()` -- the dashboard header renders it only
 * for someone with an admin area, which is re-derived per request from the env allowlist.
 * It returns a single integer and nothing member-identifying, so the blast radius of a
 * caller forgetting the check is a number, not a name.
 *
 * A runner's badge counts only the claims on charges owed to them.
 */
export async function getPendingConfirmationCount(payeeId?: string): Promise<number> {
  return prisma.pasBill.count({
    where: { ...REAL_RUNS, ...owedTo(payeeId), paidAt: null, paidClaimedAt: { not: null } },
  });
}

/**
 * Everyone a real bill is owed to, for a full admin's "owed to" filter.
 *
 * Read from the bills rather than a list of payees: a filter tab for somebody nobody owes
 * anything is noise, and one missing for somebody who IS owed would hide their money.
 */
export async function getChargePayees(): Promise<string[]> {
  const groups = await prisma.pasBill.groupBy({
    by: ["payeeId"],
    where: REAL_RUNS,
    _count: { _all: true },
    orderBy: { _count: { payeeId: "desc" } },
  });
  return groups.map((g) => g.payeeId);
}
