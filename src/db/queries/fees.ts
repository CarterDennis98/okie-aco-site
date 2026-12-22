import { prisma } from "@/db/client";
import { marketSiteLabel, productTitle } from "@/lib/marketplace/listing-input";
import { fromZonedInput } from "@/lib/raffles/time";
import { requestSummary } from "@/lib/services/messages";

/**
 * Generation and Marketplace fees, as the Charges lists show them beside the PAS charges: the
 * member dashboard's own list, and a section of /admin/charges. A seller's Marketplace fees are
 * listed for them on their own Selling tab too.
 *
 * Neither is a PasBill. A generation fee is owed to whoever on the Services team claimed the
 * request, a Marketplace fee to the seller whose wins were claimed, and each is settled on its
 * own page -- the request, the claim -- by the person it's owed to. These lists only read them;
 * every row links to where it's settled.
 *
 * Cancelled ones aren't fees: nothing is owed on a cancelled request or claim. Nor are free
 * ones -- a $0 "charge" would only ask to be paid.
 */

export type FeeStatus = "unpaid" | "sent" | "paid";

export type FeeRow = {
  kind: "generation" | "marketplace";
  /** The request's id, or the claim batch's. */
  id: string;
  href: string;
  /** "Account generation #12", "2 wins of 30th Celebration ETB" */
  title: string;
  /** "10 iCloud HMEs + Target accounts", "Marketplace · Target" */
  detail: string;
  /** Marketplace: where the win was. Null for generation, which can be for several. */
  site: string | null;
  memberId: string;
  memberName: string;
  /** Their Discord username, which the admin search matches as well as the name. */
  memberUsername: string;
  payeeId: string;
  payeeName: string;
  totalCents: number;
  /** What's still owed: the total until it's confirmed paid, then 0. */
  owedCents: number;
  /** "sent": the buyer pressed Mark paid, and the seller hasn't said it arrived. */
  status: FeeStatus;
  /** When it became owed: the request was claimed, or the wins were. */
  date: Date;
  /** Marketplace: the listing's deadline, which the fee is due by. */
  dueAt: Date | null;
};

/** The most either list reads of each kind; a member, or the whole team, has far fewer. */
const READ_LIMIT = 1000;

type Scope = {
  /** Fees this member owes. */
  memberId?: string;
  /** Fees owed to this person. */
  payeeId?: string;
  /** How a request's own emails are said: "your own" to the member, "their own" to the team. */
  whose: "your" | "their";
};

