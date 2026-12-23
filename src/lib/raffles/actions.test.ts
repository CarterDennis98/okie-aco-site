/**
 * Raffles listed, entered and taken down, and read back the way the page and the export read them.
 *
 * The properties with something behind them: a member can only narrow an entry to their OWN
 * profiles -- full ones, or raffle-only logins, and no other login -- and can enter, change it
 * and withdraw for as long as the raffle is listed, however old it is; a raffle-only login's
 * entries pass to the profile it becomes; a raffle can't be listed twice for one product; what
 * the export enters each profile in is exactly what its member chose -- all profiles, some, or
 * none; and taking a raffle down takes its entries with it.
 *
 * Faked: who is signed in (the guard reads a session cookie that can't exist outside a
 * request) and Next's cache revalidation. Everything else is the real database.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import {
  getMemberRaffleEntries,
  getRaffleCounts,
  getRaffleEntries,
  getRaffles,
  hasRaffles,
} from "@/db/queries/raffles";
import { saveRaffleEntry } from "@/lib/raffles/actions";
import { createRaffle, deleteRaffle, updateRaffle } from "@/lib/raffles/admin-actions";
import { rafflesByLogin, rafflesByProfile } from "@/lib/raffles/entries";
import { promoteRaffleLogin } from "@/lib/vault/raffle-logins";

const asking = vi.hoisted(() => ({ viewer: { discordUserId: "" } }));
vi.mock("@/lib/auth/guard", () => ({
  requireMember: async () => asking.viewer,
  requireAdmin: async () => asking.viewer,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const canRun = Boolean(process.env.DATABASE_URL);

const SITE = "target";
const ALICE = "999900000000001101";
const BOB = "999900000000001102";
const PREFIX = "raffle-spec-";
/** TCINs no real product has, so nothing here meets a real raffle. */
const SKU = "99700001";
const SKU_2 = "99700002";

const profileIds: Record<string, string> = {};
const loginIds: Record<string, string> = {};

/** A raffle-only login: an account and nothing on it. */
async function raffleLogin(owner: string, name: string) {
  const account = await prisma.vaultAccount.create({
    data: {
      siteKey: SITE,
      email: `${PREFIX}${name}@example.com`,
      discordUserId: owner,
      assigneeId: owner,
      raffleOnly: true,
    },
  });
  loginIds[name] = account.id;
}

/** A full profile, on a new account -- or on `accountId`, the way a login is finished. */
async function profile(owner: string, name: string, accountId?: string) {
  const account =
    accountId === undefined
      ? await prisma.vaultAccount.create({
          data: {
            siteKey: SITE,
            email: `${PREFIX}${name}@example.com`,
            discordUserId: owner,
            assigneeId: owner,
          },
        })
      : { id: accountId };
  const row = await prisma.vaultProfile.create({
    data: {
      siteKey: SITE,
      discordUserId: owner,
      name: `${PREFIX}${name}`,
      profileKey: `${PREFIX}${name}`,
      accountId: account.id,
      firstName: "Test",
      lastName: "Member",
      shipLine1: "1 Main St",
      shipCity: "Tulsa",
      shipState: "OK",
      shipPostalCode: "74103",
      cardBrand: "visa",
      cardLast4: "4242",
      cardExpMonth: "12",
      cardExpYear: "2030",
      cardNumberEnc: "not-a-real-ciphertext",
      cardCvvEnc: "not-a-real-ciphertext",
    },
  });
  profileIds[name] = row.id;
}

const as = (discordUserId: string) => (asking.viewer = { discordUserId });

/** Form fields for a raffle on `sku`. */
function fields(sku: string, name = `${PREFIX}raffle ${sku}`) {
  return {
    url: `https://www.target.com/p/x/-/A-${sku}`,
    sku: "",
    name,
    setName: "",
    price: "",
    pasFee: "",
    imageUrl: "",
  };
}

