/**
 * A seller's open claims, and exporting several of them as one file.
 *
 * What's held here: the list is the seller's own unordered claims and nobody else's, and an export
 * of it holds exactly the profiles it said; each profile carries its own buyer's details and its
 * own win's account, never a neighbour's, whichever bot the file is for; every buyer is on the
 * record before any card is decrypted; and another seller's claim slipped into the link adds
 * nothing.
 *
 * Faked: who is asking. The export of a single claim is covered with the rest of a claim's life,
 * in lib/marketplace/actions.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/marketplace/export/route";
import { prisma } from "@/db/client";
import { getOpenClaims } from "@/db/queries/marketplace";
import type { ClaimStatus } from "@/generated/prisma/enums";
import { exportHref, MAX_EXPORT_CLAIMS, type SellerFormat } from "@/lib/marketplace/claim-export";
import type { AycdProfile } from "@/lib/vault/aycd";
import { sealCard } from "@/lib/vault/card-secrets";
import { parseValorExport } from "@/lib/vault/valor-import";

const asking = vi.hoisted(() => ({ id: "", isSeller: true }));
vi.mock("@/lib/auth/guard", () => ({
  requireSeller: async () => {
    if (!asking.isSeller) throw new Error("NEXT_NOT_FOUND");
    return { discordUserId: asking.id };
  },
}));

// Needs a database AND the keyring: the claims hold real encrypted cards, which the route opens.
const canRun = Boolean(process.env.DATABASE_URL && process.env.VAULT_KEY_ACTIVE);

const SELLER = "999900000000002201";
const OTHER_SELLER = "999900000000002202";
const JUNIPER = "999900000000002203";
const ROOK = "999900000000002204";
const TARN = "999900000000002205";
const IDS = [SELLER, OTHER_SELLER, JUNIPER, ROOK, TARN];

const DAY = 86_400_000;
const START = Date.now() - 2 * DAY;
let made = 0;

/** One win, listed by a seller and claimed by a buyer: the next one made is the next claimed. */
async function win(
  batchId: string,
  buyerId: string,
  patch: {
    seller?: string;
    site?: string;
    account?: string | null;
    pan?: string;
    city?: string;
    phone?: string | null;
    status?: ClaimStatus;
    erased?: boolean;
    paid?: boolean;
    deadline?: Date;
    /** A card sealed for another table, which can't be opened as a claim's. */
    broken?: boolean;
  } = {},
) {
  made += 1;
  const createdAt = new Date(START + made * 1000);
  const pan = patch.pan ?? "4242424242424242";
  const status = patch.status ?? "CLAIMED";
  const listing = await prisma.marketListing.create({
    data: {
      sellerId: patch.seller ?? SELLER,
      siteKey: patch.site ?? "target",
      name: "open-claims-spec ETB",
      qty: 1,
      priceCents: 4999,
      feeCents: 2500,
      deadline: patch.deadline ?? new Date(Date.now() + DAY),
      accountEmail: patch.account === undefined ? `win${made}@example.com` : patch.account,
      batchId: crypto.randomUUID(),
      status: status === "CANCELLED" ? "WITHDRAWN" : "CLAIMED",
    },
  });
  await prisma.marketClaim.create({
    data: {
      listingId: listing.id,
      buyerId,
      batchId,
      feeCents: 2500,
      feePaidAt: patch.paid === false ? null : createdAt,
      sourceKind: "address_book",
      sourceLabel: "Home",
      email: `${buyerId}@example.com`,
      firstName: "Sam",
      lastName: "Sample",
      phone: patch.phone === undefined ? "4055550123" : patch.phone,
      shipLine1: "1 Ship St",
      shipCity: patch.city ?? "Norman",
      shipState: "OK",
      shipPostalCode: "73069",
      cardBrand: "visa",
      cardLast4: pan.slice(-4),
      cardExpMonth: "09",
      cardExpYear: "2030",
      ...(patch.erased
        ? { cardErasedAt: createdAt }
        : sealCard(pan, "123", patch.broken ? "vault_profile" : "market_claim")),
      status,
      createdAt,
    },
  });
}

async function cleanup() {
  await prisma.marketClaim.deleteMany({ where: { buyerId: { in: IDS } } });
  await prisma.marketListing.deleteMany({ where: { sellerId: { in: IDS } } });
  await prisma.vaultExport.deleteMany({ where: { actorDiscordId: { in: IDS } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: IDS } } });
}

const askFor = (format: SellerFormat, ...batches: string[]) =>
  GET(new Request(`http://localhost${exportHref(batches, format)}`));
