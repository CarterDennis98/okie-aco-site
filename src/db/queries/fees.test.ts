/**
 * Generation fees on the Charges lists, against the real database: which requests are fees at
 * all (claimed by someone, not cancelled, not free), how each reads, and the admin section's
 * filters. Marketplace fees are covered with the claims they come from, in
 * lib/marketplace/actions.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/db/client";
import { getAdminFees, getMemberFees, getSellerFees } from "@/db/queries/fees";
import type { Prisma } from "@/generated/prisma/client";

const canRun = Boolean(process.env.DATABASE_URL);

const MEMBER = "999900000000001601";
const STAFF = "999900000000001602";
const IDS = [MEMBER, STAFF];

async function cleanup() {
  await prisma.genRequest.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: IDS } } });
}

function request(patch: Partial<Prisma.GenRequestUncheckedCreateInput> = {}): Prisma.GenRequestUncheckedCreateInput {
  return {
    discordUserId: MEMBER,
    emailSource: "HME",
    emailCount: 10,
    wantsTarget: true,
    wantsPkc: false,
    hmeUnitCents: 50,
    targetUnitCents: 100,
    pkcUnitCents: 0,
    subtotalCents: 1500,
    totalCents: 1500,
    ...patch,
  };
}

describe.skipIf(!canRun)("Generation fees on the Charges lists", () => {
  beforeAll(async () => {
    await cleanup();
    await prisma.discordMember.createMany({
      data: [
        { discordUserId: MEMBER, username: "feespec-member", globalName: "Fee Member", roles: [] },
        { discordUserId: STAFF, username: "feespec-staff", roles: [] },
      ],
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("lists a request once it's claimed, owed to whoever claimed it until they mark it paid", async () => {
    const now = new Date();
    const taken = { claimedBy: STAFF, claimedAt: now };
    const [open, claimed, paid, done, cancelled, free] = await Promise.all([
      prisma.genRequest.create({ data: request() }),
      prisma.genRequest.create({ data: request({ status: "CLAIMED", ...taken }) }),
      prisma.genRequest.create({ data: request({ status: "PAID", ...taken, paidAt: now }) }),
      prisma.genRequest.create({ data: request({ status: "COMPLETED", ...taken, paidAt: now, completedAt: now }) }),
      prisma.genRequest.create({ data: request({ status: "CANCELLED", ...taken, cancelledAt: now }) }),
      prisma.genRequest.create({ data: request({ status: "CLAIMED", ...taken, totalCents: 0, discountCents: 1500 }) }),
    ]);

    const fees = new Map((await getMemberFees(MEMBER)).map((fee) => [fee.id, fee]));
    // Nobody's taken it, nothing's owed on it, or it was free: not a fee.
    expect(fees.has(open.id)).toBe(false);
    expect(fees.has(cancelled.id)).toBe(false);
    expect(fees.has(free.id)).toBe(false);
    expect(fees.get(claimed.id)).toMatchObject({
      kind: "generation",
      title: `Account request #${claimed.number}`,
      detail: "10 iCloud HMEs with Target accounts",
      href: `/dashboard/services/${claimed.id}`,
      memberName: "Fee Member",
      payeeId: STAFF,
      payeeName: "feespec-staff",
      status: "unpaid",
      owedCents: 1500,
      dueAt: null,
    });
    // Completing needs it paid first, so both read as paid.
    expect(fees.get(paid.id)).toMatchObject({ status: "paid", owedCents: 0, totalCents: 1500 });
    expect(fees.get(done.id)).toMatchObject({ status: "paid", owedCents: 0 });

    // The staffer's section: theirs, with the Charges page's filters.
    const owed = await getAdminFees({ payeeId: STAFF, filter: "unpaid" });
    expect(owed.rows.map((fee) => fee.id)).toEqual([claimed.id]);
    expect(owed.rows[0].detail).toBe("10 iCloud HMEs with Target accounts");
    expect(owed.totals).toMatchObject({ owedCents: 1500, owedCount: 1, sentCount: 0, paidCents: 3000, paidCount: 2 });
    // Nothing on a generation request is ever "sent": only a Marketplace buyer can say that.
    expect((await getAdminFees({ payeeId: STAFF, filter: "claimed" })).rows).toEqual([]);
    expect((await getAdminFees({ payeeId: STAFF, filter: "all", search: "fee mem" })).matching).toBe(3);
    expect((await getAdminFees({ payeeId: STAFF, filter: "all", search: "feespec-member" })).matching).toBe(3);
    expect((await getAdminFees({ payeeId: STAFF, filter: "all", search: "somebody else" })).rows).toEqual([]);
    // Dates are whole days in Central: none of these were claimed the day after tomorrow.
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    expect((await getAdminFees({ payeeId: STAFF, filter: "all", from: later })).rows).toEqual([]);
    expect((await getAdminFees({ payeeId: STAFF, filter: "all", to: later })).matching).toBe(3);

    // A staffer who sells too sees only Marketplace fees on their Selling tab: these three are
    // settled on the requests.
    const selling = await getSellerFees(STAFF, "all");
    expect(selling.rows).toEqual([]);
    expect(selling.totals).toMatchObject({ owedCount: 0, paidCount: 0 });
  });
});
