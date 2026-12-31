/**
 * A claim following what it was copied from, against the real database.
 *
 * What's pinned: a claim records where its copy came from; saving that profile -- or that address
 * or card from the address book -- copies the edit onto every claim of the buyer's the seller
 * hasn't ordered, a new card included, with one DM to the seller per claim and a line in its
 * history, and a save that changes nothing tells nobody; an ordered claim, and an erased card,
 * stay as they were; a renumbered profile only relabels its claims; switching a claim to another
 * profile moves what it follows and gives its card 14 days again; deleting the profile leaves the
 * copy; and an edit that puts a raffle's wins past the per-address limit goes through, with the
 * seller told nobody warned the buyer.
 *
 * Driven through the real actions. Faked: who is signed in, Next's cache revalidation, the vault's
 * change notices and the #marketplace posts. DMs go nowhere (DISCORD_BOT_TOKEN cleared, so each is
 * recorded SKIPPED) and fetch throws if anything tries.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import { changeClaimCheckout, claimListings } from "@/lib/marketplace/actions";
import { siteStyle } from "@/lib/sites";
import { deleteProfiles, reorderProfiles, saveProfile } from "@/lib/vault/actions";
import { saveSavedAddress, saveSavedCard } from "@/lib/vault/address-book-actions";
import { openCard, sealCard } from "@/lib/vault/card-secrets";

const BUYER_VIEWER = vi.hoisted(() => ({
  discordUserId: "999900000000001802",
  username: "claimfollow",
  displayName: "Follow Buyer",
  avatarUrl: null,
  isOg: false,
  isAdmin: false,
  adminSites: [],
  coveringSites: [],
  isServices: false,
  isSeller: false,
  signedInAs: null,
}));
vi.mock("@/lib/auth/guard", () => ({
  requireMember: async () => BUYER_VIEWER,
  currentViewer: async () => BUYER_VIEWER,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/vault/audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/vault/audit")>()),
  recordChange: async () => {},
  recordBulkChange: async () => {},
}));
vi.mock("@/lib/discord/webhook", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord/webhook")>()),
  postWebhook: async () => true,
}));

const canRun = Boolean(process.env.DATABASE_URL && process.env.VAULT_KEY_ACTIVE);

const SELLER = "999900000000001801";
const BUYER = BUYER_VIEWER.discordUserId;
const IDS = [SELLER, BUYER];
const PREFIX = "claim-follow-";
const PAN = "4242424242424242";
const PAN2 = "5555555555554444";
const PAN3 = "4000056655665556";
const savedToken = process.env.DISCORD_BOT_TOKEN;

const refs = { a: "", b: "", c: "", address: "", card: "" };

async function cleanup() {
  await prisma.marketClaim.deleteMany({ where: { buyerId: { in: IDS } } });
  await prisma.marketListing.deleteMany({ where: { sellerId: { in: IDS } } });
  await prisma.discordDm.deleteMany({ where: { recipientId: { in: IDS } } });
  await prisma.vaultProfile.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.vaultAccount.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.savedAddress.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.savedCard.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: IDS } } });
}

/** One of the buyer's Target profiles, as the vault holds it. */
async function profile(n: number, ship: { shipLine1: string; shipPostalCode: string }, pan: string, last4: string) {
  const account = await prisma.vaultAccount.create({
    data: { siteKey: "target", email: `${PREFIX}${n}@example.com`, discordUserId: BUYER, assigneeId: BUYER },
  });
  const row = await prisma.vaultProfile.create({
    data: {
      siteKey: "target",
      discordUserId: BUYER,
      name: `${PREFIX}buyer - ${n}`,
      profileKey: `${PREFIX}buyer-${n}`,
      accountId: account.id,
      firstName: "Fay",
      lastName: "Follow",
      phone: "4055550100",
      shipCity: "Tulsa",
      shipState: "OK",
      ...ship,
      cardBrand: "visa",
      cardLast4: last4,
      cardExpMonth: "12",
      cardExpYear: "2030",
      ...sealCard(pan, "123", "vault_profile"),
    },
  });
  return row.id;
}

/** The profile form as the buyer would send it back: what the profile holds now, and `patch`. */
async function editProfile(profileId: string, patch: Record<string, string> = {}) {
  const now = await prisma.vaultProfile.findUniqueOrThrow({ where: { id: profileId }, include: { account: true } });
  const fields: Record<string, string> = {
    profileId,
    siteKey: now.siteKey,
    email: now.account.email,
    firstName: now.firstName,
    lastName: now.lastName,
    phone: now.phone ?? "",
    shipLine1: now.shipLine1,
    shipLine2: now.shipLine2 ?? "",
    shipCity: now.shipCity,
    shipState: now.shipState,
    shipPostalCode: now.shipPostalCode,
    sameBillingAndShipping: "on",
    cardExpMonth: now.cardExpMonth,
    cardExpYear: now.cardExpYear,
    ...patch,
  };
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  const result = await saveProfile(form);
  if (!result.ok) throw new Error(result.error);
}

