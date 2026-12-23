/**
 * The Shikari export's server half, for raffles and the Miscellaneous line: which raffles each
 * profile goes out entered in, on which instance, and whose entries fall between the
 * instances; and which instances get the line's products and picks.
 *
 * The properties with something behind them: a member's raffle entries follow their profiles
 * through the main/backup split -- the first five (Target's soft cap, in name order) on the
 * main instance, the rest on the backup -- so no profile is entered from two bots; every
 * raffle on the site goes out to every instance, open or closed; and a member whose entries an
 * instance here would run, but who isn't ticked on it, is named rather than silently left out
 * -- while nobody is named for a profile on a bot the export has no instance for. The
 * Miscellaneous line goes only to an instance whose box is ticked, with its tasks section on,
 * and every instance says how many of its profiles picked from it. A member's raffle-only
 * logins go out with their passwords, switched-on and the operator's only, on the main bot's
 * slots their profiles leave and then the backup -- counted in the audit, refused on two
 * instances at once, and named when they fall between the instances.
 *
 * Real database, real vault crypto under a throwaway key. Nothing here is logged.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/db/client";
import { MISC_LINE } from "@/lib/products/misc-line";
import { defaultInstanceConfig, type ShikariInstanceConfig } from "@/lib/shikari/config";
import { buildShikariPayload } from "@/lib/shikari/payload";
import { getShikariMembers } from "@/db/queries/shikari";
import { encrypt, resetKeyringCache } from "@/lib/vault/crypto";

const canRun = Boolean(process.env.DATABASE_URL);

const SITE = "target";
/** The operator, whose bot every profile here is assigned to: also a member, with seven. */
const OPERATOR = "999900000000001111";
/** A member nobody picks on an instance. */
const OTHER = "999900000000001112";
/** A member with six profiles, entered in nothing: made by the test that needs one. */
const THIRD = "999900000000001113";
/** A member with three profiles and raffle-only logins, entered with all of them. */
const FOURTH = "999900000000001114";
/** A member with raffle-only logins and no profile at all. */
const FIFTH = "999900000000001115";
const PREFIX = "raffle-pay-spec-";
const SKU = "99800001";
const CLOSED_SKU = "99800002";
/** In a set of the Miscellaneous line. */
const LINE_SKU = "99800011";
/** In a set of no line: runs from "Target". */
const PLAIN_SKU = "99800012";

let saved: NodeJS.ProcessEnv;

