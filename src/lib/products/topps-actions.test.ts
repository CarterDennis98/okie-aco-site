/**
 * Topps Products: who may post there, and that what they post and who signs up for it come back
 * the way the Topps files read them.
 *
 * The writes are the ones Pokémon Center's page uses, and pkc-actions.test.ts covers them
 * (duplicates, retiring, deletes that check the count). Here is what's Topps's own: its runner
 * posts as well as a full admin while every other runner is told the page doesn't exist, a
 * product goes up with no link, nothing here can touch another retailer's, and a runner's
 * sign-up counts are their own members' alone.
 *
 * Faked: who is signed in, and Next's cache revalidation. Everything else is the real database.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import {
  getBillsElsewhere,
  getCatalog,
  getSelectionCounts,
  getSignups,
} from "@/db/queries/products";
import { vaultScopeFor, type AdminSites } from "@/lib/auth/admin-scope";
import { saveProductChoice } from "@/lib/products/actions";
import { EMPTY_SKU } from "@/lib/products/sku-input";
import {
  createToppsProduct,
  deleteToppsProduct,
  setToppsProductActive,
  updateToppsProduct,
} from "@/lib/products/topps-actions";
import { TOPPS_SITE } from "@/lib/products/topps-input";

type Asking = { discordUserId: string; isAdmin: boolean; adminSites: AdminSites };
const asking = vi.hoisted(() => ({ viewer: null as unknown as Asking }));
vi.mock("@/lib/auth/guard", () => ({
  // As the real one: anyone who administers nothing is told the page doesn't exist.
  requireAnyAdmin: async () => {
    if (!asking.viewer.isAdmin && asking.viewer.adminSites.length === 0) throw new Error("404");
    return asking.viewer;
  },
  requireMember: async () => asking.viewer,
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("404");
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const canRun = Boolean(process.env.DATABASE_URL);

const ADMIN = "999900000000002801";
const RUNNER = "999900000000002802";
const OTHER_RUNNER = "999900000000002803";
const MEMBER = "999900000000002811";
const OTHER_MEMBER = "999900000000002812";
const PREFIX = "topps-sku-spec-";

const admin: Asking = { discordUserId: ADMIN, isAdmin: true, adminSites: "all" };
const runner: Asking = { discordUserId: RUNNER, isAdmin: false, adminSites: [TOPPS_SITE] };
const member = (discordUserId: string): Asking => ({
  discordUserId,
  isAdmin: false,
  adminSites: [],
});
const as = (viewer: Asking) => (asking.viewer = viewer);

const fields = (over: Partial<typeof EMPTY_SKU> = {}) => ({
  ...EMPTY_SKU,
  name: `${PREFIX}Mega Box`,
  ...over,
});

async function posted(over: Partial<typeof EMPTY_SKU> = {}): Promise<string> {
  as(runner);
  const result = await createToppsProduct({ fields: fields(over) });
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

async function profile(
  discordUserId: string,
  name: string,
  assigneeId: string,
  { billsElsewhere = false, active = true } = {},
) {
  const account = await prisma.vaultAccount.create({
    data: {
      siteKey: TOPPS_SITE,
      email: `${PREFIX}${name}@example.com`,
      discordUserId,
      assigneeId,
    },
  });
  const row = await prisma.vaultProfile.create({
    data: {
      siteKey: TOPPS_SITE,
      discordUserId,
      name: `${PREFIX}${name}`,
      profileKey: `${PREFIX}${name}`,
      accountId: account.id,
      firstName: "Test",
      lastName: "Member",
      shipLine1: "1 Main St",
      shipCity: "Tulsa",
      shipState: "OK",
      shipPostalCode: "74103",
      sameBillingAndShipping: !billsElsewhere,
      ...(billsElsewhere && {
        billLine1: "9 Elm St",
        billCity: "Norman",
        billState: "OK",
        billPostalCode: "73069",
      }),
      active,
      cardBrand: "visa",
      cardLast4: "4242",
      cardExpMonth: "12",
      cardExpYear: "2030",
      cardNumberEnc: "not-a-real-ciphertext",
      cardCvvEnc: "not-a-real-ciphertext",
    },
  });
  return row.id;
}

describe.skipIf(!canRun)("Topps Products", () => {
  beforeAll(async () => {
    await cleanup();
    await prisma.discordMember.createMany({
      data: [MEMBER, OTHER_MEMBER].map((id) => ({
        discordUserId: id,
        username: `${PREFIX}${id.slice(-2)}`,
        roles: [],
      })),
    });
    await profile(MEMBER, "mine-1", RUNNER);
    await profile(MEMBER, "mine-2", RUNNER, { billsElsewhere: true });
    await profile(MEMBER, "mine-off", RUNNER, { billsElsewhere: true, active: false });
    await profile(OTHER_MEMBER, "theirs", OTHER_RUNNER);
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("lets Topps's runner post a SKU by name alone, and audits it as theirs", async () => {
    const id = await posted();
    expect(await prisma.dropProduct.findUniqueOrThrow({ where: { id } })).toMatchObject({
      siteKey: TOPPS_SITE,
      name: `${PREFIX}Mega Box`,
      setName: "",
      url: null,
      active: true,
      createdBy: RUNNER,
    });
    expect((await getCatalog(TOPPS_SITE)).map((p) => p.id)).toContain(id);
    expect(
      await prisma.adminAudit.count({
        where: { actorDiscordId: RUNNER, action: "topps_product.create", entityId: id },
      }),
    ).toBe(1);
    // Given its link later: the same product, now with somewhere to open.
    expect(
      await updateToppsProduct({
        id,
        fields: fields({ sku: "https://shop.topps.com/products/topps-sku-spec-mega" }),
      }),
    ).toEqual({ ok: true, id });
    expect(await prisma.dropProduct.findUniqueOrThrow({ where: { id } })).toMatchObject({
      sku: "topps-sku-spec-mega",
      url: "https://shop.topps.com/products/topps-sku-spec-mega",
    });
    await prisma.dropProduct.delete({ where: { id } });
  });

  it("says what's already posted without quoting a number Topps doesn't have", async () => {
    const id = await posted();
    expect(await createToppsProduct({ fields: fields() })).toEqual({
      ok: false,
      error: `That is already posted as “${PREFIX}Mega Box”.`,
    });
    await prisma.dropProduct.delete({ where: { id } });
  });

  it("is a 404 to a member and to another retailer's runner, for every write", async () => {
    const id = await posted();
    for (const viewer of [
      member(MEMBER),
      { discordUserId: OTHER_RUNNER, isAdmin: false, adminSites: ["walmart", "pokemon-center"] },
    ]) {
      as(viewer);
      await expect(createToppsProduct({ fields: fields({ name: "x" }) })).rejects.toThrow("404");
      await expect(updateToppsProduct({ id, fields: fields() })).rejects.toThrow("404");
      await expect(setToppsProductActive({ id, active: false })).rejects.toThrow("404");
      await expect(deleteToppsProduct({ id, picks: 0 })).rejects.toThrow("404");
    }
    expect(await prisma.dropProduct.findUniqueOrThrow({ where: { id } })).toMatchObject({
      active: true,
    });
    as(admin);
    expect(await setToppsProductActive({ id, active: false })).toEqual({ ok: true, id });
    await prisma.dropProduct.delete({ where: { id } });
  });

  it("can't touch another retailer's product", async () => {
    const other = await prisma.dropProduct.create({
      data: {
        siteKey: "pokemon-center",
        setName: `${PREFIX}set`,
        name: `${PREFIX}pokemon center product`,
        url: "https://www.pokemoncenter.com/product/77-00028-001",
        sku: "77-00028-001",
        createdBy: ADMIN,
      },
      select: { id: true },
    });
    as(runner);
    const gone = { ok: false, error: "That SKU is gone. Reload the page." };
    expect(await updateToppsProduct({ id: other.id, fields: fields() })).toEqual(gone);
    expect(await setToppsProductActive({ id: other.id, active: false })).toEqual(gone);
    expect(await deleteToppsProduct({ id: other.id, picks: 0 })).toMatchObject({ ok: false });
    expect(await prisma.dropProduct.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({
      active: true,
      sku: "77-00028-001",
    });
    await prisma.dropProduct.delete({ where: { id: other.id } });
  });

  it("counts sign-ups for a runner over their own members, and for a full admin over everyone", async () => {
    const id = await posted();
    const unwanted = await posted({ name: `${PREFIX}Blaster` });
    for (const who of [MEMBER, OTHER_MEMBER]) {
      as(member(who));
      expect(await saveProductChoice({ productIds: [id], mode: "all" })).toEqual({ ok: true });
    }

    const everyone = await getSelectionCounts(TOPPS_SITE);
    expect(everyone[id]).toEqual({ members: 2, profiles: 3 });
    expect(everyone[unwanted]).toEqual({ members: 0, profiles: 0 });

    const share = vaultScopeFor({ ...runner, coveringSites: [] }).scope;
    const mine = await getSignups(TOPPS_SITE, share);
    expect(mine.counts[id]).toEqual({ members: 1, profiles: 2 });
    expect(mine.any).toEqual({ members: 1, profiles: 2 });
    await prisma.dropProduct.deleteMany({ where: { id: { in: [id, unwanted] } } });
  });

  it("lists the profiles that bill elsewhere, with what each is signed up for", async () => {
    const id = await posted();
    const unwanted = await posted({ name: `${PREFIX}Blaster` });
    as(member(MEMBER));
    expect(await saveProductChoice({ productIds: [id], mode: "all" })).toEqual({ ok: true });

    const listed = {
      name: `${PREFIX}mine-2`,
      memberId: MEMBER,
      member: `${PREFIX}${MEMBER.slice(-2)}`,
      billing: "9 Elm St, Norman, OK 73069",
      productIds: [id],
    };
    // Not the one turned off: no file takes it.
    const everyone = await getBillsElsewhere(TOPPS_SITE);
    expect(everyone.filter((p) => p.name.startsWith(PREFIX))).toMatchObject([listed]);

    // A Canadian one says so.
    const canada = { billState: "ON", billPostalCode: "M5H 2N2", billCountry: "CA" };
    const us = { billState: "OK", billPostalCode: "73069", billCountry: null };
    const mine2 = { siteKey: TOPPS_SITE, name: listed.name };
    await prisma.vaultProfile.updateMany({ where: mine2, data: canada });
    expect((await getBillsElsewhere(TOPPS_SITE)).find((p) => p.name === listed.name)?.billing).toBe(
      "9 Elm St, Norman, ON M5H 2N2, Canada",
    );
    await prisma.vaultProfile.updateMany({ where: mine2, data: us });

    const shareOf = (viewer: Asking) => vaultScopeFor({ ...viewer, coveringSites: [] }).scope;
    expect(await getBillsElsewhere(TOPPS_SITE, shareOf(runner))).toMatchObject([listed]);
    expect(
      await getBillsElsewhere(TOPPS_SITE, shareOf({ ...runner, discordUserId: OTHER_RUNNER })),
    ).toEqual([]);
    await prisma.dropProduct.deleteMany({ where: { id: { in: [id, unwanted] } } });
  });
});

async function cleanup() {
  await prisma.dropProduct.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.vaultProfile.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.vaultAccount.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.adminAudit.deleteMany({
    where: { actorDiscordId: { in: [ADMIN, RUNNER, OTHER_RUNNER] } },
  });
  await prisma.discordMember.deleteMany({
    where: { discordUserId: { in: [MEMBER, OTHER_MEMBER] } },
  });
}
