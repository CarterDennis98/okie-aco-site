/**
 * Charges, scoped by who they are owed to.
 *
 * What is under test is the runner's view: Chess sees the Crunchyroll charges owed to
 * him and nothing of the operator's, and a bill owed to one person can't be opened through
 * the other's scope. The queries do not check authorization themselves -- the pages and
 * actions pass the payee from the guard -- so this pins that the predicate they are handed
 * is actually applied, everywhere it is taken.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/db/client";
import { PasRunStatus } from "@/generated/prisma/enums";
import {
  getAdminCharges,
  getChargePayees,
  getDropLabels,
  getPendingConfirmationCount,
} from "@/db/queries/admin-charges";
import { getBillCheckouts } from "@/db/queries/drop-checkouts";

const canRun = Boolean(process.env.DATABASE_URL);

const OPERATOR = "999900000000000071";
const RUNNER = "999900000000000072";
const MEMBER = "999900000000000073";
// The real payee table names Chess, and only a bill owed to a listed payee has retailers of
// its own -- so the breakdown split is checked against his id.
const CHESS = "397045810996576266";

const SESSION = "test-charge-scope";
// NOT "test-" prefixed: the pas-runs route test clears every profile starting with that, and
// the two files run in parallel.
const PROFILE = "scope-check-member";
const MESSAGES = [
  "999900000000000081",
  "999900000000000082",
  "999900000000000083",
  "999900000000000084",
];
// Source channels, from SOURCE_CHANNELS_BOT_CHECKOUTS in the bot's config.js: on Pokémon
// Center, whose bot placed an order decides whose bill it is on.
const OPERATOR_VALOR = "1420180854617018399";
const CHESS_VALOR = "1554271999847698482";

let operatorBill = "";
let runnerBill = "";
let chessBill = "";

describe.skipIf(!canRun)("charges scoped by payee", () => {
  beforeAll(async () => {
    await cleanup();

    await prisma.discordMember.create({
      data: { discordUserId: MEMBER, username: "scope-test-member", roles: [] },
    });
    await prisma.profile.create({
      data: { profileKey: PROFILE, displayName: PROFILE, discordUserId: MEMBER, billable: true },
    });

    const run = await prisma.pasRun.create({
      data: {
        sessionId: SESSION,
        windowStart: new Date("2026-07-01T00:00:00Z"),
        windowEnd: new Date("2026-07-01T06:00:00Z"),
        dropLabel: "Scope test drop",
        status: PasRunStatus.SENT,
        dryRun: false,
        operatorId: OPERATOR,
      },
    });

    // One member, three people owed in one run. The first two are unconfirmed claims, so
    // the scoped counts below each have exactly one to find.
    const claimed = { paidClaimedAt: new Date("2026-07-02T00:00:00Z"), paidClaimedMethod: "venmo" };
    const [a, b, c] = await Promise.all([
      prisma.pasBill.create({
        data: {
          pasRunId: run.id,
          discordUserId: MEMBER,
          payeeId: OPERATOR,
          subtotalCents: 800,
          totalCents: 800,
          ...claimed,
        },
      }),
      prisma.pasBill.create({
        data: {
          pasRunId: run.id,
          discordUserId: MEMBER,
          payeeId: RUNNER,
          subtotalCents: 1200,
          totalCents: 1200,
          ...claimed,
        },
      }),
      prisma.pasBill.create({
        data: {
          pasRunId: run.id,
          discordUserId: MEMBER,
          payeeId: CHESS,
          subtotalCents: 500,
          totalCents: 500,
        },
      }),
    ]);
    operatorBill = a.id;
    runnerBill = b.id;
    chessBill = c.id;

    // What the member checked out in that window: one of each retailer, and Pokémon Center
    // twice -- once on the operator's Valor and once on chess's.
    await prisma.checkout.createMany({
      data: [
        { site: "Target", discordMessageId: MESSAGES[0] },
        { site: "crunchyroll", discordMessageId: MESSAGES[1] },
        {
          site: "Pokemon Center US",
          discordMessageId: MESSAGES[2],
          discordChannelId: OPERATOR_VALOR,
        },
        { site: "Pokemon Center US", discordMessageId: MESSAGES[3], discordChannelId: CHESS_VALOR },
      ].map((row) => ({
        sourceBot: "stellar",
        discordChannelId: "999900000000000080",
        ...row,
        occurredAt: new Date("2026-07-01T01:00:00Z"),
        productKey: "test-scope-product",
        profileKey: PROFILE,
        profileRaw: PROFILE,
      })),
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("lists only the charges owed to the payee asked for", async () => {
    const mine = await getAdminCharges({ filter: "unpaid", payeeId: RUNNER });
    expect(mine.rows.map((row) => row.id)).toEqual([runnerBill]);
    expect(mine.owedCents).toBe(1200);

    const theirs = await getAdminCharges({ filter: "unpaid", payeeId: OPERATOR });
    expect(theirs.rows.map((row) => row.id)).toEqual([operatorBill]);
  });

  it("lists everyone's when no payee is given -- the full admin's view", async () => {
    const all = await getAdminCharges({ filter: "unpaid", search: "scope-test-member" });
    expect(all.rows.map((row) => row.id).sort()).toEqual(
      [operatorBill, runnerBill, chessBill].sort(),
    );
  });

  it("counts what's waiting to be confirmed the same way", async () => {
    expect(await getPendingConfirmationCount(RUNNER)).toBe(1);
    expect(await getPendingConfirmationCount(OPERATOR)).toBe(1);
  });

  it("offers a drop only to a payee it billed something for", async () => {
    expect(await getDropLabels(RUNNER)).toContain("Scope test drop");
    expect(await getDropLabels("999900000000000079")).toEqual([]);
  });

  it("narrows to one drop by its name, and reads as many rows as asked", async () => {
    const drop = "Scope test drop";
    const all = await getAdminCharges({ filter: "unpaid", drop });
    expect(all).toMatchObject({ total: 3, owedCents: 2500 });
    expect((await getAdminCharges({ filter: "unpaid", drop, show: 1 })).rows).toHaveLength(1);
    expect((await getAdminCharges({ filter: "unpaid", drop: "Another drop" })).total).toBe(0);
  });

  it("names every payee a real bill is owed to", async () => {
    const payees = await getChargePayees();
    for (const id of [OPERATOR, RUNNER, CHESS]) expect(payees).toContain(id);
  });

  it("won't open a bill through someone else's scope", async () => {
    expect(await getBillCheckouts(operatorBill, RUNNER)).toBeNull();
    expect(await getBillCheckouts(runnerBill, RUNNER)).not.toBeNull();
  });

  it("breaks each bill down into the checkouts it covers", async () => {
    const sites = (bill: Awaited<ReturnType<typeof getBillCheckouts>>) =>
      (bill?.profiles ?? []).flatMap((p) => p.checkouts.map((c) => c.site)).sort();

    // Chess is owed for Crunchyroll, and for the Pokémon Center order his own Valor placed --
    // not the Target one, and not the operator's Pokémon Center order.
    const chess = await getBillCheckouts(chessBill);
    expect(chess?.checkoutCount).toBe(2);
    expect(sites(chess)).toEqual(["Pokemon Center US", "crunchyroll"]);

    // The operator's covers everything nobody else claims: Target, and their own Valor's order.
    const operator = await getBillCheckouts(operatorBill);
    expect(operator?.checkoutCount).toBe(2);
    expect(sites(operator)).toEqual(["Pokemon Center US", "Target"]);
  });
});

async function cleanup() {
  await prisma.checkout.deleteMany({ where: { discordMessageId: { in: MESSAGES } } });
  await prisma.pasRun.deleteMany({ where: { sessionId: SESSION } });
  await prisma.profile.deleteMany({ where: { profileKey: PROFILE } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: MEMBER } });
}