let products = 0;

/**
 * The buyer claiming wins of one product, one source per win: their claims, Win 1 first. Each call
 * is its own product unless named, so one test's addresses never count against another's.
 */
async function claim(sources: object[], name = `${PREFIX}Product ${++products}`) {
  const batchId = crypto.randomUUID();
  const deadline = new Date(Date.now() + 2 * 86_400_000);
  await prisma.marketListing.createMany({
    data: sources.map(() => ({ sellerId: SELLER, siteKey: "target", name, qty: 1, priceCents: 2999, feeCents: 1000, deadline, batchId })),
  });
  const result = await claimListings({
    key: crypto.randomUUID(),
    batchId,
    terms: { name, qty: 1, priceCents: 2999, feeCents: 1000, deadline: deadline.toISOString() },
    count: sources.length,
    sources,
    confirmFeeCents: sources.length * 1000,
  });
  if (!result.ok) throw new Error(result.error);
  return prisma.marketClaim.findMany({ where: { batchId: result.claimBatchId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
}

const fromProfile = (profileId: string) => ({ kind: "profile", profileId });
const reread = (id: string) => prisma.marketClaim.findUniqueOrThrow({ where: { id } });
const cardOf = (claim: { cardNumberEnc: string | null; cardCvvEnc: string | null }) =>
  openCard({ cardNumberEnc: claim.cardNumberEnc!, cardCvvEnc: claim.cardCvvEnc! }, "market_claim");
const edits = (claimIds: string[]) => prisma.marketClaimEvent.count({ where: { claimId: { in: claimIds }, kind: "source_edited" } });
const sellerDms = (batchId: string) =>
  prisma.discordDm.findMany({ where: { recipientId: SELLER, kind: "market_checkout_changed", entityId: batchId } });

describe.skipIf(!canRun)("a claim following what it was copied from", () => {
  beforeAll(async () => {
    delete process.env.DISCORD_BOT_TOKEN;
    vi.stubGlobal("fetch", async () => {
      throw new Error("no network in tests");
    });
    await cleanup();
    await prisma.discordMember.createMany({
      data: IDS.map((discordUserId) => ({ discordUserId, username: `${PREFIX}${discordUserId.slice(-3)}`, roles: [] })),
    });
    refs.a = await profile(1, { shipLine1: "1 Main St", shipPostalCode: "74103" }, PAN, "4242");
    refs.b = await profile(2, { shipLine1: "5 Pine St", shipPostalCode: "74104" }, PAN2, "4444");
    refs.c = await profile(3, { shipLine1: "8 Cedar Ct", shipPostalCode: "74105" }, PAN, "4242");
    const address = await prisma.savedAddress.create({
      data: {
        discordUserId: BUYER,
        label: "Home",
        firstName: "Fay",
        lastName: "Follow",
        phone: "4055550100",
        shipLine1: "2 Oak Ave",
        shipCity: "Yukon",
        shipState: "OK",
        shipPostalCode: "73099",
      },
    });
    refs.address = address.id;
    const card = await prisma.savedCard.create({
      data: {
        discordUserId: BUYER,
        label: null,
        cardBrand: "visa",
        cardLast4: "5556",
        cardExpMonth: "11",
        cardExpYear: "2031",
        ...sealCard(PAN3, "456", "saved_card"),
      },
    });
    refs.card = card.id;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (savedToken !== undefined) process.env.DISCORD_BOT_TOKEN = savedToken;
    await cleanup();
    await prisma.$disconnect();
  });

  it("records where each claim's copy came from", async () => {
    const [onProfile] = await claim([fromProfile(refs.a)]);
    expect(onProfile).toMatchObject({ sourceProfileId: refs.a, sourceAddressId: null, sourceCardId: null });

    const [onBook] = await claim([{ kind: "address_book", addressId: refs.address, cardId: refs.card }]);
    expect(onBook).toMatchObject({ sourceProfileId: null, sourceAddressId: refs.address, sourceCardId: refs.card });
  });

  it("carries a profile edit onto every open claim made with it, telling the seller once", async () => {
    const wins = await claim([fromProfile(refs.a), fromProfile(refs.a)]);
    const ids = wins.map((win) => win.id);

    await editProfile(refs.a, { shipLine1: "77 New Rd", phone: "4055550199" });
    for (const id of ids) {
      const now = await reread(id);
      expect(now).toMatchObject({ shipLine1: "77 New Rd", phone: "4055550199", status: "CLAIMED" });
      // The same card, copied afresh for the claim.
      expect(cardOf(now).number).toBe(PAN);
    }
    expect(await edits(ids)).toBe(2);
    const dms = await sellerDms(wins[0].batchId);
    expect(dms).toHaveLength(1);
    expect(dms[0].content).toContain("Follow Buyer updated the checkout details** on 2 wins of");

    // Saved again with nothing changed: nothing to tell anyone.
    await editProfile(refs.a);
    expect(await edits(ids)).toBe(2);
    expect(await sellerDms(wins[0].batchId)).toHaveLength(1);
  });

  it("puts a new card on the profile onto its claims", async () => {
    const [win] = await claim([fromProfile(refs.b)]);

    await editProfile(refs.b, { cardNumber: PAN3, cardCvv: "789" });
    const now = await reread(win.id);
    expect(now.cardLast4).toBe("5556");
    expect(cardOf(now)).toEqual({ number: PAN3, cvv: "789" });
    expect(await sellerDms(win.batchId)).toHaveLength(1);
  });

  it("leaves an ordered claim as it was ordered, and an erased card erased", async () => {
    const [ordered, erased] = await claim([fromProfile(refs.c), fromProfile(refs.c)]);
    await prisma.marketClaim.update({
      where: { id: ordered.id },
      data: { status: "ORDERED", orderedAt: new Date(), cardNumberEnc: null, cardCvvEnc: null, cardErasedAt: new Date() },
    });
    await prisma.marketClaim.update({
      where: { id: erased.id },
      data: { cardNumberEnc: null, cardCvvEnc: null, cardErasedAt: new Date() },
    });

    await editProfile(refs.c, { shipLine1: "9 Later Ln", cardNumber: PAN2, cardCvv: "321" });

    expect(await reread(ordered.id)).toMatchObject({ shipLine1: "8 Cedar Ct", cardLast4: "4242" });
    // The new address, but no card: one comes back only when the buyer picks it again.
    expect(await reread(erased.id)).toMatchObject({
      shipLine1: "9 Later Ln",
      cardLast4: "4242",
      cardNumberEnc: null,
      cardCvvEnc: null,
    });
    const dms = await sellerDms(erased.batchId);
    expect(dms).toHaveLength(1);
    expect(dms[0].content).toContain("on win 2 of");
  });

  it("only relabels a claim when its profile is renumbered", async () => {
    const [win] = await claim([fromProfile(refs.a)]);
    const mine = await prisma.vaultProfile.findMany({
      where: { discordUserId: BUYER, siteKey: "target" },
      orderBy: { name: "asc" },
      select: { id: true },
    });

    const result = await reorderProfiles({ siteKey: "target", order: mine.map((p) => p.id).reverse() });
    expect(result).toMatchObject({ ok: true });
    const renamed = await prisma.vaultProfile.findUniqueOrThrow({ where: { id: refs.a } });
    const now = await reread(win.id);
    expect(now.sourceLabel).toBe(`${siteStyle("target").label} · ${renamed.name}`);
    expect(now.sourceLabel).not.toBe(win.sourceLabel);
    // Nothing the seller checks out with changed.
    expect(await edits([win.id])).toBe(0);
    expect(await sellerDms(win.batchId)).toHaveLength(0);
  });

  it("carries address book edits: to the address, and to the card", async () => {
    const [win] = await claim([{ kind: "address_book", addressId: refs.address, cardId: refs.card }]);

    const address = new FormData();
    for (const [key, value] of Object.entries({
      addressId: refs.address,
      label: "Home",
      firstName: "Fay",
      lastName: "Follow",
      phone: "4055550100",
      shipLine1: "3 Elm St",
      shipCity: "Yukon",
      shipState: "OK",
      shipPostalCode: "73099",
      sameBillingAndShipping: "on",
    })) {
      address.set(key, value);
    }
    expect(await saveSavedAddress(address)).toMatchObject({ ok: true });
    expect(await reread(win.id)).toMatchObject({ shipLine1: "3 Elm St", sourceLabel: expect.stringContaining("Home") });

    // A reissued card: a new expiry, the number kept.
    const card = new FormData();
    for (const [key, value] of Object.entries({ cardId: refs.card, label: "Chase", cardExpMonth: "1", cardExpYear: "33" })) {
      card.set(key, value);
    }
    expect(await saveSavedCard(card)).toMatchObject({ ok: true });
    const now = await reread(win.id);
    expect(now).toMatchObject({ cardExpMonth: "01", cardExpYear: "2033", sourceLabel: "Home · Chase" });
    expect(cardOf(now).number).toBe(PAN3);

    expect(await edits([win.id])).toBe(2);
    expect(await sellerDms(win.batchId)).toHaveLength(2);
  });

  it("follows the profile it was switched to, with 14 days for its card again", async () => {
    const [win] = await claim([fromProfile(refs.a)]);
    // Claimed three weeks ago, and its card erased for it.
    await prisma.marketClaim.update({
      where: { id: win.id },
      data: { checkoutChosenAt: new Date(Date.now() - 21 * 86_400_000), cardNumberEnc: null, cardCvvEnc: null, cardErasedAt: new Date() },
    });

    const switched = await changeClaimCheckout({ claimBatchId: win.batchId, source: fromProfile(refs.b) });
    expect(switched).toMatchObject({ ok: true });
    const now = await reread(win.id);
    expect(now).toMatchObject({ sourceProfileId: refs.b, cardErasedAt: null });
    expect(now.checkoutChosenAt.getTime()).toBeGreaterThan(Date.now() - 60_000);

    await editProfile(refs.a, { shipLine1: "1 Ignored Way" });
    expect((await reread(win.id)).shipLine1).not.toBe("1 Ignored Way");
    await editProfile(refs.b, { shipLine1: "2 Followed Way" });
    expect((await reread(win.id)).shipLine1).toBe("2 Followed Way");
  });

  it("keeps a Canadian billing address off wins that need a US one", async () => {
    const topps = await profile(5, { shipLine1: "6 Maple St", shipPostalCode: "74107" }, PAN, "4242");
    await prisma.vaultProfile.update({ where: { id: topps }, data: { siteKey: "topps" } });
    const [before] = await claim([fromProfile(topps)]);

    await editProfile(topps, {
      sameBillingAndShipping: "",
      billCountry: "CA",
      billLine1: "100 Queen St W",
      billCity: "Toronto",
      billState: "ON",
      billPostalCode: "M5H 2N2",
      shipLine1: "7 Maple St",
    });
    // The profile took it. The Target win claimed with it keeps what it had.
    expect(await prisma.vaultProfile.findUniqueOrThrow({ where: { id: topps } })).toMatchObject({
      billCountry: "CA",
      shipLine1: "7 Maple St",
    });
    expect(await reread(before.id)).toMatchObject({ billCountry: null, shipLine1: "6 Maple St" });

    // Nor can it be picked for another.
    await expect(claim([fromProfile(topps)])).rejects.toThrow(/bills to Canada, and Target needs/);
  });

  it("keeps the copy when its profile is deleted", async () => {
    const gone = await profile(4, { shipLine1: "4 Gone St", shipPostalCode: "74106" }, PAN, "4242");
    const [win] = await claim([fromProfile(gone)]);

    const form = new FormData();
    form.append("profileId", gone);
    expect(await deleteProfiles(form)).toMatchObject({ ok: true, removed: 1 });
    expect(await reread(win.id)).toMatchObject({ sourceProfileId: null, shipLine1: "4 Gone St", status: "CLAIMED" });
  });

  it("lets an edit put a raffle's wins past the limit, and tells the seller nobody warned the buyer", async () => {
    // Two wins to one address and one to another: within the limit when claimed.
    const wins = await claim([fromProfile(refs.a), fromProfile(refs.a), fromProfile(refs.b)], `${PREFIX}Limited`);
    const a = await prisma.vaultProfile.findUniqueOrThrow({ where: { id: refs.a } });

    await editProfile(refs.b, {
      shipLine1: a.shipLine1,
      shipLine2: a.shipLine2 ?? "",
      shipCity: a.shipCity,
      shipState: a.shipState,
      shipPostalCode: a.shipPostalCode,
    });

    const third = await reread(wins[2].id);
    expect(third.shipLine1).toBe(a.shipLine1);
    const warning = await prisma.marketClaimEvent.findFirst({ where: { claimId: third.id, kind: "address_warning" } });
    expect(warning?.detail).toContain("3 wins to");
    expect(warning?.detail).toContain("after the buyer edited where they ship");
    const [dm] = await sellerDms(third.batchId);
    expect(dm.content).toContain("on win 3 of");
    expect(dm.content).toContain("nobody warned them");
  });
});