async function readFees(scope: Scope): Promise<FeeRow[]> {
  const [requests, claims] = await Promise.all([
    prisma.genRequest.findMany({
      where: {
        status: { in: ["CLAIMED", "PAID", "COMPLETED"] },
        totalCents: { gt: 0 },
        ...(scope.memberId ? { discordUserId: scope.memberId } : {}),
        claimedBy: scope.payeeId ?? { not: null },
      },
      orderBy: [{ claimedAt: "desc" }, { id: "asc" }],
      take: READ_LIMIT,
      select: {
        id: true,
        number: true,
        discordUserId: true,
        kind: true,
        emailSource: true,
        emailCount: true,
        wantsTarget: true,
        wantsPkc: true,
        totalCents: true,
        status: true,
        claimedBy: true,
        claimedAt: true,
        createdAt: true,
        paidAt: true,
      },
    }),
    prisma.marketClaim.findMany({
      where: {
        status: { not: "CANCELLED" },
        feeCents: { gt: 0 },
        ...(scope.memberId ? { buyerId: scope.memberId } : {}),
        ...(scope.payeeId ? { listing: { sellerId: scope.payeeId } } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: READ_LIMIT,
      select: {
        batchId: true,
        buyerId: true,
        feeCents: true,
        feePaidAt: true,
        buyerPaidAt: true,
        createdAt: true,
        listing: { select: { sellerId: true, siteKey: true, name: true, setName: true, qty: true, deadline: true } },
      },
    }),
  ]);

  const ids = new Set<string>();
  for (const r of requests) ids.add(r.discordUserId).add(r.claimedBy!);
  for (const c of claims) ids.add(c.buyerId).add(c.listing.sellerId);
  const members = ids.size
    ? await prisma.discordMember.findMany({
        where: { discordUserId: { in: [...ids] } },
        select: { discordUserId: true, username: true, globalName: true },
      })
    : [];
  const byId = new Map(members.map((m) => [m.discordUserId, m]));
  const nameOf = (id: string) => {
    const m = byId.get(id);
    return m ? (m.globalName ?? m.username) : id;
  };
  const usernameOf = (id: string) => byId.get(id)?.username ?? id;

  const rows: FeeRow[] = requests.map((r) => {
    // PAID and COMPLETED both mean the staffer confirmed it: completing needs it paid first.
    const paid = r.status !== "CLAIMED";
    return {
      kind: "generation",
      id: r.id,
      href: `/dashboard/services/${r.id}`,
      title: r.kind === "BANDAI" ? `Premium Bandai request #${r.number}` : `Account generation #${r.number}`,
      detail: requestSummary(r, scope.whose),
      site: null,
      memberId: r.discordUserId,
      memberName: nameOf(r.discordUserId),
      memberUsername: usernameOf(r.discordUserId),
      payeeId: r.claimedBy!,
      payeeName: nameOf(r.claimedBy!),
      totalCents: r.totalCents,
      owedCents: paid ? 0 : r.totalCents,
      status: paid ? "paid" : "unpaid",
      date: r.claimedAt ?? r.createdAt,
      dueAt: null,
    };
  });

  // A claim batch is one fee: the wins claimed together, paid together.
  const batches = Map.groupBy(claims, (c) => c.batchId);
  for (const [batchId, list] of batches) {
    const first = list[0];
    const unpaid = list.filter((c) => !c.feePaidAt);
    const { listing } = first;
    rows.push({
      kind: "marketplace",
      id: batchId,
      href: `/dashboard/marketplace/claims/${batchId}`,
      title: `${list.length > 1 ? `${list.length} wins of ` : ""}${listing.qty > 1 ? `${listing.qty} × ` : ""}${productTitle(listing)}`,
      detail: `Marketplace · ${marketSiteLabel(listing.siteKey)}`,
      site: listing.siteKey,
      memberId: first.buyerId,
      memberName: nameOf(first.buyerId),
      memberUsername: usernameOf(first.buyerId),
      payeeId: listing.sellerId,
      payeeName: nameOf(listing.sellerId),
      totalCents: list.reduce((sum, c) => sum + c.feeCents, 0),
      owedCents: unpaid.reduce((sum, c) => sum + c.feeCents, 0),
      status: unpaid.length === 0 ? "paid" : unpaid.every((c) => c.buyerPaidAt) ? "sent" : "unpaid",
      date: first.createdAt,
      dueAt: listing.deadline,
    });
  }

  return rows.sort((a, b) => b.date.getTime() - a.date.getTime() || a.id.localeCompare(b.id));
}

/** A member's own Generation and Marketplace fees, newest first. */
export async function getMemberFees(discordUserId: string): Promise<FeeRow[]> {
  return readFees({ memberId: discordUserId, whose: "your" });
}

/** The PAS list's filter keys, read the same way: "claimed" is the ones marked sent. */
export type FeeFilter = "claimed" | "unpaid" | "paid" | "all";

const FILTER_STATUSES: Record<FeeFilter, FeeStatus[]> = {
  claimed: ["sent"],
  unpaid: ["unpaid", "sent"],
  paid: ["paid"],
  all: ["unpaid", "sent", "paid"],
};

export type FeeTotals = {
  /** Still owed, marked sent or not. */
  owedCents: number;
  owedCount: number;
  /** Of those, the ones the buyer marked sent. */
  sentCents: number;
  sentCount: number;
  paidCents: number;
  paidCount: number;
};

/** Fees owed to someone, as a list shows them: the admin section's, or a seller's own. */
export type FeeList = {
  rows: FeeRow[];
  /** How many match the filters, before the list's cap. */
  matching: number;
  /** Over everything in scope, whatever the filters: the PAS tiles work the same way. */
  totals: FeeTotals;
};

/** Either list shows this many, newest first, and says when there are more. */
export const FEE_LIST_LIMIT = 100;

/** Midnight in Central at the start of a "YYYY-MM-DD" day, the zone every date on the site is in. */
function centralDayStart(day: string): Date | null {
  return fromZonedInput(`${day}T00:00`);
}

function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

type ListQuery = {
  filter: FeeFilter;
  /** Any part of the owing member's name or Discord username. */
  search?: string;
  /** "YYYY-MM-DD", inclusive: the day it became owed, in Central. */
  from?: string;
  to?: string;
};

/**
 * The team's view: fees owed to `payeeId`, or everyone's for a full admin (undefined), with the
 * Charges page's own filters -- status, member, and dates (the day it became owed, in Central).
 */
export async function getAdminFees(query: ListQuery & { payeeId?: string }): Promise<FeeList> {
  return listFees(await readFees({ payeeId: query.payeeId, whose: "their" }), query);
}

/**
 * A seller's own list, on the Marketplace's Selling tab: the Marketplace fees owed to them, with
 * the same totals and status filter. Not generation fees, for a seller on Services too: those
 * are settled on each request, from the Services page.
 */
export async function getSellerFees(sellerId: string, filter: FeeFilter): Promise<FeeList> {
  const all = await readFees({ payeeId: sellerId, whose: "their" });
  return listFees(
    all.filter((row) => row.kind === "marketplace"),
    { filter },
  );
}

/** Totals over every row in scope, then the rows the filters keep, newest first, capped. */
function listFees(all: FeeRow[], query: ListQuery): FeeList {
  const totals: FeeTotals = { owedCents: 0, owedCount: 0, sentCents: 0, sentCount: 0, paidCents: 0, paidCount: 0 };
  for (const row of all) {
    if (row.status === "paid") {
      totals.paidCents += row.totalCents;
      totals.paidCount += 1;
      continue;
    }
    totals.owedCents += row.owedCents;
    totals.owedCount += 1;
    if (row.status === "sent") {
      totals.sentCents += row.owedCents;
      totals.sentCount += 1;
    }
  }

  const statuses = FILTER_STATUSES[query.filter];
  const needle = query.search?.trim().toLowerCase();
  const start = query.from ? centralDayStart(query.from) : null;
  const end = query.to ? centralDayStart(nextDay(query.to)) : null;
  const matching = all.filter(
    (row) =>
      statuses.includes(row.status) &&
      (!needle || row.memberName.toLowerCase().includes(needle) || row.memberUsername.toLowerCase().includes(needle)) &&
      (!start || row.date >= start) &&
      (!end || row.date < end),
  );
  return { rows: matching.slice(0, FEE_LIST_LIMIT), matching: matching.length, totals };
}
