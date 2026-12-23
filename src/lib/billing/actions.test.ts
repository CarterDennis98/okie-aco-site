/**
 * A member marking a charge paid, and taking it back.
 *
 * Faked: who is signed in (the guard reads a session cookie that can't exist outside a
 * request), the Discord ping, and Next's cache revalidation. Everything else is the real
 * database.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import { claimBillPaid, unclaimBillPaid } from "@/lib/billing/actions";

const asking = vi.hoisted(() => ({ discordUserId: "" }));

vi.mock("@/lib/auth/guard", () => ({
  requireMember: async () => ({ ...asking, displayName: "Member" }),
}));
vi.mock("@/lib/billing/notify", () => ({ notifyPaymentClaim: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const canRun = Boolean(process.env.DATABASE_URL);

const MEMBER = "999900000000000411";
const OTHER = "999900000000000412";
const SESSION = "mark-paid-spec";

let billId = "";

const cleanup = async () => {
  await prisma.pasRun.deleteMany({ where: { sessionId: SESSION } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: [MEMBER, OTHER] } } });
};

function send(
  action: typeof claimBillPaid,
  fields: Record<string, string> = {},
  as: string = MEMBER,
) {
  asking.discordUserId = as;
  const form = new FormData();
  for (const [key, value] of Object.entries({ billId, ...fields })) form.set(key, value);
  return action(form);
}

const claim = () =>
  prisma.pasBill.findUniqueOrThrow({
    where: { id: billId },
    select: {
      paidClaimedAt: true,
      paidClaimedCents: true,
      paidClaimedMethod: true,
      paidClaimedNote: true,
    },
  });

const NONE = {
  paidClaimedAt: null,
  paidClaimedCents: null,
  paidClaimedMethod: null,
  paidClaimedNote: null,
};

describe.skipIf(!canRun)("marking a charge paid", () => {
  beforeAll(async () => {
    await cleanup();
    await prisma.discordMember.createMany({
      data: [
        { discordUserId: MEMBER, username: "mark-paid", roles: [] },
        { discordUserId: OTHER, username: "mark-paid-other", roles: [] },
      ],
    });
    const run = await prisma.pasRun.create({
      data: {
        sessionId: SESSION,
        windowStart: new Date(),
        windowEnd: new Date(),
        dropLabel: "12/18/2026",
        dryRun: false,
        operatorId: OTHER,
        bills: {
          create: {
            discordUserId: MEMBER,
            payeeId: OTHER,
            subtotalCents: 4000,
            totalCents: 4000,
          },
        },
      },
      select: { bills: { select: { id: true } } },
    });
    billId = run.bills[0].id;
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("leaves nothing behind when part of it is marked paid, then unpaid", async () => {
    expect(await send(claimBillPaid, { method: "zelle", amount: "25", note: "juniper" })).toEqual({
      ok: true,
    });
    expect(await claim()).toMatchObject({
      paidClaimedCents: 2500,
      paidClaimedMethod: "zelle",
      paidClaimedNote: "juniper",
    });

    // The amount used to stay, and the admin's form opened on it instead of the whole charge.
    expect(await send(unclaimBillPaid)).toEqual({ ok: true });
    expect(await claim()).toEqual(NONE);
  });

  it("refuses no method, and more than is left", async () => {
    expect(await send(claimBillPaid, { amount: "40" })).toMatchObject({ ok: false });
    expect(await send(claimBillPaid, { method: "venmo", amount: "41" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("$40"),
    });
    expect(await claim()).toEqual(NONE);
  });

  it("does nothing to somebody else's charge", async () => {
    expect(await send(claimBillPaid, { method: "venmo" }, OTHER)).toEqual({
      ok: false,
      error: "Not found.",
    });
    expect(await claim()).toEqual(NONE);
  });
});
