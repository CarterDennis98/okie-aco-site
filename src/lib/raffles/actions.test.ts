/**
 * Raffles listed, entered and deleted, and read back the way the page and the export read them.
 *
 * The properties with something behind them: a member can only narrow an entry to their OWN
 * profiles -- full ones, or raffle-only logins, and no other login -- and once entries are due
 * nothing can be added to one, though all or part of it can still be withdrawn; a raffle-only
 * login's entries pass to the profile it becomes; a raffle can't be listed twice for one product, or listed already due;
 * what the export enters each profile in is exactly what its member chose -- all profiles,
 * some, or none; and deleting a raffle takes its entries with it, but never ones made since
 * the page was loaded.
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
} from "@/db/queries/raffles";
import { saveRaffleEntry } from "@/lib/raffles/actions";
import { createRaffle, deleteRaffle, updateRaffle } from "@/lib/raffles/admin-actions";
import { rafflesByLogin, rafflesByProfile } from "@/lib/raffles/entries";
import { toZonedInput } from "@/lib/raffles/time";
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

/** Form fields for a raffle on `sku`, starting in a day and due in `dueInDays`. */
function fields(sku: string, dueInDays = 3, name = `${PREFIX}raffle ${sku}`) {
  const day = 86_400_000;
  return {
    url: `https://www.target.com/p/x/-/A-${sku}`,
    sku: "",
    name,
    setName: "",
    price: "",
    pasFee: "",
    imageUrl: "",
    startsAt: toZonedInput(new Date(Date.now() + day)),
    dueAt: toZonedInput(new Date(Date.now() + dueInDays * day)),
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

  it("lists a raffle once per product, never already due, and audits it", async () => {
    as(ALICE);
    const made = await createRaffle({
      fields: { ...fields(SKU), setName: "30th Celebration", pasFee: "$15" },
    });
    expect(made).toMatchObject({ ok: true });
    raffleId = made.ok ? made.id : "";
    expect(await createRaffle({ fields: fields(SKU) })).toEqual({
      ok: false,
      error: `There's already a raffle for SKU ${SKU}: “${PREFIX}raffle ${SKU}”. Delete it first to raffle it again.`,
    });
    expect(await createRaffle({ fields: fields(SKU_2, -1) })).toMatchObject({ ok: false });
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
    const raffles = await getRaffles(SITE, { includeClosed: true });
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
      await getRaffles(SITE, { includeClosed: true }),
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

  it("adds nothing once entries are due, still withdraws, and lists the raffle as past", async () => {
    as(ALICE);
    const now = Date.now();
    // Closed early by an edit: started yesterday, due a minute ago.
    const closed = {
      ...fields(SKU),
      startsAt: toZonedInput(new Date(now - 86_400_000)),
      dueAt: toZonedInput(new Date(now - 60_000)),
    };
    expect(await updateRaffle({ id: raffleId, fields: closed })).toEqual({
      ok: true,
      id: raffleId,
    });
    // The edit left the PAS fee blank, which lists none -- and the audit says what it was.
    const edit = await prisma.adminAudit.findFirst({
      where: { action: "raffle.update", entityId: raffleId },
    });
    expect(edit).toMatchObject({ before: { pasFeeCents: 1500 }, after: { pasFeeCents: null } });

    // Entered with every profile: saving the same again changes nothing, and is let through.
    expect(await saveRaffleEntry({ raffleId, mode: "all" })).toEqual({ ok: true });
    // One profile withdrawn: the entry is narrowed to the other...
    expect(await saveRaffleEntry({ raffleId, mode: "some", profileIds: [profileIds.a2] })).toEqual({
      ok: true,
    });
    expect((await getMemberRaffleEntries(ALICE, SITE))[raffleId]).toEqual({
      all: false,
      profileIds: [profileIds.a2],
    });
    // ...and can't be put back: not on its own, not with the one still in, not by "all".
    const added = {
      ok: false,
      error: expect.stringMatching(
        /^Entries were due .* CT, so a profile can't be added now\. You can still withdraw\.$/,
      ),
    };
    for (const attempt of [
      { mode: "some", profileIds: [profileIds.a1] },
      { mode: "some", profileIds: [profileIds.a1, profileIds.a2] },
      // A raffle-only login no more than a profile.
      { mode: "some", profileIds: [profileIds.a2, loginIds.l1] },
      { mode: "all" },
    ]) {
      expect(await saveRaffleEntry({ raffleId, ...attempt })).toMatchObject(added);
    }
    // Nor somebody else's profile, closed or not.
    expect(await saveRaffleEntry({ raffleId, mode: "some", profileIds: [profileIds.b1] })).toEqual({
      ok: false,
      error: "Those aren't your profiles.",
    });
    expect((await getMemberRaffleEntries(ALICE, SITE))[raffleId]).toEqual({
      all: false,
      profileIds: [profileIds.a2],
    });

    // Bob withdraws altogether, and can't come back in.
    as(BOB);
    expect(await saveRaffleEntry({ raffleId, mode: "off" })).toEqual({ ok: true });
    expect((await getMemberRaffleEntries(BOB, SITE))[raffleId]).toBeUndefined();
    for (const attempt of [{ mode: "all" }, { mode: "some", profileIds: [profileIds.b1] }]) {
      expect(await saveRaffleEntry({ raffleId, ...attempt })).toMatchObject({
        ok: false,
        error: expect.stringMatching(/^Entries were due .* CT, so you can't enter now\.$/),
      });
    }
    expect(await prisma.raffleEntry.count({ where: { raffleId } })).toBe(1);

    // Alice's entry is still hers to read, under "Closed": the raffle is off the open
    // list, and on the one with closed raffles, after every open one.
    as(ALICE);
    const open = await getRaffles(SITE);
    expect(open.some((r) => r.id === raffleId)).toBe(false);
    const all = await getRaffles(SITE, { includeClosed: true });
    const at = all.findIndex((r) => r.id === raffleId);
    expect(at).toBeGreaterThanOrEqual(0);
    // After every open one: from it on, the list is closed raffles only. Read off the one list,
    // since other test files add and remove raffles of their own meanwhile.
    expect(all.slice(at).every((r) => r.dueAt <= new Date())).toBe(true);
  });

  it("deletes a raffle with its entries, but not if more came in since the page loaded", async () => {
    as(ALICE);
    // Bob withdrew after entries closed, so one entry is left -- not the two a page loaded
    // before then would send.
    expect(await deleteRaffle({ id: raffleId, entries: 2 })).toEqual({
      ok: false,
      error: "Entries changed since the page loaded. Reload the page and check before deleting.",
    });
    expect(await deleteRaffle({ id: raffleId, entries: 1 })).toEqual({ ok: true, entries: 1 });
    expect(await prisma.raffleEntry.count({ where: { raffleId } })).toBe(0);
    expect(await prisma.raffle.findUnique({ where: { id: raffleId } })).toBeNull();
    // And the product can be raffled again.
    const again = await createRaffle({ fields: fields(SKU) });
    expect(again).toMatchObject({ ok: true });
  });
});

async function cleanup() {
  await prisma.raffle.deleteMany({ where: { sku: { in: [SKU, SKU_2] } } });
  await prisma.vaultProfile.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.vaultAccount.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: [ALICE, BOB] } } });
}
