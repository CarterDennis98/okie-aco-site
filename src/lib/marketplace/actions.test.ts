/**
 * The Marketplace from listing to delivery, against the real database.
 *
 * The properties with something behind them: only the Team posts, and only with payment info
 * saved; a claim is all-or-nothing at exactly the terms the buyer saw, never on their own wins;
 * two buyers claiming at the same moment each get their own wins and can't both get the last, a
 * second press of one claim is that claim, and the database holds a win to one live claim even
 * when the code doesn't; the buyer's card is re-encrypted for
 * the claim, revealed and exported only to that listing's seller (and logged), and erased once
 * ordered or cancelled; a claim is invisible to everyone but its two sides; a seller can only
 * ever change their own listings and claims; and a buyer about to put a third win of one raffle
 * on one address is warned and claims or moves nothing until they say they understand.
 *
 * Faked: who is signed in, Next's cache revalidation, and the #marketplace posts. DMs go nowhere
 * (DISCORD_BOT_TOKEN cleared, so each is recorded SKIPPED) and fetch throws if anything tries.
 */
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { WebhookPayload } from "@/lib/discord/webhook";
import { GET as exportClaims } from "@/app/api/marketplace/export/route";
import { prisma } from "@/db/client";
import { getAdminFees, getMemberFees } from "@/db/queries/fees";
import {
  getAllClaims,
  getClaimBatchFor,
  getMarket,
  getOpenClaims,
  getOverdueClaimCount,
} from "@/db/queries/marketplace";
import { changeClaimCheckout, claimListings, markClaimPaid } from "@/lib/marketplace/actions";
import { ADDRESS_LIMIT_RISK } from "@/lib/marketplace/address-limit";
import {
  cancelClaim,
  createListings,
  markFeesPaid,
  relistListings,
  revealClaimCard,
  updateClaimProgress,
  withdrawListings,
} from "@/lib/marketplace/seller-actions";
import { toZonedInput } from "@/lib/raffles/time";
import { openCard, sealCard } from "@/lib/vault/card-secrets";

type FakeViewer = {
  discordUserId: string;
  displayName: string;
  isAdmin: boolean;
  isSeller: boolean;
  isServices: boolean;
};
const asking = vi.hoisted(() => ({ viewer: null as unknown as FakeViewer }));
vi.mock("@/lib/auth/guard", () => ({
  requireMember: async () => asking.viewer,
  currentViewer: async () => asking.viewer,
  requireSeller: async () => {
    if (!asking.viewer.isSeller) throw new Error("NEXT_NOT_FOUND");
    return asking.viewer;
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const posts = vi.hoisted(() => ({ sent: [] as string[] }));
vi.mock("@/lib/discord/webhook", async (importOriginal) => {
  const { postText } = await import("../../../tests/marketplace/post-text");
  return {
    ...(await importOriginal<typeof import("@/lib/discord/webhook")>()),
    postWebhook: async (_url: string | undefined, payload: WebhookPayload) => {
      posts.sent.push(postText(payload));
      return true;
    },
  };
});

const canRun = Boolean(process.env.DATABASE_URL && process.env.VAULT_KEY_ACTIVE);

const SELLER = "999900000000001301";
const NO_PAY = "999900000000001302";
const BUYER = "999900000000001303";
const BUYER2 = "999900000000001304";
const NOBODY = "999900000000001305";
const IDS = [SELLER, NO_PAY, BUYER, BUYER2, NOBODY];
const PREFIX = "market-spec-";
const PAN = "4242424242424242";
const PAN2 = "5555555555554444";
const PAN3 = "4000056655665556";
const PAN4 = "5200828282828210";

const people: Record<string, FakeViewer> = {
  [SELLER]: {
    discordUserId: SELLER,
    displayName: "chess",
    isAdmin: false,
    isSeller: true,
    isServices: false,
  },
  [NO_PAY]: {
    discordUserId: NO_PAY,
    displayName: "nami",
    isAdmin: false,
    isSeller: true,
    isServices: false,
  },
  [BUYER]: {
    discordUserId: BUYER,
    displayName: "buyer",
    isAdmin: false,
    isSeller: false,
    isServices: false,
  },
  [BUYER2]: {
    discordUserId: BUYER2,
    displayName: "buyer2",
    isAdmin: false,
    isSeller: false,
    isServices: false,
  },
  [NOBODY]: {
    discordUserId: NOBODY,
    displayName: "nobody",
    isAdmin: false,
    isSeller: false,
    isServices: false,
  },
};
const as = (id: string) => (asking.viewer = people[id]);
// A full admin who is neither side of the claims here.
const ADMIN: FakeViewer = {
  discordUserId: NOBODY,
  displayName: "admin",
  isAdmin: true,
  isSeller: true,
  isServices: true,
};
const savedToken = process.env.DISCORD_BOT_TOKEN;

const refs = { profile: "", profile2: "", address: "", card: "", ownAddress: "", ownCard: "" };

async function cleanup() {
  await prisma.marketClaim.deleteMany({ where: { buyerId: { in: IDS } } });
  await prisma.marketListing.deleteMany({ where: { sellerId: { in: IDS } } });
  await prisma.discordDm.deleteMany({ where: { recipientId: { in: IDS } } });
  await prisma.vaultReveal.deleteMany({ where: { actorDiscordId: { in: IDS } } });
  await prisma.vaultExport.deleteMany({ where: { actorDiscordId: { in: IDS } } });
  await prisma.staffPayment.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.vaultProfile.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.vaultAccount.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.savedAddress.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.savedCard.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: IDS } } });
}

function listingFields(patch: Record<string, string> = {}) {
  return {
    site: "target",
    name: `${PREFIX}Prismatic ETB`,
    sku: "",
    url: "https://www.target.com/p/x/-/A-99800001",
    imageUrl: "",
    qty: "2",
    price: "49.99",
    fee: "25",
    deadline: toZonedInput(new Date(Date.now() + 2 * 86_400_000)),
    note: "",
    count: "",
    accounts: "",
    ...patch,
  };
}

async function groupOf(batchId: string) {
  const group = (await getMarket()).find((g) => g.batchId === batchId);
  if (!group) throw new Error("group not on the market");
  return group;
}

