/**
 * The home page's "Recent drops".
 *
 * What is pinned here is that a drop is split by RETAILER, not by how each bot spells it. On
 * 2026-11-04 one Topps drop showed as two: Makebot's "shop.topps.com" checkouts under
 * a grey "S" chip, and Alpine's "Topps US" one under Topps.
 *
 * The rows sit in 2001, hours from anything else, so they form drops of their own whatever
 * else the database holds.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/db/client";
import { type CheckoutTotals, getCheckoutTotals, getRecentDrops } from "@/db/queries/public";

const canConnect = Boolean(process.env.DATABASE_URL);

const AT = Date.parse("2001-01-01T03:00:00Z");
const CHANNEL = "999900000000000200";
const MESSAGES = [
  "999900000000000201",
  "999900000000000202",
  "999900000000000203",
  "999900000000000204",
  "999900000000000205",
  "999900000000000206",
];

describe.skipIf(!canConnect)("getRecentDrops", () => {
  beforeAll(async () => {
    await cleanup();
    const rows: { site: string; quantity: number; productRaw?: string }[] = [
      { site: "shop.topps.com", quantity: 4 },
      { site: "Topps US", quantity: 2 },
      { site: "Target", quantity: 1 },
      { site: "Target", quantity: 9, productRaw: "1011209279" },
      { site: "Costco", quantity: 3, productRaw: "Pokémon TCG: Heavy Hitters Collection" },
      {
        site: "Costco",
        quantity: 2,
        productRaw: "Pok&#233;mon Trading Card Game: Heavy Hitters Collection",
      },
    ];
    await prisma.checkout.createMany({
      data: rows.map((row, i) => ({
        sourceBot: "test",
        discordMessageId: MESSAGES[i],
        discordChannelId: CHANNEL,
        occurredAt: new Date(AT + i * 60_000),
        site: row.site,
        productRaw: row.productRaw,
        productKey: row.productRaw ?? "test-recent-drops",
        quantity: row.quantity,
      })),
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("makes one drop per retailer, however each bot spells it", async () => {
    const drops = (await getRecentDrops(Number.MAX_SAFE_INTEGER)).filter(
      (drop) => drop.startedAt.getUTCFullYear() === 2001,
    );

    const topps = drops.filter((drop) => drop.id.endsWith("-topps"));
    expect(topps).toHaveLength(1);
    expect(topps[0]).toMatchObject({
      siteLogo: "/topps-logo.png",
      topItems: [{ id: "test-recent-drops", units: 6 }],
    });

    const target = drops.filter((drop) => drop.id.endsWith("-target"));
    expect(target).toHaveLength(1);
    expect(target[0]).toMatchObject({ topItems: [{ id: "test-recent-drops", units: 1 }] });

    expect(drops).toHaveLength(3);
  });

  it("adds up one product that two bots spell differently", async () => {
    const costco = (await getRecentDrops(Number.MAX_SAFE_INTEGER)).find(
      (drop) => drop.startedAt.getUTCFullYear() === 2001 && drop.id.endsWith("-costco"),
    );
    expect(costco?.topItems).toMatchObject([{ label: "Heavy Hitters Collection", units: 5 }]);
  });

  it("leaves out a product known only by its item number", async () => {
    const target = (await getRecentDrops(Number.MAX_SAFE_INTEGER)).find(
      (drop) => drop.startedAt.getUTCFullYear() === 2001 && drop.id.endsWith("-target"),
    );
    expect(target?.topItems.map((item) => item.id)).toEqual(["test-recent-drops"]);
  });
});

/** Compared before and after, because the totals count whatever else the database holds. */
describe.skipIf(!canConnect)("getCheckoutTotals", () => {
  const MEMBER = "999900000000000210";
  const HIDDEN = "999900000000000211";
  const MEMBER_IDS = [MEMBER, HIDDEN];
  const PROFILES = [
    { profileKey: "test-totals-a", discordUserId: MEMBER },
    { profileKey: "test-totals-b", discordUserId: MEMBER },
    { profileKey: "test-totals-unmatched", discordUserId: null },
    { profileKey: "test-totals-hidden", discordUserId: HIDDEN },
  ];
  const KEYS = PROFILES.map((profile) => profile.profileKey);
  let start: CheckoutTotals;

  async function clear() {
    await prisma.checkout.deleteMany({
      where: { discordMessageId: { startsWith: "test-totals-" } },
    });
    await prisma.profile.deleteMany({ where: { profileKey: { in: KEYS } } });
    await prisma.user.deleteMany({ where: { discordUserId: { in: MEMBER_IDS } } });
    await prisma.discordMember.deleteMany({ where: { discordUserId: { in: MEMBER_IDS } } });
  }

  function checkout(profileKey: string | null, quantity: number, occurredAt = new Date(AT)) {
    return {
      sourceBot: "test",
      discordMessageId: `test-totals-${profileKey}-${quantity}`,
      discordChannelId: CHANNEL,
      occurredAt,
      productKey: "test-totals",
      profileKey,
      quantity,
    };
  }

  beforeAll(async () => {
    await clear();
    start = await getCheckoutTotals();
    await prisma.discordMember.createMany({
      data: MEMBER_IDS.map((discordUserId) => ({ discordUserId, username: discordUserId })),
    });
    await prisma.user.create({ data: { discordUserId: HIDDEN, hideFromPublicFeed: true } });
    await prisma.profile.createMany({
      data: PROFILES.map((profile) => ({ ...profile, displayName: profile.profileKey })),
    });
    await prisma.checkout.createMany({
      data: [
        checkout("test-totals-a", 1),
        checkout("test-totals-b", 2),
        checkout("test-totals-unmatched", 4),
        checkout(null, 8),
        checkout("test-totals-hidden", 100),
        checkout("test-totals-a", 1000, new Date()),
      ],
    });
  });

  afterAll(async () => {
    await clear();
    await prisma.$disconnect();
  });

  it("counts people once, and leaves out opted-out members and the last half hour", async () => {
    const totals = await getCheckoutTotals();
    expect({
      checkouts: totals.checkouts - start.checkouts,
      items: totals.items - start.items,
      members: totals.members - start.members,
    }).toEqual({ checkouts: 4, items: 15, members: 2 });
  });
});

async function cleanup() {
  await prisma.checkout.deleteMany({ where: { discordMessageId: { in: MESSAGES } } });
}