describe.skipIf(!canRun)("raffles", () => {
  let raffleId = "";

  beforeAll(async () => {
    await cleanup();
    await prisma.discordMember.createMany({
      data: [ALICE, BOB].map((discordUserId) => ({
        discordUserId,
        username: `${PREFIX}${discordUserId.slice(-3)}`,
        roles: [],
      })),
    });
    await profile(ALICE, "a1");
    await profile(ALICE, "a2");
    await profile(BOB, "b1");
    await raffleLogin(ALICE, "l1");
    await raffleLogin(ALICE, "l2");
    await raffleLogin(BOB, "l3");
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("lists a raffle once per product, and audits it", async () => {
    as(ALICE);
    const made = await createRaffle({
      fields: { ...fields(SKU), setName: "30th Celebration", pasFee: "$15" },
    });
    expect(made).toMatchObject({ ok: true });
    raffleId = made.ok ? made.id : "";
    expect(await createRaffle({ fields: fields(SKU) })).toEqual({
      ok: false,
      error: `SKU ${SKU} is already listed: “${PREFIX}raffle ${SKU}”.`,
    });
    expect(await createRaffle({ fields: { ...fields(SKU_2), extra: "x" } })).toMatchObject({
      ok: false,
    });
    const audit = await prisma.adminAudit.findFirst({
      where: { action: "raffle.create", entityId: raffleId },
    });
    expect(audit?.actorDiscordId).toBe(ALICE);
    // Its set and a win's PAS fee are saved, audited, and read back as the page reads them.
    const saved = { setName: "30th Celebration", pasFeeCents: 1500 };
    expect(audit?.after).toMatchObject(saved);
    expect((await getRaffles(SITE)).find((r) => r.id === raffleId)).toMatchObject(saved);
  });

  it("enters every profile, or only the ones picked, and reads back as the export will", async () => {
    as(ALICE);
    expect(await saveRaffleEntry({ raffleId, mode: "all" })).toEqual({ ok: true });
    as(BOB);
    expect(await saveRaffleEntry({ raffleId, mode: "some", profileIds: [profileIds.b1] })).toEqual({
      ok: true,
    });

    expect(await getMemberRaffleEntries(ALICE, SITE)).toEqual({
      [raffleId]: { all: true, profileIds: [] },
    });
    const raffles = await getRaffles(SITE);
    const entered = rafflesByProfile(
      [
        { id: profileIds.a1, discordUserId: ALICE },
        { id: profileIds.a2, discordUserId: ALICE },
        { id: profileIds.b1, discordUserId: BOB },
      ],
      await getRaffleEntries(SITE, [ALICE, BOB]),
      raffles,
    );
    expect(entered.get(profileIds.a1)).toEqual([SKU]);
    expect(entered.get(profileIds.a2)).toEqual([SKU]);
    expect(entered.get(profileIds.b1)).toEqual([SKU]);
    // Alice's "all" takes in her two raffle-only logins; Bob listed his profile alone.
    expect((await getRaffleCounts(SITE))[raffleId]).toEqual({
      members: 2,
      profiles: 3,
      logins: 2,
      entries: 2,
    });
  });

  it("narrows, widens and withdraws an entry", async () => {
    as(ALICE);
    await saveRaffleEntry({ raffleId, mode: "some", profileIds: [profileIds.a2] });
    expect((await getMemberRaffleEntries(ALICE, SITE))[raffleId]).toEqual({
      all: false,
      profileIds: [profileIds.a2],
    });
    await saveRaffleEntry({ raffleId, mode: "all" });
    expect((await getMemberRaffleEntries(ALICE, SITE))[raffleId]).toEqual({
      all: true,
      profileIds: [],
    });
    await saveRaffleEntry({ raffleId, mode: "off" });
    expect((await getMemberRaffleEntries(ALICE, SITE))[raffleId]).toBeUndefined();
    await saveRaffleEntry({ raffleId, mode: "all" });
  });

  it("refuses somebody else's profile, no profile, and an entry nobody can read", async () => {
    as(BOB);
    expect(await saveRaffleEntry({ raffleId, mode: "some", profileIds: [profileIds.a1] })).toEqual({
      ok: false,
      error: "Those aren't your profiles.",
    });
    expect(await saveRaffleEntry({ raffleId, mode: "some", profileIds: [] })).toEqual({
      ok: false,
      error: "Pick at least one profile, or switch it off.",
    });
    expect(await saveRaffleEntry({ raffleId, mode: "all", discordUserId: ALICE })).toMatchObject({
      ok: false,
    });
    // Bob's entry is still his own one profile.
    expect((await getMemberRaffleEntries(BOB, SITE))[raffleId]).toEqual({
      all: false,
      profileIds: [profileIds.b1],
    });
  });

  it("enters raffle-only logins beside profiles: the member's own, and only raffle-only", async () => {
    as(ALICE);
    // A profile and a raffle-only login, in one list as the page sends them.
    expect(
      await saveRaffleEntry({ raffleId, mode: "some", profileIds: [profileIds.a1, loginIds.l1] }),
    ).toEqual({ ok: true });
    expect((await getMemberRaffleEntries(ALICE, SITE))[raffleId]).toEqual({
      all: false,
      profileIds: [profileIds.a1, loginIds.l1],
    });
    expect((await getRaffleEntries(SITE, [ALICE])).find((e) => e.raffleId === raffleId)).toEqual(
      expect.objectContaining({ profileIds: [profileIds.a1], accountIds: [loginIds.l1] }),
    );
    expect((await getRaffleCounts(SITE))[raffleId]).toMatchObject({ profiles: 2, logins: 1 });

    // A login with a profile on it is entered as that profile, never as a bare login.
    const a2 = await prisma.vaultProfile.findUniqueOrThrow({
      where: { id: profileIds.a2 },
      select: { accountId: true },
    });
    // And nobody else's raffle-only login.
    for (const picked of [[a2.accountId], [loginIds.l1, loginIds.l3]]) {
      expect(await saveRaffleEntry({ raffleId, mode: "some", profileIds: picked })).toEqual({
        ok: false,
        error: "Those aren't your profiles.",
      });
    }

    // Every profile: both of her raffle-only logins, by the rule the export enters them with.
    expect(await saveRaffleEntry({ raffleId, mode: "all" })).toEqual({ ok: true });
    const entered = rafflesByLogin(
      [
        { id: loginIds.l1, discordUserId: ALICE },
        { id: loginIds.l2, discordUserId: ALICE },
        { id: loginIds.l3, discordUserId: BOB },
      ],
      await getRaffleEntries(SITE, [ALICE, BOB]),
      await getRaffles(SITE),
    );
    expect(entered.get(loginIds.l1)).toEqual([SKU]);
    expect(entered.get(loginIds.l2)).toEqual([SKU]);
    expect(entered.get(loginIds.l3)).toEqual([]);

    // Switched off, a raffle-only login is counted out, as a switched-off profile is.
    await prisma.vaultAccount.update({ where: { id: loginIds.l2 }, data: { active: false } });
    expect((await getRaffleCounts(SITE))[raffleId]).toMatchObject({ logins: 1 });
    await prisma.vaultAccount.update({ where: { id: loginIds.l2 }, data: { active: true } });
  });

  it("passes a raffle-only login's entries to the profile it becomes", async () => {
    as(ALICE);
    expect(
      await saveRaffleEntry({ raffleId, mode: "some", profileIds: [profileIds.a1, loginIds.l2] }),
    ).toEqual({ ok: true });
    await profile(ALICE, "l2-finished", loginIds.l2);
    await promoteRaffleLogin(prisma, loginIds.l2, profileIds["l2-finished"]);

    expect(
      await prisma.vaultAccount.findUniqueOrThrow({
        where: { id: loginIds.l2 },
        select: { raffleOnly: true },
      }),
    ).toEqual({ raffleOnly: false });
    // Entered as the profile now, in the same raffle, and as a login no more.
    const entry = (await getRaffleEntries(SITE, [ALICE])).find((e) => e.raffleId === raffleId);
    expect(entry?.profileIds.sort()).toEqual([profileIds.a1, profileIds["l2-finished"]].sort());
    expect(entry?.accountIds).toEqual([]);
    // A profile's login is no raffle-only login: it can't be listed as one any more.
    expect(
      await saveRaffleEntry({ raffleId, mode: "some", profileIds: [loginIds.l2] }),
    ).toMatchObject({ ok: false });
    // Promoting again, or a login that never was raffle-only, changes nothing.
    await promoteRaffleLogin(prisma, loginIds.l2, profileIds["l2-finished"]);
    expect(await prisma.raffleEntryProfile.count({ where: { profileId: profileIds.a1 } })).toBe(1);
    await saveRaffleEntry({ raffleId, mode: "all" });
  });

  it("lets a member change who's in a raffle at any point, an old one included", async () => {
    // Listed two months ago, from when raffles had dates: long past the day entries were due.
    const old = new Date(Date.now() - 60 * 86_400_000);
    await prisma.raffle.update({
      where: { id: raffleId },
      data: { createdAt: old, startsAt: old, dueAt: old },
    });
    const entered = async (who: string) => (await getMemberRaffleEntries(who, SITE))[raffleId];

    as(ALICE);
    expect(await saveRaffleEntry({ raffleId, mode: "all" })).toEqual({ ok: true });
    // One taken out, put back beside a raffle-only login, then every profile again.
    for (const ids of [
      [profileIds.a2],
      [profileIds.a1, profileIds.a2],
      [profileIds.a2, loginIds.l1],
    ]) {
      expect(await saveRaffleEntry({ raffleId, mode: "some", profileIds: ids })).toEqual({
        ok: true,
      });
      const entry = await entered(ALICE);
      expect(entry.all).toBe(false);
      expect(entry.profileIds.toSorted()).toEqual(ids.toSorted());
    }
    expect(await saveRaffleEntry({ raffleId, mode: "all" })).toEqual({ ok: true });
    expect(await entered(ALICE)).toEqual({ all: true, profileIds: [] });
    // Still nobody else's profile.
    expect(await saveRaffleEntry({ raffleId, mode: "some", profileIds: [profileIds.b1] })).toEqual({
      ok: false,
      error: "Those aren't your profiles.",
    });

    // Bob withdraws altogether, and comes back.
    as(BOB);
    expect(await saveRaffleEntry({ raffleId, mode: "off" })).toEqual({ ok: true });
    expect(await entered(BOB)).toBeUndefined();
    expect(await saveRaffleEntry({ raffleId, mode: "all" })).toEqual({ ok: true });
    expect(await entered(BOB)).toEqual({ all: true, profileIds: [] });
  });

  it("lists every raffle, newest first, and keeps entries through an edit", async () => {
    as(ALICE);
    const newer = await createRaffle({ fields: fields(SKU_2) });
    if (!newer.ok) throw new Error(newer.error);
    // Read by these two alone, since other test files add and remove raffles of their own.
    const ours = (await getRaffles(SITE)).map((r) => r.id);
    expect(ours.filter((id) => id === raffleId || id === newer.id)).toEqual([newer.id, raffleId]);
    expect(await hasRaffles()).toBe(true);

    expect(await updateRaffle({ id: raffleId, fields: fields(SKU) })).toEqual({
      ok: true,
      id: raffleId,
    });
    // The edit left the PAS fee blank, which lists none -- and the audit says what it was.
    const edit = await prisma.adminAudit.findFirst({
      where: { action: "raffle.update", entityId: raffleId },
    });
    expect(edit).toMatchObject({ before: { pasFeeCents: 1500 }, after: { pasFeeCents: null } });
    expect(await prisma.raffleEntry.count({ where: { raffleId } })).toBe(2);
  });

  it("takes a raffle down with its entries, whoever has entered since the page loaded", async () => {
    as(ALICE);
    expect(await deleteRaffle({ id: raffleId })).toEqual({ ok: true });
    expect(await prisma.raffleEntry.count({ where: { raffleId } })).toBe(0);
    expect(await prisma.raffle.findUnique({ where: { id: raffleId } })).toBeNull();
    const audit = await prisma.adminAudit.findFirst({
      where: { action: "raffle.delete", entityId: raffleId },
    });
    expect(audit?.before).toMatchObject({ sku: SKU, entries: 2 });
    // Nobody can enter it now, and it can't be taken down twice.
    expect(await saveRaffleEntry({ raffleId, mode: "all" })).toEqual({
      ok: false,
      error: "That raffle isn't listed any more. Reload the page.",
    });
    expect(await deleteRaffle({ id: raffleId })).toMatchObject({ ok: false });
    // The product can be listed again, with nobody entered.
    const again = await createRaffle({ fields: fields(SKU) });
    if (!again.ok) throw new Error(again.error);
    expect(await prisma.raffleEntry.count({ where: { raffleId: again.id } })).toBe(0);
  });
});

async function cleanup() {
  await prisma.raffle.deleteMany({ where: { sku: { in: [SKU, SKU_2] } } });
  await prisma.vaultProfile.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.vaultAccount.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: [ALICE, BOB] } } });
}
