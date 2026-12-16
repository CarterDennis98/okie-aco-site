/**
 * Pokémon Center Products: posting, editing, retiring and deleting SKUs, and members signing
 * up for them -- read back the way the Valor export reads them.
 *
 * The properties with something behind them: a SKU is posted once, from its number or a
 * pasted link, its page link built from the number; nothing here can touch a Target product;
 * retiring keeps every sign-up for a restore while the export stops seeing it; a delete takes
 * exactly the sign-ups the page showed, or nothing; a member signs up only their own Pokémon
 * Center profiles; and every change is audited.
 *
 * Faked: who is signed in, and Next's cache revalidation. Everything else is the real database.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import {
  getCatalog,
  getMemberChoices,
  getPickTotals,
  getSkusForProfiles,
} from "@/db/queries/products";
import { saveProductChoice } from "@/lib/products/actions";
import {
  createPkcProduct,
  deletePkcProduct,
  setPkcProductActive,
  updatePkcProduct,
} from "@/lib/products/pkc-actions";
import { PKC_SITE } from "@/lib/products/pkc-input";
import { EMPTY_SKU } from "@/lib/products/sku-input";

const asking = vi.hoisted(() => ({ viewer: { discordUserId: "", isAdmin: true } }));
vi.mock("@/lib/auth/guard", () => ({
  requireAdmin: async () => asking.viewer,
  requireMember: async () => asking.viewer,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const canRun = Boolean(process.env.DATABASE_URL);

const ADMIN = "999900000000002601";
const MEMBER = "999900000000002611";
const PREFIX = "pkc-sku-spec-";
const SKU = "77-00001-001";
const OTHER_SKU = "77-00002-002";
const TARGET_SKU = "97700001";

const as = (discordUserId: string) => (asking.viewer = { discordUserId, isAdmin: true });

const fields = (over: Partial<typeof EMPTY_SKU> = {}) => ({
  ...EMPTY_SKU,
  sku: SKU,
  name: `${PREFIX}Elite Trainer Box`,
  setName: `${PREFIX}set`,
  ...over,
});

/** Posts a SKU as the admin, and answers its id. */
async function posted(over: Partial<typeof EMPTY_SKU> = {}): Promise<string> {
  as(ADMIN);
  const result = await createPkcProduct({ fields: fields(over) });
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

const audits = (action: string) =>
  prisma.adminAudit.findMany({
    where: { actorDiscordId: ADMIN, action },
    orderBy: { at: "asc" },
    select: { entityId: true, before: true, after: true },
  });

const profileIds: Record<string, string> = {};

async function profile(site: string, name: string) {
  const account = await prisma.vaultAccount.create({
    data: {
      siteKey: site,
      email: `${PREFIX}${name}@example.com`,
      discordUserId: MEMBER,
      assigneeId: ADMIN,
    },
  });
  const row = await prisma.vaultProfile.create({
    data: {
      siteKey: site,
      discordUserId: MEMBER,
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

describe.skipIf(!canRun)("Pokémon Center Products", () => {
  beforeAll(async () => {
    await cleanup();
    await prisma.discordMember.create({
      data: { discordUserId: MEMBER, username: `${PREFIX}member`, roles: [] },
    });
    await profile(PKC_SITE, "pkc-1");
    await profile(PKC_SITE, "pkc-2");
    await profile("target", "target-1");
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("posts a SKU from a pasted link, building its page link from the number, and says so in the audit", async () => {
    const id = await posted({
      sku: `https://www.pokemoncenter.com/product/${SKU}/test-elite-trainer-box`,
      price: "$59.99",
      pasFee: "$6",
    });
    const row = await prisma.dropProduct.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({
      siteKey: PKC_SITE,
      sku: SKU,
      url: `https://www.pokemoncenter.com/product/${SKU}`,
      priceCents: 5999,
      pasFeeCents: 600,
      active: true,
      createdBy: ADMIN,
    });
    expect(await audits("pkc_product.create")).toEqual([
      expect.objectContaining({ entityId: id, after: expect.objectContaining({ sku: SKU }) }),
    ]);
    expect((await getCatalog(PKC_SITE)).map((p) => p.sku)).toContain(SKU);
    await prisma.dropProduct.delete({ where: { id } });
  });

  it("refuses a SKU posted already, and says to restore a retired one", async () => {
    const id = await posted();
    expect(await createPkcProduct({ fields: fields({ name: "Another name" }) })).toEqual({
      ok: false,
      error: `SKU ${SKU} is already posted as “${PREFIX}Elite Trainer Box”.`,
    });
    await setPkcProductActive({ id, active: false });
    expect(await createPkcProduct({ fields: fields() })).toEqual({
      ok: false,
      error: `SKU ${SKU} is already posted as “${PREFIX}Elite Trainer Box” (retired — restore it instead).`,
    });
    expect(await createPkcProduct({ fields: fields({ sku: "not a sku!" }) })).toMatchObject({
      ok: false,
    });
    expect(await createPkcProduct({ fields: fields(), siteKey: "target" })).toMatchObject({
      ok: false,
    });
    await prisma.dropProduct.delete({ where: { id } });
  });

  it("edits a SKU with its before and after audited, but never a Target product", async () => {
    const id = await posted();
    const other = await posted({ sku: OTHER_SKU, name: `${PREFIX}Booster Bundle` });
    expect(
      await updatePkcProduct({ id, fields: fields({ name: `${PREFIX}Renamed`, price: "49.99" }) }),
    ).toEqual({ ok: true, id });
    expect(await prisma.dropProduct.findUniqueOrThrow({ where: { id } })).toMatchObject({
      name: `${PREFIX}Renamed`,
      priceCents: 4999,
    });
    const [audit] = await audits("pkc_product.update");
    expect(audit).toMatchObject({
      entityId: id,
      before: { name: `${PREFIX}Elite Trainer Box`, priceCents: null },
      after: { name: `${PREFIX}Renamed`, priceCents: 4999 },
    });
    // To another SKU already posted: refused, naming it.
    expect(await updatePkcProduct({ id, fields: fields({ sku: OTHER_SKU }) })).toEqual({
      ok: false,
      error: `SKU ${OTHER_SKU} is already posted as “${PREFIX}Booster Bundle”.`,
    });

    const target = await prisma.dropProduct.create({
      data: {
        siteKey: "target",
        setName: `${PREFIX}set`,
        name: `${PREFIX}target product`,
        url: `https://www.target.com/p/x/-/A-${TARGET_SKU}`,
        sku: TARGET_SKU,
        createdBy: ADMIN,
      },
      select: { id: true },
    });
    const gone = { ok: false, error: "That SKU is gone. Reload the page." };
    expect(
      await updatePkcProduct({ id: target.id, fields: fields({ sku: "77-00009-009" }) }),
    ).toEqual(gone);
    expect(await setPkcProductActive({ id: target.id, active: false })).toEqual(gone);
    expect(await deletePkcProduct({ id: target.id, picks: 0 })).toEqual({
      ok: false,
      error: "That SKU is already gone. Reload the page.",
    });
    expect(await prisma.dropProduct.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({
      sku: TARGET_SKU,
      active: true,
    });
    await prisma.dropProduct.deleteMany({ where: { id: { in: [id, other, target.id] } } });
  });

  it("signs up a member's own Pokémon Center profiles, and nobody else's or another retailer's", async () => {
    const id = await posted();
    as(MEMBER);
    expect(
      await saveProductChoice({
        productIds: [id],
        mode: "some",
        profileIds: [profileIds["pkc-2"]],
      }),
    ).toEqual({ ok: true });
    expect(
      await saveProductChoice({
        productIds: [id],
        mode: "some",
        profileIds: [profileIds["target-1"]],
      }),
    ).toEqual({ ok: false, error: "Those aren't your profiles." });
    expect(await getMemberChoices(MEMBER, PKC_SITE)).toEqual({
      [id]: { all: false, profileIds: [profileIds["pkc-2"]], qty: null, profileQty: {} },
    });
    // What the Valor export reads: the SKU on the profile signed up, nothing on the other.
    const { skus } = await getSkusForProfiles(PKC_SITE, [
      { id: profileIds["pkc-1"], discordUserId: MEMBER },
      { id: profileIds["pkc-2"], discordUserId: MEMBER },
    ]);
    expect([skus.get(profileIds["pkc-1"]), skus.get(profileIds["pkc-2"])]).toEqual([[], [SKU]]);
    expect((await getPickTotals(PKC_SITE))[id]).toBe(1);
    await prisma.dropProduct.delete({ where: { id } });
  });

  it("retires a SKU out of the export, keeping its sign-ups for a restore", async () => {
    const id = await posted();
    as(MEMBER);
    await saveProductChoice({ productIds: [id], mode: "all" });
    const read = async () =>
      (
        await getSkusForProfiles(PKC_SITE, [{ id: profileIds["pkc-1"], discordUserId: MEMBER }])
      ).skus.get(profileIds["pkc-1"]);
    expect(await read()).toEqual([SKU]);

    as(ADMIN);
    expect(await setPkcProductActive({ id, active: false })).toEqual({ ok: true, id });
    expect(await read()).toEqual([]);
    expect((await getCatalog(PKC_SITE)).map((p) => p.id)).not.toContain(id);
    // Switching it on while retired is refused; the sign-up made before stays.
    as(MEMBER);
    expect(await saveProductChoice({ productIds: [id], mode: "all" })).toMatchObject({
      ok: false,
    });
    as(ADMIN);
    expect(await setPkcProductActive({ id, active: true })).toEqual({ ok: true, id });
    expect(await read()).toEqual([SKU]);
    expect((await audits("pkc_product.retire")).map((a) => a.entityId)).toContain(id);
    expect((await audits("pkc_product.restore")).map((a) => a.entityId)).toContain(id);
    await prisma.dropProduct.delete({ where: { id } });
  });

  it("deletes a SKU and its sign-ups only while the page's count of them still holds", async () => {
    const id = await posted();
    as(MEMBER);
    await saveProductChoice({ productIds: [id], mode: "all" });
    as(ADMIN);
    expect(await deletePkcProduct({ id, picks: 0 })).toEqual({
      ok: false,
      error: "Sign-ups changed since the page loaded. Reload the page and check before deleting.",
    });
    expect(await prisma.dropProduct.count({ where: { id } })).toBe(1);

    expect(await deletePkcProduct({ id, picks: 1 })).toEqual({ ok: true, picks: 1 });
    expect(await prisma.dropProduct.count({ where: { id } })).toBe(0);
    expect(await prisma.productSelection.count({ where: { productId: id } })).toBe(0);
    const [audit] = (await audits("pkc_product.delete")).filter((a) => a.entityId === id);
    expect(audit.before).toMatchObject({ sku: SKU, picks: 1 });
  });
});

async function cleanup() {
  await prisma.dropProduct.deleteMany({
    where: { OR: [{ createdBy: ADMIN }, { name: { startsWith: PREFIX } }] },
  });
  await prisma.vaultProfile.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.vaultAccount.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.adminAudit.deleteMany({ where: { actorDiscordId: ADMIN } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: MEMBER } });
}