const ask = (...batches: string[]) => askFor("aycd", ...batches);
const as = (id: string, isSeller = true) => Object.assign(asking, { id, isSeller });

/**
 * What each profile in a file says about whose it is: its name, the account it's won on, where
 * it ships, and the card. Valor's is read by the reader members' own Valor files go through.
 */
const READ: Record<SellerFormat, (file: string) => string[][]> = {
  aycd: (file) =>
    (JSON.parse(file) as AycdProfile[]).map((p) => [
      p.name,
      p.shippingAddress.email,
      p.shippingAddress.city,
      p.paymentDetails.cardNumber,
    ]),
  valor: (file) =>
    parseValorExport(file).profiles.map((p) => [p.sourceName, p.email, p.shipCity, p.cardNumber]),
  shikari: (file) => {
    const [header, ...rows] = file
      .trimEnd()
      .split("\r\n")
      .map((line) => line.split(","));
    const columns = ["profile_name", "email", "shipping_city", "cc_number"];
    return rows.map((row) => columns.map((column) => row[header.indexOf(column)]));
  },
};

const contents = async (response: Response, format: SellerFormat = "aycd") =>
  READ[format](await response.text());

const logged = () =>
  prisma.vaultExport.findMany({
    where: { actorDiscordId: { in: IDS } },
    orderBy: [{ targetDiscordId: "asc" }, { siteKey: "asc" }],
    select: {
      actorDiscordId: true,
      targetDiscordId: true,
      siteKey: true,
      format: true,
      scope: true,
      profileCount: true,
    },
  });

