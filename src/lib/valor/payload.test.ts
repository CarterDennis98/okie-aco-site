/**
 * The Valor export's server half, for Pokémon Center's SKU sign-ups: built from them, each
 * profile an instance runs comes with the SKUs its member switched on for it -- none for one
 * signed up for nothing, which still goes out to stay in its ACO group -- and with no SKU
 * posted there is nothing to build from, so nothing is read, decrypted or audited. The Export
 * page's counts group the sign-ups the same way the build will.
 *
 * Real database, real vault crypto under a throwaway key. Nothing here is logged.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import { getSkusForProfiles } from "@/db/queries/products";
import { getValorOverview } from "@/db/queries/valor";
import { buildValorPayload } from "@/lib/valor/payload";
import { VALOR_PKC_SITE } from "@/lib/valor/split";
import { encrypt, resetKeyringCache } from "@/lib/vault/crypto";

// The real query, but one test can make it answer that nothing is posted, whatever other
// tests running alongside have posted.
vi.mock("@/db/queries/products", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db/queries/products")>();
  return { ...actual, getSkusForProfiles: vi.fn(actual.getSkusForProfiles) };
});

const canRun = Boolean(process.env.DATABASE_URL);

const OPERATOR = "999900000000002701";
const ALICE = "999900000000002711";
const BOB = "999900000000002712";
const PREFIX = "pkc-pay-spec-";
/** In page order: posted on the first, then the second. */
const S1 = "76-00001-001";
const S2 = "76-00002-002";
const RETIRED = "76-00009-009";

let saved: NodeJS.ProcessEnv;
const ids: Record<string, string> = {};

async function profile(owner: string, name: string) {
  const account = await prisma.vaultAccount.create({
    data: {
      siteKey: VALOR_PKC_SITE,
      email: `${PREFIX}${name.replace(/\W+/g, "")}@example.com`,
      discordUserId: owner,
      assigneeId: OPERATOR,
    },
  });
  const row = await prisma.vaultProfile.create({
    data: {
      siteKey: VALOR_PKC_SITE,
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
      cardLast4: "1111",
      cardExpMonth: "12",
      cardExpYear: "2030",
      cardNumberEnc: encrypt("4111111111111111", { entity: "vault_profile", field: "card_number" }),
      cardCvvEnc: encrypt("123", { entity: "vault_profile", field: "card_cvv" }),
    },
  });
  ids[name] = row.id;
}

/** The instance's plan, with only this test's SKUs in its list of what's posted. */
async function planOf(mode: "default" | "skus") {
  const result = await buildValorPayload(OPERATOR, [1], false, mode);
  if (!result.ok) throw new Error(result.error);
  const [instance] = result.instances;
  return {
    instance,
    plan: instance.pkcTasks,
    posted:
      instance.pkcTasks.mode === "skus"
        ? instance.pkcTasks.products.filter((p) => p.sku.startsWith("76-")).map((p) => p.sku)
        : [],
  };
}

describe.skipIf(!canRun)("the Valor payload's SKU sign-ups", () => {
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
      data: [OPERATOR, ALICE, BOB].map((discordUserId) => ({
        discordUserId,
        username: `${PREFIX}${discordUserId.slice(-3)}`,
        roles: [],
      })),
    });
    await profile(ALICE, "alice - 1");
    await profile(ALICE, "alice - 2");
    await profile(BOB, "bob - 1");
    // The operator's own: kept by hand in Valor, never in the export.
    await profile(OPERATOR, "op - 1");

    const product = (sku: string, day: number, active = true) =>
      prisma.dropProduct.create({
        data: {
          siteKey: VALOR_PKC_SITE,
          setName: `${PREFIX}set`,
          name: `${PREFIX}${sku}`,
          url: `https://www.pokemoncenter.com/product/${sku}`,
          sku,
          createdBy: OPERATOR,
          active,
          createdAt: new Date(Date.UTC(2026, 0, day)),
        },
        select: { id: true },
      });
    const [one, two, retired] = [
      await product(S1, 1),
      await product(S2, 2),
      await product(RETIRED, 3, false),
    ];
    // Alice: S1 on every profile, S2 on her second only, and a retired SKU on both. Bob: nothing.
    await prisma.productSelection.create({
      data: { productId: one.id, discordUserId: ALICE, allProfiles: true },
    });
    await prisma.productSelection.create({
      data: {
        productId: two.id,
        discordUserId: ALICE,
        allProfiles: false,
        profiles: { create: [{ profileId: ids["alice - 2"] }] },
      },
    });
    await prisma.productSelection.create({
      data: { productId: retired.id, discordUserId: ALICE, allProfiles: true },
    });
  });

  afterAll(async () => {
    await cleanup();
    process.env = saved;
    resetKeyringCache();
    await prisma.$disconnect();
  });

  it("sends each profile with the SKUs signed up for it, in page order, and one signed up for nothing with none", async () => {
    const { instance, plan, posted } = await planOf("skus");
    expect(plan).toMatchObject({
      mode: "skus",
      skus: {
        [ids["alice - 1"]]: [S1],
        [ids["alice - 2"]]: [S1, S2],
        [ids["bob - 1"]]: [],
      },
    });
    expect(posted).toEqual([S1, S2]);
    // Bob still goes out, to stay in "ACO Main"; the operator's own never does.
    expect(instance.main.map((d) => d.name)).toEqual([
      `${PREFIX}alice - 1`,
      `${PREFIX}alice - 2`,
      `${PREFIX}bob - 1`,
    ]);
    expect(Object.keys(plan.mode === "skus" ? plan.skus : {})).not.toContain(ids["op - 1"]);
  });

  it("built the default way, sends no sign-ups at all", async () => {
    const { plan } = await planOf("default");
    expect(plan).toEqual({ mode: "default" });
  });

  it("with no SKU posted, refuses before reading, decrypting or auditing anything", async () => {
    const before = await prisma.vaultExport.count({ where: { actorDiscordId: OPERATOR } });
    vi.mocked(getSkusForProfiles).mockResolvedValueOnce({
      skus: new Map(),
      qty: new Map(),
      catalog: [],
    });
    expect(await buildValorPayload(OPERATOR, [1, 2], false, "skus")).toEqual({
      ok: false,
      error:
        "No SKUs are posted on Pokémon Center Products, so there are no sign-ups to build from. Build the default groups instead.",
    });
    expect(await prisma.vaultExport.count({ where: { actorDiscordId: OPERATOR } })).toBe(before);
  });

  it("counts the groups for the Export page as the build will make them", async () => {
    const overview = await getValorOverview(OPERATOR);
    expect(overview.own).toBe(1);
    expect(overview.instances).toEqual([
      { position: 1, main: 3, backup: 0 },
      { position: 2, main: 0, backup: 0 },
    ]);
    expect(overview.skus.groups).toEqual([
      { skus: [S1], profiles: { 1: 1, 2: 0 } },
      { skus: [S1, S2], profiles: { 1: 1, 2: 0 } },
    ]);
    expect(overview.skus.idle).toEqual({ 1: 1, 2: 0 });
    expect(overview.skus.products.filter((p) => p.sku.startsWith("76-"))).toEqual([
      { sku: S1, name: `${PREFIX}${S1}` },
      { sku: S2, name: `${PREFIX}${S2}` },
    ]);
  });
});

async function cleanup() {
  const members = [OPERATOR, ALICE, BOB];
  await prisma.dropProduct.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.vaultExport.deleteMany({ where: { actorDiscordId: OPERATOR } });
  await prisma.vaultProfile.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.vaultAccount.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: members } } });
}