/** One source for every win, or a list of them, one per win. A fresh key each: a new press. */
function claimArgs(
  group: Awaited<ReturnType<typeof groupOf>>,
  count: number,
  source: object | object[],
) {
  return {
    key: crypto.randomUUID(),
    batchId: group.batchId,
    terms: {
      name: group.name,
      qty: group.qty,
      priceCents: group.priceCents,
      feeCents: group.feeCents,
      deadline: group.deadline.toISOString(),
    },
    count,
    sources: Array.isArray(source) ? source : Array.from({ length: count }, () => source),
    confirmFeeCents: count * group.feeCents,
  };
}

/** A batch's claims in the claim page's order: Win 1 first. */
function winsOf(claimBatchId: string) {
  return prisma.marketClaim.findMany({
    where: { batchId: claimBatchId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

/**
 * Holds a member's row locked from a connection of its own. A claim of theirs then stops as it
 * writes the claim -- its foreign key reads that row -- with its wins already locked and marked:
 * the moment another press meets it, made to last until release().
 */
async function holdMember(discordUserId: string) {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query("BEGIN");
  await client.query("SELECT 1 FROM discord_members WHERE discord_user_id = $1 FOR UPDATE", [
    discordUserId,
  ]);
  const pid = (await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  const any = async (sql: string, params: unknown[] = []) =>
    (await client.query<{ n: number }>(sql, params)).rows[0].n > 0;
  return {
    /** A claim is stopped behind the held row. */
    holding: () =>
      any("SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [
        pid,
      ]),
    /** A press is waiting its turn behind an earlier one with its key. */
    queued: () =>
      any("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted"),
    release: () => client.query("ROLLBACK"),
    end: () => client.end(),
  };
}

/** Polls until it's so, for up to 10 seconds. */
async function waitUntil(isSo: () => Promise<boolean>) {
  for (
    const start = Date.now();
    Date.now() - start < 10_000;
    await new Promise((resolve) => setTimeout(resolve, 25))
  ) {
    if (await isSo()) return;
  }
  throw new Error("timed out waiting");
}

describe.skipIf(!canRun)("the Marketplace", () => {
  let batchId = "";
  let claimBatchId = "";

  beforeAll(async () => {
    delete process.env.DISCORD_BOT_TOKEN;
    vi.stubGlobal("fetch", async () => {
      throw new Error("no network in tests");
    });
    await cleanup();
    await prisma.discordMember.createMany({
      data: IDS.map((discordUserId) => ({
        discordUserId,
        username: `${PREFIX}${discordUserId.slice(-3)}`,
        roles: [],
      })),
    });
    await prisma.staffPayment.create({
      data: { discordUserId: SELLER, handles: [{ method: "venmo", value: "@chess" }], note: null },
    });

    const account = await prisma.vaultAccount.create({
      data: {
        siteKey: "target",
        email: `${PREFIX}buyer@example.com`,
        discordUserId: BUYER,
        assigneeId: BUYER,
      },
    });
    const profile = await prisma.vaultProfile.create({
      data: {
        siteKey: "target",
        discordUserId: BUYER,
        name: `${PREFIX}buyer - 1`,
        profileKey: `${PREFIX}buyer-1`,
        accountId: account.id,
        firstName: "Bea",
        lastName: "Buyer",
        phone: "4055550100",
        shipLine1: "1 Main St",
        shipCity: "Tulsa",
        shipState: "OK",
        shipPostalCode: "74103",
        cardBrand: "visa",
        cardLast4: "4242",
        cardExpMonth: "12",
        cardExpYear: "2030",
        ...sealCard(PAN, "123", "vault_profile"),
      },
    });
    refs.profile = profile.id;
    // A second profile, for a profile per win.
    const account2 = await prisma.vaultAccount.create({
      data: {
        siteKey: "target",
        email: `${PREFIX}buyer-b@example.com`,
        discordUserId: BUYER,
        assigneeId: BUYER,
      },
    });
    const profile2 = await prisma.vaultProfile.create({
      data: {
        siteKey: "target",
        discordUserId: BUYER,
        name: `${PREFIX}buyer - 2`,
        profileKey: `${PREFIX}buyer-2`,
        accountId: account2.id,
        firstName: "Bea",
        lastName: "Buyer",
        phone: "4055550101",
        shipLine1: "5 Pine St",
        shipCity: "Moore",
        shipState: "OK",
        shipPostalCode: "73160",
        cardBrand: "mastercard",
        cardLast4: "8210",
        cardExpMonth: "09",
        cardExpYear: "2031",
        ...sealCard(PAN4, "321", "vault_profile"),
      },
    });
    refs.profile2 = profile2.id;

    const address = await prisma.savedAddress.create({
      data: {
        discordUserId: BUYER2,
        label: "Home",
        firstName: "Bo",
        lastName: "Second",
        shipLine1: "2 Oak Ave",
        shipCity: "Yukon",
        shipState: "OK",
        shipPostalCode: "73099",
      },
    });
    const card = await prisma.savedCard.create({
      data: {
        discordUserId: BUYER2,
        cardBrand: "mastercard",
        cardLast4: "4444",
        cardExpMonth: "11",
        cardExpYear: "2031",
        ...sealCard(PAN2, "456", "saved_card"),
      },
    });
    refs.address = address.id;
    refs.card = card.id;

    const ownAddress = await prisma.savedAddress.create({
      data: {
        discordUserId: BUYER,
        label: "Work",
        firstName: "Bea",
        lastName: "Buyer",
        shipLine1: "9 Elm St",
        shipCity: "Norman",
        shipState: "OK",
        shipPostalCode: "73069",
      },
    });
    const ownCard = await prisma.savedCard.create({
      data: {
        discordUserId: BUYER,
        cardBrand: "visa",
        cardLast4: "5556",
        cardExpMonth: "10",
        cardExpYear: "2032",
        ...sealCard(PAN3, "789", "saved_card"),
      },
    });
    refs.ownAddress = ownAddress.id;
    refs.ownCard = ownCard.id;
  });

  afterAll(async () => {
    await cleanup();
    if (savedToken !== undefined) process.env.DISCORD_BOT_TOKEN = savedToken;
    vi.unstubAllGlobals();
    await prisma.$disconnect();
  });

  it("lets only the Team post, only with payment info saved, one listing per account", async () => {
    as(NOBODY);
    await expect(createListings({ fields: listingFields({ count: "1" }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    as(NO_PAY);
    expect(await createListings({ fields: listingFields({ count: "1" }) })).toMatchObject({
      ok: false,
    });

    as(SELLER);
    posts.sent = [];
    const made = await createListings({
      fields: listingFields({
        accounts: "w1@icloud.com\nw2@icloud.com\nw3@icloud.com\nw4@icloud.com",
      }),
    });
    expect(made).toMatchObject({ ok: true, count: 4 });
    if (!made.ok) return;
    batchId = made.batchId;

    const rows = await prisma.marketListing.findMany({
      where: { batchId },
      orderBy: { accountEmail: "asc" },
    });
    expect(rows.map((r) => r.accountEmail)).toEqual([
      "w1@icloud.com",
      "w2@icloud.com",
      "w3@icloud.com",
      "w4@icloud.com",
    ]);
    expect(
      rows.every((r) => r.status === "ACTIVE" && r.sku === "99800001" && r.feeCents === 2500),
    ).toBe(true);
    expect(posts.sent[0]).toContain("Wins listed\n**4**");

    // The market shows them as one card, and never the accounts.
    const group = await groupOf(batchId);
    expect(group.count).toBe(4);
    expect(JSON.stringify(group)).not.toContain("icloud.com");
  });

  it("claims all or nothing, at the terms the buyer saw, and never your own", async () => {
    const group = await groupOf(batchId);
    const source = { kind: "profile", profileId: refs.profile };

    as(SELLER);
    expect(await claimListings(claimArgs(group, 1, source))).toMatchObject({ ok: false });

    as(BUYER);
    // Five to one address is past the per-address warning; said they understand, it's still
    // only 4.
    expect(
      await claimListings({ ...claimArgs(group, 5, source), addressLimitOk: true }),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("Only 4 left"),
    });
    expect(
      await claimListings({ ...claimArgs(group, 2, source), confirmFeeCents: 1 }),
    ).toMatchObject({ ok: false });
    // A checkout for every win, no more and no fewer.
    expect(
      await claimListings({ ...claimArgs(group, 2, source), sources: [source] }),
    ).toMatchObject({ ok: false });
    const stale = claimArgs(group, 1, source);
    stale.terms.feeCents = 2000;
    stale.confirmFeeCents = 2000;
    expect(await claimListings(stale)).toMatchObject({ ok: false });
    // Someone else's profile is nobody's to hand over.
    as(BUYER2);
    expect(await claimListings(claimArgs(group, 1, source))).toMatchObject({ ok: false });

    as(BUYER);
    posts.sent = [];
    // A profile per win, in the order the buyer picked them.
    const claimed = await claimListings(
      claimArgs(group, 2, [source, { kind: "profile", profileId: refs.profile2 }]),
    );
    expect(claimed).toMatchObject({ ok: true, count: 2 });
    if (!claimed.ok) return;
    claimBatchId = claimed.claimBatchId;

    const claims = await winsOf(claimBatchId);
    expect(claims).toHaveLength(2);
    expect(claims.map((c) => [c.shipCity, c.cardLast4, c.sourceLabel])).toEqual([
      ["Tulsa", "4242", `Target · ${PREFIX}buyer - 1`],
      ["Moore", "8210", `Target · ${PREFIX}buyer - 2`],
    ]);
    for (const [claim, pan, cvv] of [
      [claims[0], PAN, "123"],
      [claims[1], PAN4, "321"],
    ] as const) {
      expect(claim).toMatchObject({
        buyerId: BUYER,
        feeCents: 2500,
        status: "CLAIMED",
        firstName: "Bea",
      });
      // Re-encrypted for the claim, not copied: it opens as a claim's card, to the same number.
      expect(
        openCard(
          { cardNumberEnc: claim.cardNumberEnc!, cardCvvEnc: claim.cardCvvEnc! },
          "market_claim",
        ),
      ).toEqual({
        number: pan,
        cvv,
      });
    }
    const claimedEvents = await prisma.marketClaimEvent.findMany({
      where: { claimId: { in: claims.map((c) => c.id) }, kind: "claimed" },
    });
    expect(claimedEvents.map((e) => e.detail).sort()).toEqual([
      `Target · ${PREFIX}buyer - 1`,
      `Target · ${PREFIX}buyer - 2`,
    ]);
    expect(await prisma.marketListing.count({ where: { batchId, status: "CLAIMED" } })).toBe(2);
    expect(posts.sent.at(-1)).toContain("**2 wins left** at **$25** per win");
    const dms = await prisma.discordDm.findMany({ where: { entityId: claimBatchId } });
    expect(dms.map((d) => `${d.kind}:${d.recipientId}`).sort()).toEqual([
      `market_claimed_buyer:${BUYER}`,
      `market_claimed_seller:${SELLER}`,
    ]);
    expect(dms.find((d) => d.recipientId === BUYER)?.content).toContain("Venmo @chess");
  });

  it("gives the last win to exactly one of two buyers racing for it", async () => {
    const group = await groupOf(batchId);
    expect(group.count).toBe(2);
    as(NOBODY);
    // Take one, so one is left to race for.
    await prisma.marketListing.updateMany({
      where: { id: group.listingIds[0] },
      data: { status: "WITHDRAWN" },
    });
    const last = await groupOf(batchId);

    const [a, b] = await Promise.all([
      (async () => {
        as(BUYER);
        return claimListings(claimArgs(last, 1, { kind: "profile", profileId: refs.profile }));
      })(),
      (async () => {
        asking.viewer = people[BUYER2];
        return claimListings(
          claimArgs(last, 1, { kind: "address_book", addressId: refs.address, cardId: refs.card }),
        );
      })(),
    ]);
    expect([a, b].filter((r) => r.ok)).toHaveLength(1);
    // Lost the race, not refused for something else.
    expect([a, b].find((r) => !r.ok)).toEqual({
      ok: false,
      error: "Someone else claimed them first.",
    });
    expect(await prisma.marketListing.count({ where: { batchId, status: "ACTIVE" } })).toBe(0);
    expect(await prisma.marketClaim.count({ where: { listingId: last.listingIds[0] } })).toBe(1);
  });

  it("shows a claim only to its two sides (and an admin), and the card only to the seller", async () => {
    const asBuyer = await getClaimBatchFor(claimBatchId, people[BUYER]);
    expect(asBuyer).toMatchObject({ viewerIs: "buyer", checkouts: null });
    // Each side gets the other's Discord username, for the page's "Message on Discord".
    expect(asBuyer).toMatchObject({
      sellerId: SELLER,
      sellerUsername: `${PREFIX}${SELLER.slice(-3)}`,
      buyerUsername: `${PREFIX}${BUYER.slice(-3)}`,
    });
    expect(asBuyer?.claims[0].listing.accountEmail).toBeNull();
    const asSeller = await getClaimBatchFor(claimBatchId, people[SELLER]);
    // Each win's own details, Win 1 first.
    const [win1, win2] = await winsOf(claimBatchId);
    expect(asSeller).toMatchObject({
      viewerIs: "seller",
      checkouts: [
        {
          claimIds: [win1.id],
          sourceLabel: `Target · ${PREFIX}buyer - 1`,
          checkout: { firstName: "Bea", shipCity: "Tulsa", cardLast4: "4242" },
        },
        {
          claimIds: [win2.id],
          sourceLabel: `Target · ${PREFIX}buyer - 2`,
          checkout: { shipCity: "Moore", cardLast4: "8210" },
        },
      ],
    });
    expect(asSeller?.claims.map((c) => c.id)).toEqual([win1.id, win2.id]);
    expect(await getClaimBatchFor(claimBatchId, people[NO_PAY])).toBeNull();
    expect(await getClaimBatchFor(claimBatchId, people[NOBODY])).toBeNull();
    // An admin reads the seller's side, for support...
    expect(await getClaimBatchFor(claimBatchId, ADMIN)).toMatchObject({
      viewerIs: "admin",
      checkouts: [{ checkout: { shipCity: "Tulsa" } }, { checkout: { shipCity: "Moore" } }],
    });

    const [claim] = asSeller!.claims;
    as(BUYER);
    await expect(revealClaimCard({ claimId: claim.id })).rejects.toThrow("NEXT_NOT_FOUND");
    as(NO_PAY);
    expect(await revealClaimCard({ claimId: claim.id })).toMatchObject({ ok: false });
    // ...but the card went to the seller alone.
    asking.viewer = ADMIN;
    expect(await revealClaimCard({ claimId: claim.id })).toMatchObject({ ok: false });
    as(SELLER);
    expect(await revealClaimCard({ claimId: claim.id })).toEqual({
      ok: true,
      number: PAN,
      cvv: "123",
    });
    expect(
      await prisma.vaultReveal.count({ where: { actorDiscordId: SELLER, entityId: claim.id } }),
    ).toBe(1);
    // Win 2 has its own card.
    expect(await revealClaimCard({ claimId: win2.id })).toEqual({
      ok: true,
      number: PAN4,
      cvv: "321",
    });
  });

  it("lists everyone's claims for the operator's tab, without the checkout details", async () => {
    const rows = (await getAllClaims()).filter((row) => row.batchId === claimBatchId);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      buyerId: BUYER,
      buyerName: `${PREFIX}303`,
      sellerId: SELLER,
      sellerName: `${PREFIX}301`,
      status: "CLAIMED",
      feeCents: 2500,
      listing: { siteKey: "target", name: `${PREFIX}Prismatic ETB`, qty: 2 },
    });
    const text = JSON.stringify(rows);
    for (const secret of ["Tulsa", "Moore", "4242", "Bea", "cardNumberEnc", "icloud.com"])
      expect(text).not.toContain(secret);
    // Nothing of theirs is past its deadline yet.
    const overdue = await getOverdueClaimCount(new Date());
    expect(
      await getOverdueClaimCount(new Date(Date.now() + 30 * 86_400_000)),
    ).toBeGreaterThanOrEqual(overdue + 2);
  });

  it("exports the batch to its seller as AYCD, logged first", async () => {
    const request = () =>
      new Request(`http://localhost/api/marketplace/export?batch=${claimBatchId}`);
    as(BUYER);
    await expect(exportClaims(request())).rejects.toThrow("NEXT_NOT_FOUND");
    as(NO_PAY);
    expect((await exportClaims(request())).status).toBe(404);
    asking.viewer = ADMIN;
    expect((await exportClaims(request())).status).toBe(404);

    as(SELLER);
    const response = await exportClaims(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const profiles = (await response.json()) as {
      shippingAddress: { email: string; city: string };
      paymentDetails: { cardNumber: string };
    }[];
    // A profile per win, each with that win's own details.
    expect(profiles.map((p) => [p.shippingAddress.city, p.paymentDetails.cardNumber])).toEqual([
      ["Tulsa", PAN],
      ["Moore", PAN4],
    ]);
    expect(profiles.map((p) => p.shippingAddress.email).sort()[0]).toMatch(/^w\d@icloud\.com$/);
    expect(
      await prisma.vaultExport.count({
        where: { actorDiscordId: SELLER, scope: "marketplace", profileCount: 2 },
      }),
    ).toBe(1);
  });

  it("lets the buyer switch cards before it's ordered, and tells the seller", async () => {
    as(BUYER);
    const changed = await changeClaimCheckout({
      claimBatchId,
      source: { kind: "address_book", addressId: refs.address, cardId: refs.card },
    });
    // BUYER2's address book isn't BUYER's to use.
    expect(changed).toMatchObject({ ok: false });
    expect(
      await prisma.discordDm.count({
        where: { entityId: claimBatchId, kind: "market_checkout_changed" },
      }),
    ).toBe(0);

    // Nor are BUYER's claims anyone else's to change.
    as(BUYER2);
    const own = { kind: "address_book", addressId: refs.address, cardId: refs.card };
    expect(await changeClaimCheckout({ claimBatchId, source: own })).toMatchObject({ ok: false });

    as(BUYER);
    const switched = await changeClaimCheckout({
      claimBatchId,
      source: { kind: "address_book", addressId: refs.ownAddress, cardId: refs.ownCard },
    });
    expect(switched).toMatchObject({ ok: true });
    const claims = await prisma.marketClaim.findMany({ where: { batchId: claimBatchId } });
    expect(claims).toHaveLength(2);
    for (const claim of claims) {
      expect(claim).toMatchObject({
        sourceKind: "address_book",
        shipCity: "Norman",
        cardLast4: "5556",
        email: null,
      });
      expect(
        openCard(
          { cardNumberEnc: claim.cardNumberEnc!, cardCvvEnc: claim.cardCvvEnc! },
          "market_claim",
        ),
      ).toEqual({
        number: PAN3,
        cvv: "789",
      });
    }
    expect(
      await prisma.discordDm.count({
        where: { entityId: claimBatchId, kind: "market_checkout_changed", recipientId: SELLER },
      }),
    ).toBe(1);

    // One win alone: the other keeps what it has, and the seller hears which.
    const [win1, win2] = await winsOf(claimBatchId);
    const second = { kind: "profile", profileId: refs.profile2 };
    as(BUYER2);
    expect(
      await changeClaimCheckout({ claimBatchId, claimId: win2.id, source: second }),
    ).toMatchObject({ ok: false });
    as(BUYER);
    expect(
      await changeClaimCheckout({ claimBatchId, claimId: win2.id, source: second }),
    ).toMatchObject({
      ok: true,
      message: expect.stringContaining(`Win 2 now uses Target · ${PREFIX}buyer - 2.`),
    });
    expect((await winsOf(claimBatchId)).map((c) => [c.id, c.shipCity, c.cardLast4])).toEqual([
      [win1.id, "Norman", "5556"],
      [win2.id, "Moore", "8210"],
    ]);
    const told = await prisma.discordDm.findMany({
      where: { entityId: claimBatchId, kind: "market_checkout_changed" },
      orderBy: { createdAt: "asc" },
    });
    expect(told).toHaveLength(2);
    expect(told[1].content).toContain("changed the checkout details** on win 2 of 2 × ");
  });

  it("lets the buyer mark the fee paid once, which DMs the seller and reads as sent on the Charges lists", async () => {
    // The fee is due by the listing's deadline, carried onto the claim.
    const { deadline } = await prisma.marketListing.findFirstOrThrow({
      where: { batchId },
      select: { deadline: true },
    });
    expect((await getMemberFees(BUYER)).find((fee) => fee.id === claimBatchId)).toMatchObject({
      kind: "marketplace",
      status: "unpaid",
      owedCents: 5000,
      payeeId: SELLER,
      dueAt: deadline,
      href: `/dashboard/marketplace/claims/${claimBatchId}`,
    });

    // Only the buyer's own claims.
    as(BUYER2);
    expect(await markClaimPaid({ claimBatchId })).toMatchObject({ ok: false });
    as(SELLER);
    expect(await markClaimPaid({ claimBatchId })).toMatchObject({ ok: false });

    as(BUYER);
    expect(await markClaimPaid({ claimBatchId })).toMatchObject({ ok: true });
    expect(
      await prisma.marketClaim.count({
        where: { batchId: claimBatchId, buyerPaidAt: { not: null }, feePaidAt: null },
      }),
    ).toBe(2);
    // A second press changes nothing and DMs nobody.
    expect(await markClaimPaid({ claimBatchId })).toMatchObject({ ok: false });
    const dms = await prisma.discordDm.findMany({
      where: { entityId: claimBatchId, kind: "market_fee_sent" },
    });
    expect(dms).toHaveLength(1);
    expect(dms[0].recipientId).toBe(SELLER);
    expect(dms[0].content).toContain("**buyer marked the $50 fee paid** for 2 wins of 2 × ");

    // Sent, not paid: still owed until the seller says it arrived.
    expect((await getMemberFees(BUYER)).find((fee) => fee.id === claimBatchId)).toMatchObject({
      status: "sent",
      owedCents: 5000,
    });
    const waiting = await getAdminFees({ payeeId: SELLER, filter: "claimed" });
    expect(waiting.map((fee) => fee.id)).toEqual([claimBatchId]);
    expect(await getAdminFees({ payeeId: NO_PAY, filter: "unpaid" })).toEqual([]);
    // On the seller's Selling tab the claim says the same, and nobody else sees it.
    const openFor = async (seller: string) =>
      (await getOpenClaims(seller, new Date())).find((claim) => claim.batchId === claimBatchId);
    expect(await openFor(SELLER)).toMatchObject({
      buyerId: BUYER,
      fee: "sent",
      feeCents: 5000,
      toOrder: 2,
    });
    expect(await openFor(NO_PAY)).toBeUndefined();
    const asSeller = await getClaimBatchFor(claimBatchId, people[SELLER]);
    expect(
      asSeller?.claims.every(
        (claim) => claim.buyerPaidAt && claim.listing.deadline.getTime() === deadline.getTime(),
      ),
    ).toBe(true);
  });

  it("takes the fee, follows the order, erases the card, and cancels back onto the market", async () => {
    // Win 1, whose checkout changed once; Win 2 changed twice and is cancelled below.
    const [first, second] = await winsOf(claimBatchId);

    as(NO_PAY);
    expect(await markFeesPaid({ claimIds: [first.id, second.id] })).toMatchObject({ ok: false });
    expect(
      await updateClaimProgress({ claimId: first.id, status: "ORDERED", orderNumber: "X" }),
    ).toMatchObject({ ok: false });

    as(SELLER);
    expect(await markFeesPaid({ claimIds: [first.id, second.id] })).toMatchObject({ ok: true });
    expect(
      await prisma.marketClaim.count({
        where: { batchId: claimBatchId, feePaidAt: { not: null } },
      }),
    ).toBe(2);
    expect((await getMemberFees(BUYER)).find((fee) => fee.id === claimBatchId)).toMatchObject({
      status: "paid",
      owedCents: 0,
      totalCents: 5000,
    });
    // Paid now on the seller's own list too, which keeps the claim until it's ordered.
    expect(
      (await getOpenClaims(SELLER, new Date())).find((claim) => claim.batchId === claimBatchId),
    ).toMatchObject({
      fee: "paid",
      feeCents: 5000,
    });

    expect(
      await updateClaimProgress({ claimId: first.id, status: "ORDERED", orderTotal: "about 100" }),
    ).toEqual({ ok: false, error: "That order total isn’t an amount." });
    expect(
      await updateClaimProgress({
        claimId: first.id,
        status: "ORDERED",
        orderNumber: "912000123",
        orderTotal: "$1,105.23",
      }),
    ).toMatchObject({ ok: true });
    const ordered = await prisma.marketClaim.findUniqueOrThrow({ where: { id: first.id } });
    expect(ordered).toMatchObject({
      status: "ORDERED",
      orderNumber: "912000123",
      orderTotalCents: 110523,
      cardNumberEnc: null,
      cardCvvEnc: null,
    });
    expect(ordered.cardErasedAt).not.toBeNull();
    expect(await revealClaimCard({ claimId: first.id })).toMatchObject({ ok: false });
    expect(
      await prisma.discordDm.count({
        where: { entityId: first.id, kind: "market_ordered", recipientId: BUYER },
      }),
    ).toBe(1);

    expect(
      await updateClaimProgress({
        claimId: first.id,
        status: "SHIPPED",
        carrier: "UPS",
        trackingNumber: "1Z999AA10123456784",
      }),
    ).toMatchObject({ ok: true });
    // A total left blank stays; the buyer reads it on their claim.
    expect(
      (await getClaimBatchFor(claimBatchId, { discordUserId: BUYER, isAdmin: false }))?.claims,
    ).toContainEqual(expect.objectContaining({ id: first.id, orderTotalCents: 110523 }));
    expect(await updateClaimProgress({ claimId: first.id, status: "ORDERED" })).toMatchObject({
      ok: false,
    });
    // Saved again on the step it's at, a total is an update, not a second "Shipped".
    expect(
      await updateClaimProgress({ claimId: first.id, status: "SHIPPED", orderTotal: "98.76" }),
    ).toMatchObject({ ok: true });
    expect(await prisma.marketClaim.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({
      status: "SHIPPED",
      orderTotalCents: 9876,
      trackingNumber: "1Z999AA10123456784",
    });
    expect(
      await prisma.marketClaimEvent.findMany({
        where: {
          claimId: first.id,
          source: "seller",
          kind: { in: ["ordered", "shipped", "status"] },
        },
        orderBy: { at: "asc" },
        select: { kind: true, detail: true },
      }),
    ).toEqual([
      { kind: "ordered", detail: "order 912000123 · order total $1105.23" },
      { kind: "shipped", detail: "UPS · tracking 1Z999AA10123456784" },
      { kind: "status", detail: "order total $98.76" },
    ]);

    const cancelled = await cancelClaim({
      claimId: second.id,
      reason: "OOS at checkout",
      relist: true,
    });
    expect(cancelled).toMatchObject({ ok: true });
    const back = await prisma.marketClaim.findUniqueOrThrow({
      where: { id: second.id },
      include: { listing: true },
    });
    expect(back).toMatchObject({
      status: "CANCELLED",
      cardNumberEnc: null,
      cancelReason: "OOS at checkout",
    });
    expect(back.listing.status).toBe("ACTIVE");

    const events = await prisma.marketClaimEvent.findMany({
      where: { claimId: first.id },
      orderBy: { at: "asc" },
    });
    expect(events.map((e) => e.kind)).toEqual([
      "claimed",
      "card_changed",
      "buyer_paid",
      "fee_paid",
      "ordered",
      "shipped",
      "status",
    ]);
  });

  it("lets a seller take down one win and put it back as it was", async () => {
    // A batch of its own, so the wins the other tests claim and cancel stay out of it.
    as(SELLER);
    const made = await createListings({
      fields: listingFields({ name: `${PREFIX}Take-down Tin`, count: "3" }),
    });
    expect(made).toMatchObject({ ok: true, count: 3 });
    if (!made.ok) return;
    const open = await prisma.marketListing.findMany({
      where: { batchId: made.batchId },
      select: { id: true, deadline: true },
      orderBy: { id: "asc" },
    });
    const [one, ...rest] = open;

    as(NO_PAY);
    expect(await withdrawListings({ ids: [one.id] })).toMatchObject({ ok: false });
    as(SELLER);
    expect(await withdrawListings({ ids: [one.id] })).toMatchObject({
      ok: true,
      message: "Took down 1 win.",
    });
    const statuses = async () =>
      new Map(
        (
          await prisma.marketListing.findMany({
            where: { batchId: made.batchId },
            select: { id: true, status: true },
          })
        ).map((r) => [r.id, r.status]),
      );
    let byId = await statuses();
    expect(byId.get(one.id)).toBe("WITHDRAWN");
    expect(rest.map((r) => byId.get(r.id))).toEqual(["ACTIVE", "ACTIVE"]);
    expect((await groupOf(made.batchId)).count).toBe(2);

    // Put back: no new deadline, so it rejoins its card. Only its seller can.
    as(NO_PAY);
    expect(await relistListings({ ids: [one.id] })).toMatchObject({ ok: false });
    as(SELLER);
    expect(await relistListings({ ids: [one.id] })).toMatchObject({
      ok: true,
      message: "Put back 1 win.",
    });
    const back = await prisma.marketListing.findUniqueOrThrow({ where: { id: one.id } });
    expect(back.status).toBe("ACTIVE");
    expect(back.deadline.toISOString()).toBe(one.deadline.toISOString());
    expect((await groupOf(made.batchId)).count).toBe(3);
    // An open win isn't taken down, so there's nothing to put back.
    expect(await relistListings({ ids: [one.id] })).toMatchObject({ ok: false });

    // Nor once its deadline is too close for anyone to claim it: that's a relist, with a new one.
    expect(await withdrawListings({ ids: [one.id] })).toMatchObject({ ok: true });
    await prisma.marketListing.update({
      where: { id: one.id },
      data: { deadline: new Date(Date.now() + 5 * 60_000) },
    });
    expect(await relistListings({ ids: [one.id] })).toMatchObject({ ok: false });
    byId = await statuses();
    expect(byId.get(one.id)).toBe("WITHDRAWN");

    await withdrawListings({ ids: rest.map((r) => r.id) });
  });

  it("lets a seller take down and relist only their own wins", async () => {
    const open = await prisma.marketListing.findMany({
      where: { batchId, status: "ACTIVE" },
      select: { id: true },
    });
    const ids = open.map((r) => r.id);
    expect(ids.length).toBeGreaterThan(0);

    as(NO_PAY);
    expect(await withdrawListings({ ids })).toMatchObject({ ok: false });
    as(SELLER);
    expect(await withdrawListings({ ids })).toMatchObject({ ok: true });
    expect(
      await prisma.marketListing.count({ where: { id: { in: ids }, status: "WITHDRAWN" } }),
    ).toBe(ids.length);

    const deadline = toZonedInput(new Date(Date.now() + 86_400_000));
    as(NO_PAY);
    expect(await relistListings({ ids, deadline })).toMatchObject({ ok: false });
    as(SELLER);
    expect(await relistListings({ ids, deadline })).toMatchObject({ ok: true });
    expect(await prisma.marketListing.count({ where: { id: { in: ids }, status: "ACTIVE" } })).toBe(
      ids.length,
    );
  });

  describe("pressing Claim at the same moment", () => {
    let rushBatchId = "";
    const fromProfile = () => ({ kind: "profile", profileId: refs.profile });
    const fromBook = () => ({ kind: "address_book", addressId: refs.address, cardId: refs.card });
    const open = () =>
      prisma.marketListing.count({ where: { batchId: rushBatchId, status: "ACTIVE" } });

    it(
      "gives two buyers on one group a win each, not one of them a refusal",
      { timeout: 30_000 },
      async () => {
        as(SELLER);
        // Another product: with the first one's wins already at these addresses, claims here would
        // meet the per-address warning, depending on who won the race above.
        const made = await createListings({
          fields: listingFields({
            url: "https://www.target.com/p/x/-/A-99800002",
            accounts: "r1@icloud.com\nr2@icloud.com\nr3@icloud.com\nr4@icloud.com",
          }),
        });
        expect(made).toMatchObject({ ok: true, count: 4 });
        if (!made.ok) return;
        rushBatchId = made.batchId;
        const group = await groupOf(rushBatchId);

        const held = await holdMember(BUYER);
        try {
          as(BUYER);
          const first = claimListings(claimArgs(group, 1, fromProfile()));
          await waitUntil(held.holding);
          // Mid-claim, the first buyer has locked only the win they're taking: the rest are free.
          as(BUYER2);
          expect(await claimListings(claimArgs(group, 1, fromBook()))).toMatchObject({
            ok: true,
            count: 1,
          });
          await held.release();
          expect(await first).toMatchObject({ ok: true, count: 1 });
        } finally {
          await held.end();
        }

        const claims = await prisma.marketClaim.findMany({
          where: { listing: { batchId: rushBatchId } },
        });
        expect(claims.map((c) => c.buyerId).sort()).toEqual([BUYER, BUYER2]);
        expect(new Set(claims.map((c) => c.listingId)).size).toBe(2);
        expect(await open()).toBe(2);
      },
    );

    it(
      "makes a second press -- a double-click, or a retry -- the first one's claim, not another",
      { timeout: 30_000 },
      async () => {
        const group = await groupOf(rushBatchId);
        const press = claimArgs(group, 1, fromProfile());
        const claimed = { ok: true, claimBatchId: press.key, count: 1 };
        posts.sent = [];

        const held = await holdMember(BUYER);
        try {
          as(BUYER);
          const first = claimListings(press);
          await waitUntil(held.holding);
          // The second press gets past the check up front (nothing's committed yet) and waits its
          // turn in the transaction, then finds the first one's claim.
          const second = claimListings(press);
          await waitUntil(held.queued);
          await held.release();
          expect(await first).toEqual({ ...claimed, already: false });
          expect(await second).toEqual({ ...claimed, already: true });
        } finally {
          await held.end();
        }

        // Pressed again after the connection dropped, having picked 2 meanwhile: still that one claim.
        expect(
          await claimListings({ ...claimArgs(group, 2, fromProfile()), key: press.key }),
        ).toEqual({ ...claimed, already: true });
        expect(await prisma.marketClaim.count({ where: { batchId: press.key } })).toBe(1);
        expect(await open()).toBe(1);
        // Told once.
        expect(await prisma.discordDm.count({ where: { entityId: press.key } })).toBe(2);
        expect(posts.sent).toHaveLength(1);

        // Someone else's key claims nothing under it.
        as(BUYER2);
        expect(
          await claimListings({ ...claimArgs(group, 1, fromBook()), key: press.key }),
        ).toMatchObject({ ok: false });
        expect(await open()).toBe(1);
      },
    );

    it("holds a win to one claim that isn't cancelled, in the database itself", async () => {
      const live = await prisma.marketClaim.findFirstOrThrow({
        where: { listing: { batchId: rushBatchId }, buyerId: BUYER2 },
      });
      // A second live claim on that win, written straight to the table: refused.
      await expect(
        prisma.marketClaim.create({
          data: { ...live, id: crypto.randomUUID(), batchId: crypto.randomUUID() },
        }),
      ).rejects.toMatchObject({ code: "P2002" });

      // Released back onto the market, it takes a new claim, and the old one stays as history.
      as(SELLER);
      expect(
        await cancelClaim({ claimId: live.id, reason: "Card declined", relist: true }),
      ).toMatchObject({ ok: true });
      as(BUYER2);
      expect(
        await claimListings(claimArgs(await groupOf(rushBatchId), 2, fromBook())),
      ).toMatchObject({ ok: true, count: 2 });
      const history = await prisma.marketClaim.findMany({
        where: { listingId: live.listingId },
        orderBy: { createdAt: "asc" },
      });
      expect(history.map((c) => c.status)).toEqual(["CANCELLED", "CLAIMED"]);
      expect(await open()).toBe(0);
    });
  });

  describe("past two wins per address", () => {
    let limitBatchId = "";
    let spreadBatchId = "";
    let pastClaimId = "";
    // 1 Main St, Tulsa; and 5 Pine St, Moore.
    const home = () => ({ kind: "profile", profileId: refs.profile });
    const elsewhere = () => ({ kind: "profile", profileId: refs.profile2 });
    const headsUp = "Heads up: buyer now has 3 wins of this going to one address";

    it("warns before a third win to one address, and claims nothing until the buyer says they understand", async () => {
      as(SELLER);
      const made = await createListings({
        fields: listingFields({
          url: "https://www.target.com/p/x/-/A-99800003",
          accounts: Array.from({ length: 6 }, (_, i) => `l${i + 1}@icloud.com`).join("\n"),
        }),
      });
      expect(made).toMatchObject({ ok: true, count: 6 });
      if (!made.ok) return;
      limitBatchId = made.batchId;
      const group = await groupOf(limitBatchId);

      as(BUYER);
      posts.sent = [];
      const three = claimArgs(group, 3, home());
      // The buyer's wins of the products above ship to 1 Main St too, but they're other
      // raffles': none of them count.
      expect(await claimListings(three)).toEqual({
        ok: false,
        error: `3 wins would ship to 1 Main St, Tulsa, OK. ${ADDRESS_LIMIT_RISK}`,
        crowded: [{ key: expect.any(String), line: "1 Main St, Tulsa, OK", wins: 3, earlier: 0 }],
      });
      expect(await claimListings({ ...three, addressLimitOk: false })).toMatchObject({
        ok: false,
        crowded: [{ wins: 3 }],
      });
      // Nothing claimed, and nobody told.
      expect(
        await prisma.marketClaim.count({ where: { listing: { batchId: limitBatchId } } }),
      ).toBe(0);
      expect(await prisma.discordDm.count({ where: { entityId: three.key } })).toBe(0);
      expect(posts.sent).toEqual([]);

      // Two to one address is within it.
      const spread = await claimListings(claimArgs(group, 3, [home(), home(), elsewhere()]));
      expect(spread).toMatchObject({ ok: true, count: 3 });
      if (!spread.ok) return;
      spreadBatchId = spread.claimBatchId;
      const ids = (await winsOf(spreadBatchId)).map((c) => c.id);
      expect(
        await prisma.marketClaimEvent.count({
          where: { claimId: { in: ids }, kind: "address_warning" },
        }),
      ).toBe(0);
      const told = await prisma.discordDm.findFirstOrThrow({
        where: { entityId: spreadBatchId, kind: "market_claimed_seller" },
      });
      expect(told.content).not.toContain("Heads up");
    });

    it("counts the buyer's earlier wins of it, however the address is spelled, and goes past only once they understand", async () => {
      const group = await groupOf(limitBatchId);
      const respelled = await prisma.savedAddress.create({
        data: {
          discordUserId: BUYER,
          label: "Home again",
          firstName: "Bea",
          lastName: "Buyer",
          shipLine1: "1 MAIN STREET",
          shipCity: "Tulsa",
          shipState: "OK",
          shipPostalCode: "74103-4410",
        },
      });

      as(BUYER);
      const one = claimArgs(group, 1, {
        kind: "address_book",
        addressId: respelled.id,
        cardId: refs.ownCard,
      });
      expect(await claimListings(one)).toEqual({
        ok: false,
        error: `3 wins would ship to 1 MAIN STREET, Tulsa, OK, counting 2 you already claimed. ${ADDRESS_LIMIT_RISK}`,
        crowded: [
          { key: expect.any(String), line: "1 MAIN STREET, Tulsa, OK", wins: 1, earlier: 2 },
        ],
      });

      // The same press, once they've ticked the box.
      const past = await claimListings({ ...one, addressLimitOk: true });
      expect(past).toMatchObject({ ok: true, count: 1, already: false });
      if (!past.ok) return;
      const [claim] = await winsOf(past.claimBatchId);
      pastClaimId = claim.id;
      // On the claim, for the seller to see, and in their DM -- but not the address.
      expect(
        await prisma.marketClaimEvent.findFirstOrThrow({
          where: { claimId: claim.id, kind: "address_warning" },
        }),
      ).toMatchObject({
        source: "buyer",
        detail:
          "3 wins to 1 MAIN STREET, Tulsa, OK, past 2 per address. The buyer was told the extra ones are likely to be cancelled.",
      });
      const told = await prisma.discordDm.findFirstOrThrow({
        where: { entityId: past.claimBatchId, kind: "market_claimed_seller" },
      });
      expect(told.content).toContain(headsUp);
      expect(told.content).not.toContain("MAIN STREET");
    });

    it("leaves a cancelled win out of the count", async () => {
      as(SELLER);
      expect(
        await cancelClaim({ claimId: pastClaimId, reason: "Over the address limit", relist: true }),
      ).toMatchObject({ ok: true });
      as(BUYER);
      // The first claim's two, not the cancelled third.
      expect(await claimListings(claimArgs(await groupOf(limitBatchId), 1, home()))).toMatchObject({
        ok: false,
        crowded: [{ wins: 1, earlier: 2 }],
      });
    });

    it("asks before moving a win onto a full address, and keeps the old details until the buyer understands", async () => {
      const [, , moved] = await winsOf(spreadBatchId);
      expect(moved.shipCity).toBe("Moore");
      const move = { claimBatchId: spreadBatchId, claimId: moved.id, source: home() };
      const shipCity = async () =>
        (await prisma.marketClaim.findUniqueOrThrow({ where: { id: moved.id } })).shipCity;
      const changedDms = () =>
        prisma.discordDm.findMany({
          where: { entityId: spreadBatchId, kind: "market_checkout_changed" },
        });

      as(BUYER);
      expect(await changeClaimCheckout(move)).toEqual({
        ok: false,
        error: `3 wins would ship to 1 Main St, Tulsa, OK, counting 2 you already claimed. ${ADDRESS_LIMIT_RISK}`,
        crowded: [{ key: expect.any(String), line: "1 Main St, Tulsa, OK", wins: 1, earlier: 2 }],
      });
      expect(await shipCity()).toBe("Moore");
      expect(
        await prisma.marketClaimEvent.count({ where: { claimId: moved.id, kind: "card_changed" } }),
      ).toBe(0);
      expect(await changedDms()).toEqual([]);

      expect(await changeClaimCheckout({ ...move, addressLimitOk: true })).toMatchObject({
        ok: true,
      });
      expect(await shipCity()).toBe("Tulsa");
      expect(
        await prisma.marketClaimEvent.findFirstOrThrow({
          where: { claimId: moved.id, kind: "address_warning" },
        }),
      ).toMatchObject({
        detail: expect.stringContaining("3 wins to 1 Main St, Tulsa, OK, past 2 per address."),
      });
      const [told] = await changedDms();
      expect(told.content).toContain("on win 3 of 2 × ");
      expect(told.content).toContain(headsUp);

      // Back where it was, it's within the limit again: nothing to ask.
      expect(await changeClaimCheckout({ ...move, source: elsewhere() })).toMatchObject({
        ok: true,
      });
      expect(await shipCity()).toBe("Moore");
    });
  });
});
