/**
 * The Shikari export's server half: who goes out, the raffles each profile goes out entered in,
 * and when the Miscellaneous line's products and picks go.
 *
 * The properties with something behind them: one Shikari runs everyone, so every active profile
 * on the operator's bot goes out, whoever's it is and however many they have -- and nobody
 * else's, nor one switched off or flagged with an error; every raffle on the site goes out,
 * whoever has entered it, with each profile entered in just the ones its member's entry covers.
 * The Miscellaneous line goes only when its box is ticked, with the tasks section on. A member's
 * raffle-only logins go out with their passwords, switched-on and the operator's only, counted
 * in the audit.
 *
 * Real database, real vault crypto under a throwaway key. Nothing here is logged.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/db/client";
import { MISC_LINE } from "@/lib/products/misc-line";
import { defaultInstanceConfig, type ShikariInstanceConfig } from "@/lib/shikari/config";
import { buildShikariPayload } from "@/lib/shikari/payload";
import { encrypt, resetKeyringCache } from "@/lib/vault/crypto";

const canRun = Boolean(process.env.DATABASE_URL);

const SITE = "target";
/** The operator, whose bot every profile here is assigned to: also a member, with seven. */
const OPERATOR = "999900000000001111";
/** A member with one profile -- and another runner, whose bot nothing here goes out for. */
const OTHER = "999900000000001112";
/** A member with three profiles and raffle-only logins, entered with all of them. */
const FOURTH = "999900000000001114";
/** A member with raffle-only logins and no profile at all. */
const FIFTH = "999900000000001115";
const PREFIX = "raffle-pay-spec-";
const SKU = "99800001";
const QUIET_SKU = "99800002";
/** In a set of the Miscellaneous line. */
const LINE_SKU = "99800011";
/** In a set of no line: runs from "Target". */
const PLAIN_SKU = "99800012";

let saved: NodeJS.ProcessEnv;

async function profile(owner: string, name: string, runner = OPERATOR) {
  const account = await prisma.vaultAccount.create({
    data: {
      siteKey: SITE,
      email: `${PREFIX}${name.replace(/\W+/g, "")}@example.com`,
      discordUserId: owner,
      assigneeId: runner,
    },
  });
  await prisma.vaultProfile.create({
    data: {
      siteKey: SITE,
      discordUserId: owner,
      name,
      profileKey: name,
      accountId: account.id,
      firstName: "Test",
      lastName: "Member",
      shipLine1: "1 Main St",
      shipCity: "Tulsa",
      shipState: "OK",
      shipPostalCode: "74103",
      cardBrand: "visa",
      cardLast4: "1111",
      cardExpMonth: "12",
      cardExpYear: "2030",
      cardNumberEnc: encrypt("4111111111111111", { entity: "vault_profile", field: "card_number" }),
      cardCvvEnc: encrypt("123", { entity: "vault_profile", field: "card_cvv" }),
    },
  });
}

/** What Shikari should hold, set up as it is out of the box but for these sections. */
async function payload(sections: Partial<ShikariInstanceConfig["sections"]> = {}) {
  const config = defaultInstanceConfig();
  const result = await buildShikariPayload(OPERATOR, {
    sections: { ...config.sections, ...sections },
  });
  if (!result.ok) throw new Error(result.error);
  return result.instance;
}

const names = (list: { name: string }[]) => list.map((p) => p.name.replace(PREFIX, ""));