async function profile(owner: string, name: string) {
  const account = await prisma.vaultAccount.create({
    data: {
      siteKey: SITE,
      email: `${PREFIX}${name.replace(/\W+/g, "")}@example.com`,
      discordUserId: owner,
      assigneeId: OPERATOR,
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

const instance = (
  position: number,
  bot: "main" | "backup" | "all",
  memberIds: string[],
  sections: Partial<ShikariInstanceConfig["sections"]> = {},
) => {
  const config = defaultInstanceConfig(memberIds);
  return { position, config: { ...config, bot, sections: { ...config.sections, ...sections } } };
};

/** A request that sets these instances up and builds them all. */
const building = (...instances: ReturnType<typeof instance>[]) => ({
  instances,
  build: instances.map((i) => i.position),
});

describe.skipIf(!canRun)("the Shikari payload's raffles", () => {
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

    const day = 86_400_000;
    const raffle = await prisma.raffle.create({
      data: {
        siteKey: SITE,
        sku: SKU,
        name: `${PREFIX}open raffle`,
        url: `https://www.target.com/p/x/-/A-${SKU}`,
        startsAt: new Date(Date.now() - day),
        dueAt: new Date(Date.now() + day),
        createdBy: OPERATOR,
      },
    });
    // Closed, but still on the site: still in every export.
    await prisma.raffle.create({
      data: {
        siteKey: SITE,
        sku: CLOSED_SKU,
        name: `${PREFIX}closed raffle`,
        url: `https://www.target.com/p/x/-/A-${CLOSED_SKU}`,
        startsAt: new Date(Date.now() - 3 * day),
        dueAt: new Date(Date.now() - day),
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

  it("enters the first five on the main instance and the rest on the backup", async () => {
    const result = await buildShikariPayload(
      OPERATOR,
      building(instance(1, "main", [OPERATOR]), instance(2, "backup", [OPERATOR])),
    );
    if (!result.ok) throw new Error(result.error);
    const [main, backup] = result.instances;
    const entered = (list: typeof main.profiles) =>
      list.filter((p) => p.raffles.includes(SKU)).map((p) => p.name);

    expect(entered(main.profiles)).toEqual([1, 2, 3, 4, 5].map((i) => `${PREFIX}op - ${i}`));
    expect(entered(backup.profiles)).toEqual([6, 7].map((i) => `${PREFIX}op - ${i}`));
    // Both instances are told of both raffles: the closed one keeps its group until deleted.
    for (const desired of result.instances) {
      expect(desired.raffles).toEqual(
        expect.arrayContaining([
          { sku: SKU, name: `${PREFIX}open raffle` },
          { sku: CLOSED_SKU, name: `${PREFIX}closed raffle` },
        ]),
      );
    }
    // The member nobody ticked is named, so the review can say their entry is in no backup:
    // their one profile is the main instance's to run, and they aren't on it.
    expect(result.raffleGaps).toEqual([{ member: `${PREFIX}112`, profiles: 1, raffles: 1 }]);
  });

  it("reads the vault for the instance being built alone, and knows what the others run", async () => {
    const audits = () =>
      prisma.vaultExport.count({ where: { targetDiscordId: { in: [OPERATOR, OTHER] } } });
    const before = await audits();
    const result = await buildShikariPayload(OPERATOR, {
      // The third has nobody to run, which is its own build's to refuse.
      instances: [
        instance(1, "main", [OPERATOR, OTHER]),
        instance(2, "backup", [OPERATOR]),
        instance(3, "backup", []),
      ],
      build: [2],
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.instances.map((i) => i.position)).toEqual([2]);
    const [backup] = result.instances;
    expect(backup.profiles.map((p) => p.name)).toEqual([6, 7].map((i) => `${PREFIX}op - ${i}`));
    // Placed on the first, so the build can say where they went.
    expect(backup.known.find((p) => p.name === `${PREFIX}op - 1`)).toMatchObject({ instance: 1 });
    // One member on the one instance built: nobody else's secrets left the vault.
    expect(await audits()).toBe(before + 1);
  });

  it("refuses to share a profile with an instance that isn't being built", async () => {
    const instances = [
      instance(1, "main", [OPERATOR]),
      instance(2, "all", [OPERATOR]),
      instance(3, "main", [OTHER]),
    ];
    const clash = await buildShikariPayload(OPERATOR, { instances, build: [1] });
    expect(clash).toEqual({
      ok: false,
      error: expect.stringContaining(`${PREFIX}op - 1 (Shikari 1 and 2)`),
    });
    // The third shares nothing, so the other two are no reason to hold it back.
    const clear = await buildShikariPayload(OPERATOR, { instances, build: [3] });
    expect(clear.ok).toBe(true);
  });

  it("refuses an instance with nobody to run", async () => {
    expect(await buildShikariPayload(OPERATOR, building(instance(1, "backup", [OTHER])))).toEqual({
      ok: false,
      error: "Shikari 1 has no profiles to run. Pick its members.",
    });
  });

  it("says nothing of a sixth and seventh profile when the main instance is exported alone", async () => {
    const result = await buildShikariPayload(
      OPERATOR,
      building(instance(1, "main", [OPERATOR, OTHER])),
    );
    if (!result.ok) throw new Error(result.error);
    // They run on a backup bot, which this export doesn't build for: not a gap in it.
    expect(result.raffleGaps).toEqual([]);
  });

  it("says nothing of a main-bot profile when a backup instance is exported alone", async () => {
    // OTHER's one profile runs on the main bot, ticked here or not.
    const result = await buildShikariPayload(OPERATOR, building(instance(1, "backup", [OPERATOR])));
    if (!result.ok) throw new Error(result.error);
    expect(result.raffleGaps).toEqual([]);
  });

  it("names a member ticked on the main instance but not on the backup that runs their sixth on", async () => {
    // A third member with six profiles and no entries, so the backup instance has one to run.
    await prisma.discordMember.create({
      data: { discordUserId: THIRD, username: `${PREFIX}113`, roles: [] },
    });
    for (let i = 1; i <= 6; i++) await profile(THIRD, `${PREFIX}third - ${i}`);
    const result = await buildShikariPayload(
      OPERATOR,
      building(instance(1, "main", [OPERATOR, OTHER, THIRD]), instance(2, "backup", [THIRD])),
    );
    if (!result.ok) throw new Error(result.error);
    // The operator's sixth and seventh are the backup instance's, and they aren't ticked on it.
    expect(result.raffleGaps).toEqual([{ member: `${PREFIX}111`, profiles: 2, raffles: 1 }]);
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

    const result = await buildShikariPayload(
      OPERATOR,
      building(instance(1, "all", [OPERATOR, OTHER])),
    );
    if (!result.ok) throw new Error(result.error);
    expect(
      result.instances[0].profiles.filter((p) => p.raffles.length > 0).map((p) => p.name),
    ).toEqual([`${PREFIX}op - 6`, `${PREFIX}other - 1`]);
    expect(result.raffleGaps).toEqual([]);
  });

  it("leaves a profile flagged with an error off every instance, and gives its slot to the next", async () => {
    const two = await prisma.vaultProfile.findFirstOrThrow({
      where: { name: `${PREFIX}op - 2` },
      select: { id: true },
    });
    await prisma.vaultProfileError.create({
      data: { profileId: two.id, note: "Bad zip", flaggedBy: OPERATOR },
    });
    try {
      const result = await buildShikariPayload(
        OPERATOR,
        building(instance(1, "main", [OPERATOR]), instance(2, "backup", [OPERATOR])),
      );
      if (!result.ok) throw new Error(result.error);
      const [main, backup] = result.instances;
      const names = (list: { name: string }[]) => list.map((p) => p.name);

      // Out like a switched-off profile: the sixth moves up onto the main bot.
      expect(names(main.profiles)).toEqual([1, 3, 4, 5, 6].map((i) => `${PREFIX}op - ${i}`));
      expect(names(backup.profiles)).toEqual([`${PREFIX}op - 7`]);
      // And the review says why it's gone, on both.
      for (const desired of result.instances) {
        expect(desired.known.find((p) => p.name === `${PREFIX}op - 2`)).toMatchObject({
          why: "error",
        });
      }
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

    it("go on the main bot's slots a member's profiles leave, then the backup", async () => {
      const result = await buildShikariPayload(
        OPERATOR,
        building(instance(1, "main", [FOURTH]), instance(2, "backup", [FOURTH])),
      );
      if (!result.ok) throw new Error(result.error);
      const [main, backup] = result.instances;

      // Three profiles leave the main bot two of its five.
      expect(main.profiles).toHaveLength(3);
      expect(emails(main.raffleLogins)).toEqual(["fourth-l1", "fourth-l2"]);
      expect(emails(backup.raffleLogins)).toEqual(["fourth-l3", "fourth-l4"]);
      // Each with its password, entered by "all profiles" like the member's profiles are.
      expect(main.raffleLogins[0]).toMatchObject({
        ownerId: FOURTH,
        password: "fourth-l1-pass",
        mailbox: null,
        raffles: [SKU],
      });
      // The rest are known, so the builder can say why one came off.
      const known = (email: string) =>
        main.knownLogins.find((k) => k.email === `${PREFIX}${email}@example.com`);
      expect(known("fourth-l1")).toEqual({ email: `${PREFIX}fourth-l1@example.com`, why: null });
      expect(known("fourth-l3")).toMatchObject({ why: "backup", instance: 2 });
      expect(known("fourth-off")).toMatchObject({ why: "inactive" });
      expect(known("fourth-theirs")).toMatchObject({ why: "runner" });
      expect(known("fifth-l1")).toMatchObject({ why: "member" });

      // Counted as accounts going out, per member per instance.
      const audit = await prisma.vaultExport.findMany({
        where: { targetDiscordId: FOURTH, format: "shikari" },
        orderBy: { scope: "asc" },
        select: { scope: true, profileCount: true, accountCount: true },
      });
      expect(audit.slice(-2)).toEqual([
        { scope: "instance-1", profileCount: 3, accountCount: 2 },
        { scope: "instance-2", profileCount: 0, accountCount: 2 },
      ]);
    });

    it("go out for a member with no profile at all, and never on two instances", async () => {
      const alone = await buildShikariPayload(OPERATOR, building(instance(1, "main", [FIFTH])));
      if (!alone.ok) throw new Error(alone.error);
      expect(alone.instances[0].profiles).toEqual([]);
      expect(emails(alone.instances[0].raffleLogins)).toEqual(["fifth-l1", "fifth-l2"]);

      const twice = await buildShikariPayload(
        OPERATOR,
        building(instance(1, "main", [FIFTH]), instance(2, "all", [FIFTH])),
      );
      expect(twice).toEqual({
        ok: false,
        error: expect.stringContaining(
          `${PREFIX}fifth-l1@example.com, raffle only (Shikari 1 and 2)`,
        ),
      });
    });

    it("are named when they fall between the instances", async () => {
      // FOURTH is ticked on the main instance, not the backup that runs their last two logins.
      const result = await buildShikariPayload(
        OPERATOR,
        building(instance(1, "main", [FOURTH]), instance(2, "backup", [THIRD])),
      );
      if (!result.ok) throw new Error(result.error);
      expect(result.raffleGaps).toEqual(
        expect.arrayContaining([{ member: `${PREFIX}114`, profiles: 2, raffles: 1 }]),
      );
    });

    it("put their member on the export page's list, with how they split", async () => {
      const members = await getShikariMembers(OPERATOR);
      expect(members.find((m) => m.discordUserId === FOURTH)).toMatchObject({
        active: 3,
        main: 3,
        backup: 0,
        raffleOnly: { active: 4, main: 2, backup: 2 },
      });
      expect(members.find((m) => m.discordUserId === FIFTH)).toMatchObject({
        active: 0,
        raffleOnly: { active: 2, main: 2, backup: 0 },
      });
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

    it("goes only to an instance set to run it, and each says how many of its profiles picked it", async () => {
      const result = await buildShikariPayload(
        OPERATOR,
        building(
          instance(1, "main", [OPERATOR], { misc: true }),
          instance(2, "backup", [OPERATOR], { misc: false }),
        ),
      );
      if (!result.ok) throw new Error(result.error);
      const [main, backup] = result.instances;

      // The main instance runs it: the product comes flagged, and its five run it.
      expect(main.misc).toEqual({ runs: true, picked: 5 });
      expect(ours(main.products)).toEqual([
        [LINE_SKU, true],
        [PLAIN_SKU, false],
      ]);
      expect(picks(main.profiles)).toEqual(Array(5).fill([LINE_SKU, PLAIN_SKU]));

      // The backup doesn't: neither the product nor a pick of it goes -- the line is Valor's
      // there -- but its two pickers are counted, for the review to warn with.
      expect(backup.misc).toEqual({ runs: false, picked: 2 });
      expect(ours(backup.products)).toEqual([[PLAIN_SKU, false]]);
      expect(picks(backup.profiles)).toEqual([[PLAIN_SKU], [PLAIN_SKU]]);
    });

    it("isn't run with the tasks section off, box ticked or not", async () => {
      const result = await buildShikariPayload(
        OPERATOR,
        building(instance(1, "all", [OPERATOR], { tasks: false, misc: true })),
      );
      if (!result.ok) throw new Error(result.error);
      expect(result.instances[0].misc).toEqual({ runs: false, picked: 7 });
      expect(ours(result.instances[0].products)).toEqual([[PLAIN_SKU, false]]);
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
  await prisma.raffle.deleteMany({ where: { sku: { in: [SKU, CLOSED_SKU] } } });
  const members = [OPERATOR, OTHER, THIRD, FOURTH, FIFTH];
  await prisma.vaultExport.deleteMany({ where: { targetDiscordId: { in: members } } });
  await prisma.vaultProfile.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.vaultAccount.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: members } } });
}
