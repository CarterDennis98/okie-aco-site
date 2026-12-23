/**
 * Generation fees on the Charges lists, against the real database: which requests are fees at
 * all (claimed by someone, not cancelled, not free), how each reads, and the admin section's
 * filters. Marketplace fees are covered with the claims they come from, in
 * lib/marketplace/actions.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/db/client";
import { getAdminFees, getMemberFees } from "@/db/queries/fees";
import type { Prisma } from "@/generated/prisma/client";

const canRun = Boolean(process.env.DATABASE_URL);

const MEMBER = "999900000000001601";
const STAFF = "999900000000001602";
const IDS = [MEMBER, STAFF];

async function cleanup() {
  await prisma.genRequest.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: IDS } } });
}

function request(
  patch: Partial<Prisma.GenRequestUncheckedCreateInput> = {},
): Prisma.GenRequestUncheckedCreateInput {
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
      prisma.genRequest.create({
        data: request({ status: "COMPLETED", ...taken, paidAt: now, completedAt: now }),
      }),
      prisma.genRequest.create({
        data: request({ status: "CANCELLED", ...taken, cancelledAt: now }),
      }),
      prisma.genRequest.create({
        data: request({ status: "CLAIMED", ...taken, totalCents: 0, discountCents: 1500 }),
      }),
    ]);

    const fees = new Map((await getMemberFees(MEMBER)).map((fee) => [fee.id, fee]));
    // Nobody's taken it, nothing's owed on it, or it was free: not a fee.
    expect(fees.has(open.id)).toBe(false);
    expect(fees.has(cancelled.id)).toBe(false);
    expect(fees.has(free.id)).toBe(false);
    expect(fees.get(claimed.id)).toMatchObject({
      kind: "generation",
      title: `Account request #${claimed.number}`,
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
    expect(owed.map((fee) => fee.id)).toEqual([claimed.id]);
    // Nothing on a generation request is ever "sent": only a Marketplace buyer can say that.
    expect(await getAdminFees({ payeeId: STAFF, filter: "claimed" })).toEqual([]);
    const settled = (search: string) => getAdminFees({ payeeId: STAFF, filter: "paid", search });
    expect(await settled("fee mem")).toHaveLength(2);
    expect(await settled("feespec-member")).toHaveLength(2);
    expect(await settled("somebody else")).toEqual([]);
  });
});