describe.skipIf(!canRun)("exporting several claims at once", () => {
  const juniper = crypto.randomUUID();
  const rook = crypto.randomUUID();
  const juniperAgain = crypto.randomUUID();
  const invite = crypto.randomUUID();
  const ordered = crypto.randomUUID();
  const cancelled = crypto.randomUUID();
  const erased = crypto.randomUUID();
  const broken = crypto.randomUUID();
  const elsewhere = crypto.randomUUID();

  beforeAll(async () => {
    await cleanup();
    await prisma.discordMember.createMany({
      data: [
        { discordUserId: SELLER, username: "open_claims_seller" },
        { discordUserId: OTHER_SELLER, username: "open_claims_other" },
        { discordUserId: JUNIPER, username: "juniper_spec", globalName: "Juniper" },
        { discordUserId: ROOK, username: "rook_spec" },
        { discordUserId: TARN, username: "tarn_spec", globalName: "Tarn" },
      ].map((member) => ({ ...member, roles: [] })),
    });
    // Juniper bought twice: two wins together, and another after Rook's.
    await win(juniper, JUNIPER, { account: "a@example.com", city: "Norman" });
    await win(juniper, JUNIPER, {
      account: "b@example.com",
      city: "Moore",
      pan: "5555555555554444",
    });
    await win(rook, ROOK, {
      account: "c@example.com",
      city: "Tulsa",
      pan: "4000056655665556",
      paid: false,
    });
    await win(juniperAgain, JUNIPER, { account: "d@example.com", city: "Norman" });
    await win(invite, TARN, { site: "pokemon-center", account: null, city: "Enid", phone: null });
    await win(ordered, TARN, { status: "ORDERED", erased: true });
    await win(cancelled, TARN, { status: "CANCELLED", erased: true });
    await win(erased, TARN, { erased: true });
    await win(elsewhere, TARN, { seller: OTHER_SELLER, city: "Lawton" });
  });

  beforeEach(async () => {
    as(SELLER);
    await prisma.vaultExport.deleteMany({ where: { actorDiscordId: { in: IDS } } });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("lists what's waiting on this seller, and nothing ordered, cancelled or someone else's", async () => {
    const claims = await getOpenClaims(SELLER);
    expect(claims.map((c) => [c.batchId, c.buyerName, c.wins, c.profiles, c.fee, c.ready])).toEqual(
      [
        [juniper, "Juniper", 2, 2, "paid", true],
        [rook, "rook_spec", 1, 1, "unpaid", false],
        [juniperAgain, "Juniper", 1, 1, "paid", true],
        [invite, "Tarn", 1, 1, "paid", true],
        [erased, "Tarn", 1, 0, "paid", false],
      ],
    );
    // The list is what a browser is sent: never a card, an address or the winning account.
    const text = JSON.stringify(claims);
    for (const secret of ["4242", "Norman", "Ship St", "example.com"])
      expect(text).not.toContain(secret);
    expect((await getOpenClaims(OTHER_SELLER)).map((c) => c.batchId)).toEqual([elsewhere]);
  });

  it.each([
    ["aycd", "okie-marketplace-target-2-buyers", "json", "application/json"],
    ["valor", "okie-marketplace-valor-target-2-buyers", "json", "application/json"],
    ["shikari", "okie-marketplace-shikari-target-2-buyers", "csv", "text/csv; charset=utf-8"],
  ] as const)(
    "puts every buyer in one %s file, each profile its own",
    async (format, name, ext, type) => {
      const response = await askFor(format, juniper, rook, juniperAgain);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("content-type")).toBe(type);
      expect(response.headers.get("content-disposition")).toMatch(
        new RegExp(`filename="${name}-\\d{4}-\\d\\d-\\d\\d\\.${ext}"`),
      );
      expect(await contents(response, format)).toEqual([
        ["MP juniper_spec 1", "a@example.com", "Norman", "4242424242424242"],
        ["MP juniper_spec 2", "b@example.com", "Moore", "5555555555554444"],
        ["MP rook_spec 1", "c@example.com", "Tulsa", "4000056655665556"],
        ["MP juniper_spec 3", "d@example.com", "Norman", "4242424242424242"],
      ]);
      // Whose cards left, how many of each, and for which bot.
      const entry = { actorDiscordId: SELLER, siteKey: "target", format, scope: "marketplace" };
      expect(await logged()).toEqual([
        { ...entry, targetDiscordId: JUNIPER, profileCount: 3 },
        { ...entry, targetDiscordId: ROOK, profileCount: 1 },
      ]);
    },
  );

  it("holds exactly the profiles the list counted", async () => {
    const claims = (await getOpenClaims(SELLER)).filter(
      (c) => c.siteKey === "target" && c.profiles > 0,
    );
    const file = await contents(await ask(...claims.map((c) => c.batchId)));
    expect(file).toHaveLength(claims.reduce((sum, c) => sum + c.profiles, 0));
  });

  it("is named after the buyer when they're all one person's", async () => {
    const response = await ask(juniper, juniperAgain);
    expect(response.headers.get("content-disposition")).toContain(
      "okie-marketplace-juniper_spec-2",
    );
    expect(await contents(response)).toHaveLength(3);
    expect(await logged()).toMatchObject([{ targetDiscordId: JUNIPER, profileCount: 3 }]);
  });

  it("treats each profile as its own retailer's, if a link mixes them", async () => {
    const response = await ask(rook, invite);
    expect(response.headers.get("content-disposition")).toContain("okie-marketplace-2-buyers-");
    const [target, pokemonCenter] = (await response.json()) as AycdProfile[];
    expect(target.shippingAddress.phone).toBe("4055550123");
    // No phone: Valor's "0". And no account on the win: the buyer's own email, for reference.
    expect(pokemonCenter.shippingAddress).toMatchObject({
      phone: "0",
      email: `${TARN}@example.com`,
    });
    expect((await logged()).map((row) => row.siteKey)).toEqual(["target", "pokemon-center"]);
  });

  it("leaves out what was ordered, cancelled or erased since, and anyone else's claim", async () => {
    const response = await ask(juniper, ordered, cancelled, erased, elsewhere);
    expect((await contents(response)).map(([name]) => name)).toEqual([
      "MP juniper_spec 1",
      "MP juniper_spec 2",
    ]);
    expect((await logged()).map((row) => row.targetDiscordId)).toEqual([JUNIPER]);
  });

  it("gives nobody but the seller anything, and logs nothing when it doesn't", async () => {
    as(OTHER_SELLER);
    expect((await ask(juniper, rook)).status).toBe(404);
    as(JUNIPER, false);
    await expect(ask(juniper, rook)).rejects.toThrow("NEXT_NOT_FOUND");
    as(SELLER);
    expect((await ask(ordered, cancelled)).status).toBe(404);
    expect((await ask()).status).toBe(404);
    expect((await ask(juniper, "not-an-id")).status).toBe(404);
    const many = Array.from({ length: MAX_EXPORT_CLAIMS + 1 }, () => crypto.randomUUID());
    expect((await ask(...many)).status).toBe(400);
    // A bot there's no file for, the operator's own included.
    for (const format of ["makebot", "constructor", ""]) {
      const url = `http://localhost${exportHref([juniper])}&format=${format}`;
      expect((await GET(new Request(url))).status, format).toBe(400);
    }
    expect(await logged()).toEqual([]);
  });

  it("says whose card couldn't be opened, with the attempt already on record", async () => {
    await win(broken, TARN, { broken: true });
    const response = await ask(juniper, broken);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe(
      "Tarn's card couldn't be decrypted. Ask them to change it on their claim.",
    );
    expect((await logged()).map((row) => row.targetDiscordId)).toEqual([JUNIPER, TARN]);
  });
});