describe.skipIf(!canRun)("the Shikari payload", () => {
  beforeAll(async () => {
    saved = { ...process.env };
    for (const name of Object.keys(process.env)) {
      if (name.startsWith("VAULT_KEY")) delete process.env[name];
    }
    process.env.VAULT_KEY_K1 = randomBytes(32).toString("base64");
    process.env.VAULT_KEY_ACTIVE = "k1";
    resetKeyringCache();

    await cleanup();
    await prisma.discordMember.createMany({
      data: [OPERATOR, OTHER].map((discordUserId) => ({
        discordUserId,
        username: `${PREFIX}${discordUserId.slice(-3)}`,
        roles: [],
      })),
    });
    for (let i = 1; i <= 7; i++) await profile(OPERATOR, `${PREFIX}op - ${i}`);
    await profile(OTHER, `${PREFIX}other - 1`);

    const raffle = await prisma.raffle.create({
      data: {
        siteKey: SITE,
        sku: SKU,
        name: `${PREFIX}open raffle`,
        url: `https://www.target.com/p/x/-/A-${SKU}`,
        createdBy: OPERATOR,
      },
    });
    // Nobody has entered this one: still in every export, as every raffle listed is.
    await prisma.raffle.create({
      data: {
        siteKey: SITE,
        sku: QUIET_SKU,
        name: `${PREFIX}quiet raffle`,
        url: `https://www.target.com/p/x/-/A-${QUIET_SKU}`,
        createdBy: OPERATOR,
      },
    });
    for (const discordUserId of [OPERATOR, OTHER]) {
      await prisma.raffleEntry.create({ data: { raffleId: raffle.id, discordUserId } });
    }
  });

  afterAll(async () => {
    await cleanup();
    process.env = saved;
    resetKeyringCache();
    await prisma.$disconnect();
  });

  it("holds everyone's profiles, however many they have, and nobody else's", async () => {
    await profile(OTHER, `${PREFIX}theirs - 1`, OTHER);
    const { profiles, known } = await payload();
    expect(names(profiles)).toEqual([
      ...[1, 2, 3, 4, 5, 6, 7].map((i) => `op - ${i}`),
      "other - 1",
    ]);
    const why = (name: string) => known.find((p) => p.name === `${PREFIX}${name}`)?.why;
    expect(why("op - 7")).toBeNull();
    expect(why("theirs - 1")).toBe("runner");
  });

  it("holds every raffle on the site, and enters every profile of the members who entered", async () => {
    const { profiles, raffles } = await payload();
    expect(profiles.every((p) => p.raffles.includes(SKU))).toBe(true);
    expect(raffles).toEqual(
      expect.arrayContaining([
        { sku: SKU, name: `${PREFIX}open raffle` },
        { sku: QUIET_SKU, name: `${PREFIX}quiet raffle` },
      ]),
    );
  });

  it("records whose secrets left, once for each member", async () => {
    const audits = () =>
      prisma.vaultExport.findMany({
        where: { targetDiscordId: { in: [OPERATOR, OTHER] }, actorDiscordId: OPERATOR },
        orderBy: { targetDiscordId: "asc" },
        select: { targetDiscordId: true, scope: true, profileCount: true },
      });
    await prisma.vaultExport.deleteMany({ where: { actorDiscordId: OPERATOR } });
    await payload();
    expect(await audits()).toEqual([
      { targetDiscordId: OPERATOR, scope: "instance", profileCount: 7 },
      { targetDiscordId: OTHER, scope: "instance", profileCount: 1 },
    ]);
  });

  it("refuses to build a backup with nobody in it", async () => {
    // Nothing is on FIFTH's bot.
    expect(await buildShikariPayload(FIFTH, defaultInstanceConfig())).toEqual({
      ok: false,
      error: "There are no active Target profiles on your bot to export.",
    });
  });

  it("enters only the profiles an entry is narrowed to", async () => {
    const entry = await prisma.raffleEntry.findFirstOrThrow({
      where: { discordUserId: OPERATOR, raffle: { sku: SKU } },
    });
    const six = await prisma.vaultProfile.findFirstOrThrow({
      where: { name: `${PREFIX}op - 6` },
    });
    await prisma.raffleEntry.update({ where: { id: entry.id }, data: { allProfiles: false } });
    await prisma.raffleEntryProfile.create({ data: { entryId: entry.id, profileId: six.id } });

    const { profiles } = await payload();
    expect(names(profiles.filter((p) => p.raffles.length > 0))).toEqual(["op - 6", "other - 1"]);
  });

  it("leaves a profile flagged with an error out, and says so", async () => {
    const two = await prisma.vaultProfile.findFirstOrThrow({
      where: { name: `${PREFIX}op - 2` },
      select: { id: true },
    });
    await prisma.vaultProfileError.create({
      data: { profileId: two.id, note: "Bad zip", flaggedBy: OPERATOR },
    });
    try {
      const { profiles, known } = await payload();
      expect(names(profiles)).not.toContain("op - 2");
      expect(known.find((p) => p.name === `${PREFIX}op - 2`)?.why).toBe("error");
    } finally {
      await prisma.vaultProfileError.deleteMany({ where: { profileId: two.id } });
    }
  });

  describe("and raffle-only logins", () => {
    /** A raffle-only login, its password "<name>-pass", on the operator's bot unless said. */
    const raffleLogin = (
      owner: string,
      name: string,
      over: { active?: boolean; runner?: string } = {},
    ) =>
      prisma.vaultAccount.create({
        data: {
          siteKey: SITE,
          email: `${PREFIX}${name}@example.com`,
          discordUserId: owner,
          assigneeId: over.runner ?? OPERATOR,
          active: over.active ?? true,
          raffleOnly: true,
          passwordEnc: encrypt(`${name}-pass`, { entity: "vault_account", field: "password" }),
        },
      });

    beforeAll(async () => {
      await prisma.discordMember.createMany({
        data: [FOURTH, FIFTH].map((discordUserId) => ({
          discordUserId,
          username: `${PREFIX}${discordUserId.slice(-3)}`,
          roles: [],
        })),
      });
      for (let i = 1; i <= 3; i++) await profile(FOURTH, `${PREFIX}fourth - ${i}`);
      for (const name of ["l1", "l2", "l3", "l4"]) await raffleLogin(FOURTH, `fourth-${name}`);
      // Switched off, and another runner's: never sent, only known.
      await raffleLogin(FOURTH, "fourth-off", { active: false });
      await raffleLogin(FOURTH, "fourth-theirs", { runner: OTHER });
      for (const name of ["l1", "l2"]) await raffleLogin(FIFTH, `fifth-${name}`);
      const raffle = await prisma.raffle.findFirstOrThrow({ where: { sku: SKU } });
      for (const discordUserId of [FOURTH, FIFTH]) {
        await prisma.raffleEntry.create({
          data: { raffleId: raffle.id, discordUserId, allProfiles: true },
        });
      }
    });

    const emails = (list: { email: string }[]) =>
      list.map((l) => l.email.replace(`${PREFIX}`, "").replace("@example.com", ""));

    it("all go out, for a member with profiles and for one without", async () => {
      const { profiles, raffleLogins, knownLogins } = await payload();
      expect(names(profiles.filter((p) => p.ownerId === FOURTH))).toHaveLength(3);
      expect(emails(raffleLogins)).toEqual([
        "fifth-l1",
        "fifth-l2",
        "fourth-l1",
        "fourth-l2",
        "fourth-l3",
        "fourth-l4",
      ]);
      // Each with its password, entered by "all profiles" like the member's profiles are.
      expect(raffleLogins.find((l) => l.email === `${PREFIX}fourth-l1@example.com`)).toMatchObject({
        ownerId: FOURTH,
        password: "fourth-l1-pass",
        mailbox: null,
        raffles: [SKU],
      });
      // The rest are known, so the builder can say why one came off.
      const why = (email: string) =>
        knownLogins.find((k) => k.email === `${PREFIX}${email}@example.com`)?.why;
      expect(why("fourth-l4")).toBeNull();
      expect(why("fourth-off")).toBe("inactive");
      expect(why("fourth-theirs")).toBe("runner");
    });

    it("are counted as accounts going out", async () => {
      await prisma.vaultExport.deleteMany({ where: { actorDiscordId: OPERATOR } });
      await payload();
      const audit = await prisma.vaultExport.findMany({
        where: { targetDiscordId: { in: [FOURTH, FIFTH] }, format: "shikari" },
        orderBy: { targetDiscordId: "asc" },
        select: { profileCount: true, accountCount: true },
      });
      expect(audit).toEqual([
        { profileCount: 3, accountCount: 4 },
        { profileCount: 0, accountCount: 2 },
      ]);
    });
  });

  describe("and the Miscellaneous line", () => {
    /** The line, when this test had to make it: the local database may already have one. */
    let madeLine: string | null = null;

    beforeAll(async () => {
      let line = await prisma.dropLine.findFirst({
        where: { siteKey: SITE, name: { equals: MISC_LINE, mode: "insensitive" } },
      });
      if (!line) {
        line = await prisma.dropLine.create({
          data: { siteKey: SITE, name: MISC_LINE, sortOrder: 999 },
        });
        madeLine = line.id;
      }
      await prisma.dropSet.create({
        data: { siteKey: SITE, name: `${PREFIX}odds and ends`, lineId: line.id },
      });
      // The operator picks both, on every profile.
      for (const [sku, setName] of [
        [LINE_SKU, `${PREFIX}odds and ends`],
        [PLAIN_SKU, `${PREFIX}cards`],
      ]) {
        const product = await prisma.dropProduct.create({
          data: {
            siteKey: SITE,
            setName,
            name: `${PREFIX}${sku}`,
            url: `https://www.target.com/p/x/-/A-${sku}`,
            sku,
            createdBy: OPERATOR,
          },
        });
        await prisma.productSelection.create({
          data: { productId: product.id, discordUserId: OPERATOR },
        });
      }
    });

    afterAll(async () => {
      await cleanupProducts();
      if (madeLine) await prisma.dropLine.delete({ where: { id: madeLine } });
    });

    /** Our two products as an instance gets them: TCIN and whether it's the line's. */
    const ours = (products: { sku: string; misc: boolean }[]) =>
      products.filter((p) => [LINE_SKU, PLAIN_SKU].includes(p.sku)).map((p) => [p.sku, p.misc]);
    const picks = (profiles: { skus: string[] }[]) =>
      profiles.map((p) => p.skus.filter((sku) => [LINE_SKU, PLAIN_SKU].includes(sku)));

    const mine = (profiles: { ownerId: string; skus: string[] }[]) =>
      picks(profiles.filter((p) => p.ownerId === OPERATOR));

    it("goes only when Shikari is set to run it", async () => {
      const on = await payload({ misc: true });
      expect(on.runsMisc).toBe(true);
      expect(ours(on.products)).toEqual([
        [LINE_SKU, true],
        [PLAIN_SKU, false],
      ]);
      expect(mine(on.profiles)).toEqual(Array(7).fill([LINE_SKU, PLAIN_SKU]));

      // Off, neither the product nor a pick of it goes: the line is Valor's.
      const off = await payload({ misc: false });
      expect(off.runsMisc).toBe(false);
      expect(ours(off.products)).toEqual([[PLAIN_SKU, false]]);
      expect(mine(off.profiles)).toEqual(Array(7).fill([PLAIN_SKU]));
    });

    it("isn't run with the tasks section off, box ticked or not", async () => {
      const instance = await payload({ tasks: false, misc: true });
      expect(instance.runsMisc).toBe(false);
      expect(ours(instance.products)).toEqual([[PLAIN_SKU, false]]);
    });
  });
});

async function cleanupProducts() {
  // Picks go with their products.
  await prisma.dropProduct.deleteMany({
    where: { siteKey: SITE, sku: { in: [LINE_SKU, PLAIN_SKU] } },
  });
  await prisma.dropSet.deleteMany({ where: { siteKey: SITE, name: { startsWith: PREFIX } } });
}

async function cleanup() {
  await cleanupProducts();
  await prisma.raffle.deleteMany({ where: { sku: { in: [SKU, QUIET_SKU] } } });
  const members = [OPERATOR, OTHER, FOURTH, FIFTH];
  await prisma.vaultExport.deleteMany({ where: { targetDiscordId: { in: members } } });
  await prisma.vaultProfile.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.vaultAccount.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: members } } });
}
