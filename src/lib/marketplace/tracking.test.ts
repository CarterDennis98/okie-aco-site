/**
 * Order tracking from the seller's inbox, against the real database and a scripted mail server.
 *
 * The properties with something behind them: a claim follows its own order and no one else's;
 * an email is used once, however many times the inbox is read, and the inbox is read on from
 * where the last read stopped; the buyer gets one DM per step, not one per email, and hears
 * about a delay, a new release date and a preorder's coming charge; a preorder is Target's word
 * only, never Pokémon Center's; a jigged address still matches; a finished order's late email
 * never lands on another claim; a cancellation the retailer
 * announces goes to the seller and doesn't cancel anything by itself; a refused password is
 * recorded where the seller sees it; every inbox -- and its spam folder -- is read with its own
 * login and from its own place, an email in two of them counts once, and one that fails doesn't stop the rest -- named to
 * the seller, never to the buyer; Refresh works for the claim's two sides only, once per five
 * minutes; and a mailbox password is tested before it's kept, and kept encrypted, beside the
 * seller's other inboxes, up to ten.
 *
 * The emails follow real Target and Pokémon Center ones (tests/marketplace/emails.ts).
 *
 * Faked: who is signed in, Next's cache, the #marketplace posts, the mail server (via the
 * reader's injected socket) and the login check. DMs go nowhere (DISCORD_BOT_TOKEN cleared).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebhookPayload } from "@/lib/discord/webhook";
import { POST as tick } from "@/app/api/bot/tick/route";
import { prisma } from "@/db/client";
import type { ByteConnect } from "@/lib/marketplace/imap-read";
import {
  checkMyMailbox,
  refreshClaimTracking,
  removeSellerMailbox,
  saveSellerMailbox,
} from "@/lib/marketplace/mailbox-actions";
import { checkSellerMail, MAILBOX_BINDING, sweepSellerMail } from "@/lib/marketplace/tracking";
import { sealCard } from "@/lib/vault/card-secrets";
import { decrypt, encrypt } from "@/lib/vault/crypto";
import {
  pokemonCenterDelivered,
  pokemonCenterPlaced,
  pokemonCenterShipped,
  retailerEmail,
  targetCancelled,
  targetDelayed,
  targetDelivered,
  targetPaymentSoon,
  targetPlaced,
  targetReleaseMoved,
  targetShipping,
} from "../../../tests/marketplace/emails";
import { fakeImap, type FakeMessage } from "../../../tests/marketplace/fake-imap";

type FakeViewer = { discordUserId: string; displayName: string; isAdmin: boolean; isSeller: boolean; isServices: boolean };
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
// The mail server: whatever the test last scripted, for every read -- the actions included --
// or, with several inboxes, a server per host.
const mail = vi.hoisted(() => ({ connect: null as ByteConnect | null, byHost: {} as Record<string, ByteConnect> }));
vi.mock("@/lib/marketplace/imap-read", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/marketplace/imap-read")>();
  return {
    ...real,
    readRetailerMail: (options: Parameters<typeof real.readRetailerMail>[0]) =>
      real.readRetailerMail({
        ...options,
        connect: options.connect ?? mail.byHost[options.host] ?? mail.connect ?? undefined,
        timeoutMs: 2000,
      }),
  };
});
const login = vi.hoisted(() => ({ ok: true, calls: [] as { host: string; port: number; user: string; password: string }[] }));
vi.mock("@/lib/vault/imap-check", () => ({
  checkImapLogin: async (options: { host: string; port: number; user: string; password: string }) => {
    login.calls.push({ host: options.host, port: options.port, user: options.user, password: options.password });
    return login.ok
      ? { ok: true, greeting: "* OK" }
      : { ok: false, kind: "auth", detail: "[AUTHENTICATIONFAILED] Invalid credentials (Failure)" };
  },
}));
// DNS for the address checks: MX and `_imaps._tcp` SRV answers the test sets, nothing real.
const dns = vi.hoisted(() => ({ mx: {} as Record<string, string[]>, srv: {} as Record<string, string> }));
vi.mock("@/lib/vault/email-mx", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/vault/email-mx")>();
  return {
    ...real,
    resolveMailProvider: (email: string) => real.resolveMailProvider(email, async (domain) => dns.mx[domain] ?? []),
    discoverImapServer: (domain: string) =>
      real.discoverImapServer(domain, async (name) => (dns.srv[name] ? [{ name: dns.srv[name], port: 993, priority: 0, weight: 1 }] : [])),
  };
});

const canRun = Boolean(process.env.DATABASE_URL && process.env.VAULT_KEY_ACTIVE);

const SELLER = "999900000000001401";
const BUYER = "999900000000001402";
const OUTSIDER = "999900000000001403";
// A seller whose mail is on their own domain's mail host, not one of the providers.
const OWN_SERVER_SELLER = "999900000000001404";
// A seller with claims already delivered and cancelled.
const FINISHED_SELLER = "999900000000001405";
const IDS = [SELLER, BUYER, OUTSIDER, OWN_SERVER_SELLER, FINISHED_SELLER];
const PREFIX = "track-spec-";
const people: Record<string, FakeViewer> = {
  [SELLER]: { discordUserId: SELLER, displayName: "chess", isAdmin: false, isSeller: true, isServices: false },
  [BUYER]: { discordUserId: BUYER, displayName: "bea", isAdmin: false, isSeller: false, isServices: false },
  [OUTSIDER]: { discordUserId: OUTSIDER, displayName: "nobody", isAdmin: false, isSeller: false, isServices: false },
  [OWN_SERVER_SELLER]: { discordUserId: OWN_SERVER_SELLER, displayName: "catchall", isAdmin: false, isSeller: true, isServices: false },
};
const as = (id: string) => (asking.viewer = people[id]);
const savedToken = process.env.DISCORD_BOT_TOKEN;
const savedIngest = process.env.BOT_INGEST_TOKEN;

const BATCH = "6f1d2a4e-0c39-4c55-9a41-6e2f3b7d8a01";
const PREORDER_BATCH = "7a2e3b5f-1d4a-4c66-8b52-7f3c4e8d9b12";
const PKC_BATCH = "8b3f4c60-2e5b-4d77-9c63-8a4d5f9eac23";
const TWO_INBOX_BATCH = "9c4a5d71-3f6c-4e88-ad74-9b5e6fadbd34";
const SPAM_BATCH = "ad5b6e82-4a7d-4f99-be85-ac7f6a0bce45";
const FINISHED_BATCH = "be6c7f93-5b8e-4a00-8f96-bd807b1cdf56";
const claims = { first: "", second: "", third: "", preorder: "", pokemon: "", spam: "", twoInboxes: "" };

/** An email's Date header a few minutes after the claims were made. */
const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000).toUTCString();

async function cleanup() {
  await prisma.marketListing.deleteMany({ where: { sellerId: { in: IDS } } });
  await prisma.sellerMailbox.deleteMany({ where: { sellerId: { in: IDS } } });
  await prisma.discordDm.deleteMany({ where: { recipientId: { in: IDS } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: IDS } } });
}

async function listingAndClaim(accountEmail: string | null, over: Record<string, unknown> = {}, listingOver: Record<string, unknown> = {}) {
  const listing = await prisma.marketListing.create({
    data: {
      sellerId: SELLER,
      siteKey: "target",
      name: `${PREFIX}Prismatic ETB`,
      qty: 2,
      priceCents: 4999,
      feeCents: 2500,
      deadline: new Date(Date.now() + 86_400_000),
      batchId: "a3c1e6f0-55b2-4f7e-8d10-0b1f2c3d4e5f",
      accountEmail,
      status: "CLAIMED",
      ...listingOver,
    },
  });
  const claim = await prisma.marketClaim.create({
    data: {
      listingId: listing.id,
      buyerId: BUYER,
      batchId: BATCH,
      feeCents: 2500,
      sourceKind: "profile",
      sourceLabel: "Target · bea - 1",
      firstName: "Bea",
      lastName: "Buyer",
      shipLine1: "1 Main St",
      shipCity: "Tulsa",
      shipState: "OK",
      shipPostalCode: "74103",
      cardBrand: "visa",
      cardLast4: "4242",
      cardExpMonth: "12",
      cardExpYear: "2030",
      ...sealCard("4242424242424242", "123", "market_claim"),
      ...over,
    },
  });
  return claim.id;
}

function serve(messages: FakeMessage[], script: { login?: "ok" | "no" | "busy" } = {}) {
  const server = fakeImap({ messages, ...script });
  mail.connect = server.connect;
  return server;
}

// Hide My Email delivers each to the winning account's own relay address.
const relay = (address: string) => `Hide My Email <${address}>`;
const order1 = () => targetPlaced({ order: "102003900000101", to: relay("w1@icloud.com"), messageId: "<c1@oe.target.com>", date: soon(2) });
const order2 = () => targetPlaced({ order: "102003900000102", to: relay("w2@icloud.com"), messageId: "<c2@oe.target.com>", date: soon(3) });
const shipped1 = () =>
  targetShipping({ order: "102003900000101", tracking: "770000000101", to: relay("w1@icloud.com"), messageId: "<s1@oe.target.com>", date: soon(30) });
// The seller's own shopping: their address, sent to their own account.
const personal = () =>
  targetPlaced({
    order: "102003900000999",
    to: "seller@gmail.com",
    shipTo: { name: "Chess Seller", line1: "9 Oak St", city: "Norman", state: "OK", zip: "73069" },
    messageId: "<p1@oe.target.com>",
    date: soon(4),
  });
const sale = () => retailerEmail({ subject: "Weekly ad: toys on sale", html: "<p>Deals</p>", messageId: "<ad@em.target.com>", date: soon(5) });

describe.skipIf(!canRun)("order tracking", () => {
  beforeAll(async () => {
    delete process.env.DISCORD_BOT_TOKEN;
    process.env.BOT_INGEST_TOKEN = "test-ingest-token";
    vi.stubGlobal("fetch", async () => {
      throw new Error("no network in tests");
    });
    await cleanup();
    await prisma.discordMember.createMany({
      data: IDS.map((discordUserId) => ({ discordUserId, username: `${PREFIX}${discordUserId.slice(-3)}`, roles: [] })),
    });
    await prisma.sellerMailbox.create({
      data: {
        sellerId: SELLER,
        email: "seller@gmail.com",
        appPasswordEnc: encrypt("abcdefghijklmnop", MAILBOX_BINDING),
        imapHost: "imap.gmail.com",
      },
    });
    claims.first = await listingAndClaim("w1@icloud.com");
    // Its total typed in by the seller, before the email that has one is read.
    claims.second = await listingAndClaim("w2@icloud.com", { orderTotalCents: 9000 });
  });

  beforeEach(() => {
    posts.sent = [];
    login.ok = true;
  });

  afterAll(async () => {
    await cleanup();
    if (savedToken !== undefined) process.env.DISCORD_BOT_TOKEN = savedToken;
    if (savedIngest !== undefined) process.env.BOT_INGEST_TOKEN = savedIngest;
    else delete process.env.BOT_INGEST_TOKEN;
    vi.unstubAllGlobals();
    await prisma.$disconnect();
  });

  it("moves each claim along from its own order emails, and tells the buyer once per step", async () => {
    serve([
      { uid: 1, raw: order1() },
      { uid: 2, raw: order2() },
      { uid: 3, raw: personal() },
      { uid: 4, raw: sale() },
      { uid: 5, raw: shipped1() },
    ]);
    expect(await checkSellerMail(SELLER)).toEqual({ ok: true, read: 4, updated: 3, failed: [] });

    const first = await prisma.marketClaim.findUniqueOrThrow({ where: { id: claims.first } });
    expect(first).toMatchObject({
      status: "SHIPPED",
      orderNumber: "102003900000101",
      orderTotalCents: 10523,
      carrier: "FedEx",
      trackingNumber: "770000000101",
      preorder: false,
      estimate: "Arrives Tue, Dec 8",
      cardNumberEnc: null,
      cardCvvEnc: null,
      checkNote: null,
    });
    expect(first.orderedAt!.getTime()).toBeLessThan(first.shippedAt!.getTime());
    expect(first.lastCheckedAt).not.toBeNull();
    const second = await prisma.marketClaim.findUniqueOrThrow({ where: { id: claims.second } });
    expect(second).toMatchObject({ status: "ORDERED", orderNumber: "102003900000102", orderTotalCents: 9000, cardNumberEnc: null });

    const events = await prisma.marketClaimEvent.findMany({ where: { claimId: claims.first }, orderBy: { at: "asc" } });
    expect(events.map((e) => [e.kind, e.source, e.emailMessageId])).toEqual([
      ["ordered", "email", "<c1@oe.target.com>"],
      ["shipped", "email", "<s1@oe.target.com>"],
    ]);
    expect(events[1].detail).toContain("FedEx 770000000101");

    const dms = await prisma.discordDm.findMany({ where: { recipientId: BUYER }, orderBy: { kind: "asc" } });
    expect(dms.map((d) => [d.kind, d.entityId])).toEqual([
      ["market_ordered", BATCH],
      ["market_shipped", BATCH],
    ]);
    expect(dms[1].content).toContain("Track it: <https://www.fedex.com/fedextrack/?trknbr=770000000101>");

    const mailbox = await prisma.sellerMailbox.findFirstOrThrow({ where: { sellerId: SELLER } });
    expect(mailbox.lastError).toBeNull();
    expect(mailbox.verifiedAt).not.toBeNull();
    // The inbox's UIDVALIDITY 3, and everything up to UID 5 dealt with. This server has no spam folder.
    expect(mailbox.readThrough).toBe('{"INBOX":"3:5"}');
  });

  it("reads on from where it stopped: no email is looked at twice, matched or not", async () => {
    const server = serve([
      { uid: 1, raw: order1() },
      { uid: 2, raw: order2() },
      { uid: 3, raw: personal() },
      { uid: 4, raw: sale() },
      { uid: 5, raw: shipped1() },
    ]);
    expect(await checkSellerMail(SELLER)).toEqual({ ok: true, read: 0, updated: 0, failed: [] });
    expect(server.commands()[2]).toMatch(/^r3 UID SEARCH UID 6:\* SINCE /);
    expect(server.commands().some((command) => command.includes("UID FETCH"))).toBe(false);
    expect(await prisma.marketClaimEvent.count({ where: { claimId: { in: [claims.first, claims.second] } } })).toBe(3);
    expect(await prisma.discordDm.count({ where: { recipientId: BUYER } })).toBe(2);
  });

  it("tells the seller when the retailer cancels an order, and leaves the claim to them", async () => {
    claims.third = await listingAndClaim("w3@icloud.com", {
      status: "ORDERED",
      orderNumber: "102003900000103",
      cardNumberEnc: null,
      cardCvvEnc: null,
      cardErasedAt: new Date(),
    });
    const cancel = targetCancelled({ order: "102003900000103", to: relay("w3@icloud.com"), messageId: "<x3@oe.target.com>", date: soon(40) });
    serve([{ uid: 6, raw: cancel }]);
    expect(await checkSellerMail(SELLER)).toMatchObject({ ok: true, updated: 1 });

    const third = await prisma.marketClaim.findUniqueOrThrow({ where: { id: claims.third } });
    expect(third.status).toBe("ORDERED");
    expect(third.checkNote).toContain("Target says this order was cancelled");
    expect(await prisma.discordDm.count({ where: { recipientId: SELLER, kind: "market_order_cancelled", entityId: claims.third } })).toBe(1);

    // The next read doesn't download it again, and the note stays until the seller acts.
    serve([{ uid: 6, raw: cancel }]);
    expect(await checkSellerMail(SELLER)).toMatchObject({ ok: true, updated: 0 });
    expect((await prisma.marketClaim.findUniqueOrThrow({ where: { id: claims.third } })).checkNote).toContain("cancelled");
    expect(await prisma.discordDm.count({ where: { recipientId: SELLER, kind: "market_order_cancelled" } })).toBe(1);
  });

  it("follows a Target preorder: its release date, a delay on another order, then the coming charge", async () => {
    claims.preorder = await listingAndClaim("w5@icloud.com", { batchId: PREORDER_BATCH });
    serve([
      { uid: 7, raw: targetPlaced({ order: "102003900000105", preorder: true, to: relay("w5@icloud.com"), messageId: "<pre1@oe.target.com>", date: soon(50) }) },
      { uid: 8, raw: targetReleaseMoved({ order: "102003900000105", to: relay("w5@icloud.com"), messageId: "<pre2@oe.target.com>", date: soon(51) }) },
      // Claim two's order, by its number: the subject only gives the last four digits.
      { uid: 9, raw: targetDelayed({ order: "102003900000102", to: relay("w2@icloud.com"), messageId: "<late2@oe.target.com>", date: soon(52) }) },
    ]);
    expect(await checkSellerMail(SELLER)).toEqual({ ok: true, read: 3, updated: 3, failed: [] });

    expect(await prisma.marketClaim.findUniqueOrThrow({ where: { id: claims.preorder } })).toMatchObject({
      status: "ORDERED",
      orderNumber: "102003900000105",
      preorder: true,
      estimate: "Releases Fri, Dec 18",
    });
    const events = await prisma.marketClaimEvent.findMany({ where: { claimId: claims.preorder }, orderBy: { at: "asc" } });
    expect(events.map((e) => e.kind)).toEqual(["preordered", "release_moved"]);
    expect(events[1].detail).toContain("Releases Fri, Dec 18");

    const preorderDms = await prisma.discordDm.findMany({ where: { recipientId: BUYER, entityId: PREORDER_BATCH }, orderBy: { kind: "asc" } });
    expect(preorderDms.map((d) => d.kind)).toEqual(["market_ordered", "market_release_moved"]);
    expect(preorderDms[0].content).toContain("was preordered**");
    expect(preorderDms[0].content).toContain("Target charges the card about a week before it releases");
    expect(preorderDms[1].content).toContain("it's now Fri, Dec 18");

    expect(await prisma.marketClaim.findUniqueOrThrow({ where: { id: claims.second } })).toMatchObject({
      status: "ORDERED",
      preorder: false,
      estimate: "Arrives Thu, Dec 17",
    });
    const late = await prisma.discordDm.findMany({ where: { recipientId: BUYER, kind: "market_delayed" } });
    expect(late.map((d) => d.entityId)).toEqual([BATCH]);
    expect(late[0].content).toContain("may arrive late** — the new estimate is Thu, Dec 17.");

    serve([{ uid: 10, raw: targetPaymentSoon({ order: "102003900000105", to: relay("w5@icloud.com"), messageId: "<pre3@oe.target.com>", date: soon(53) }) }]);
    expect(await checkSellerMail(SELLER)).toEqual({ ok: true, read: 1, updated: 1, failed: [] });
    expect((await prisma.marketClaim.findUniqueOrThrow({ where: { id: claims.preorder } })).estimate).toBe("Releases Dec 18, 2026");
    const charge = await prisma.discordDm.findFirstOrThrow({ where: { recipientId: BUYER, kind: "market_payment_soon" } });
    expect(charge.entityId).toBe(PREORDER_BATCH);
    expect(charge.content).toContain(`Card trouble? Tell <@${SELLER}> now.`);
  });

  it("follows a Pokémon Center order to a jigged address, and never calls it a preorder", async () => {
    const jigged = { name: "Bea Buyer", line1: "Kgu 4410m Elm Street", city: "Tulsa", state: "OK", zip: "74103" };
    claims.pokemon = await listingAndClaim(null, { batchId: PKC_BATCH, shipLine1: jigged.line1 }, { siteKey: "pokemon-center" });
    serve([
      // Through Hide My Email, to an account no listing names: matched by the ship-to.
      { uid: 11, raw: pokemonCenterPlaced({ order: "P0040000201", shipTo: jigged, to: relay("pk1@icloud.com"), messageId: "<pkc1@em.pokemon.com>", date: soon(60) }) },
      { uid: 12, raw: pokemonCenterShipped({ order: "P0040000201", tracking: "770000000201", shipTo: jigged, messageId: "<pkc2@em.pokemon.com>", date: soon(61) }) },
      // Narvar's notice has the address but no last name: it goes by the order number.
      { uid: 13, raw: pokemonCenterDelivered({ order: "P0040000201", shipTo: jigged, messageId: "<pkc3@narvar.com>", date: soon(62) }) },
    ]);
    expect(await checkSellerMail(SELLER)).toEqual({ ok: true, read: 3, updated: 3, failed: [] });

    expect(await prisma.marketClaim.findUniqueOrThrow({ where: { id: claims.pokemon } })).toMatchObject({
      status: "DELIVERED",
      orderNumber: "P0040000201",
      orderTotalCents: 17615,
      carrier: "FedEx",
      trackingNumber: "770000000201",
      preorder: false,
      estimate: null,
    });
    const dms = await prisma.discordDm.findMany({ where: { recipientId: BUYER, entityId: PKC_BATCH } });
    expect(dms.map((d) => d.kind)).toEqual(["market_delivered"]);
    expect(dms[0].content).toContain("Pokémon Center");
    expect((await prisma.sellerMailbox.findFirstOrThrow({ where: { sellerId: SELLER } })).readThrough).toBe('{"INBOX":"3:13"}');
  });

  it("follows an order whose emails Gmail put in spam, reading the spam folder on from its own place", async () => {
    claims.spam = await listingAndClaim("w8@icloud.com", { batchId: SPAM_BATCH });
    const placed = targetPlaced({ order: "102003900000108", to: relay("w8@icloud.com"), messageId: "<c8@oe.target.com>", date: soon(80) });
    const shipped = targetShipping({
      order: "102003900000108",
      tracking: "770000000108",
      to: relay("w8@icloud.com"),
      messageId: "<s8@oe.target.com>",
      date: soon(85),
    });
    // Nothing new in the inbox; both of this order's emails in [Gmail]/Spam.
    const gmail = () =>
      fakeImap({
        messages: [],
        folders: [
          { name: "[Gmail]", attributes: "\\HasChildren \\Noselect", messages: [] },
          { name: "[Gmail]/Spam", attributes: "\\HasNoChildren \\Junk", uidValidity: 5, messages: [{ uid: 1, raw: placed }, { uid: 2, raw: shipped }] },
        ],
      });
    mail.connect = gmail().connect;
    expect(await checkSellerMail(SELLER)).toEqual({ ok: true, read: 2, updated: 2, failed: [] });

    expect(await prisma.marketClaim.findUniqueOrThrow({ where: { id: claims.spam } })).toMatchObject({
      status: "SHIPPED",
      orderNumber: "102003900000108",
      trackingNumber: "770000000108",
    });
    const dms = await prisma.discordDm.findMany({ where: { recipientId: BUYER, entityId: SPAM_BATCH } });
    expect(dms.map((d) => d.kind)).toEqual(["market_shipped"]);
    // The inbox's place as it was, and the spam folder's beside it.
    expect((await prisma.sellerMailbox.findFirstOrThrow({ where: { sellerId: SELLER } })).readThrough).toBe(
      '{"INBOX":"3:13","[Gmail]/Spam":"5:2"}',
    );

    // Next time the spam folder is read on from there: nothing looked at twice.
    const again = gmail();
    mail.connect = again.connect;
    expect(await checkSellerMail(SELLER)).toEqual({ ok: true, read: 0, updated: 0, failed: [] });
    expect(again.commands().slice(3, 6)).toEqual([
      'r4 LIST "" "*"',
      'r5 EXAMINE "[Gmail]/Spam"',
      expect.stringMatching(/^r6 UID SEARCH UID 3:\* SINCE /),
    ]);
    expect(again.commands().some((command) => command.includes("UID FETCH"))).toBe(false);
  });

  it("reads every inbox with its own login and its own place, and an email two inboxes hold once", async () => {
    // A second inbox, on Yahoo, that a winning account forwards into as well as the Gmail one.
    const yahoo = await prisma.sellerMailbox.create({
      data: {
        sellerId: SELLER,
        email: "winners@yahoo.com",
        appPasswordEnc: encrypt("qrstuvwxyzabcdef", MAILBOX_BINDING),
        imapHost: "imap.mail.yahoo.com",
      },
    });
    const gmailRow = () => prisma.sellerMailbox.findFirstOrThrow({ where: { sellerId: SELLER, email: "seller@gmail.com" } });
    claims.twoInboxes = await listingAndClaim("w6@icloud.com", { batchId: TWO_INBOX_BATCH });
    const placed = targetPlaced({ order: "102003900000106", to: relay("w6@icloud.com"), messageId: "<c6@oe.target.com>", date: soon(70) });
    const shipped = targetShipping({
      order: "102003900000106",
      tracking: "770000000106",
      to: relay("w6@icloud.com"),
      messageId: "<s6@oe.target.com>",
      date: soon(90),
    });

    try {
      const gmail = fakeImap({ messages: [{ uid: 14, raw: placed }] });
      const yahooServer = fakeImap({ uidValidity: 9, messages: [{ uid: 1, raw: placed }, { uid: 2, raw: shipped }] });
      mail.byHost = { "imap.gmail.com": gmail.connect, "imap.mail.yahoo.com": yahooServer.connect };
      expect(await checkSellerMail(SELLER)).toEqual({ ok: true, read: 3, updated: 2, failed: [] });

      // Each signed in as itself.
      expect(gmail.commands()[0]).toBe("r1 LOGIN \"seller@gmail.com\" ***");
      expect(yahooServer.commands()[0]).toBe("r1 LOGIN \"winners@yahoo.com\" ***");
      expect(await prisma.marketClaim.findUniqueOrThrow({ where: { id: claims.twoInboxes } })).toMatchObject({
        status: "SHIPPED",
        orderNumber: "102003900000106",
        trackingNumber: "770000000106",
      });
      const events = await prisma.marketClaimEvent.findMany({ where: { claimId: claims.twoInboxes }, orderBy: { at: "asc" } });
      expect(events.map((e) => [e.kind, e.emailMessageId])).toEqual([
        ["ordered", "<c6@oe.target.com>"],
        ["shipped", "<s6@oe.target.com>"],
      ]);
      // Claimed to shipped in one read: one DM, for where it got to -- however many copies came.
      const dms = await prisma.discordDm.findMany({ where: { recipientId: BUYER, entityId: TWO_INBOX_BATCH } });
      expect(dms.map((d) => d.kind)).toEqual(["market_shipped"]);
      // Each inbox carries on from its own place next time. (This Gmail lists no spam folder, so the
      // one the last test read has no place to keep.)
      expect((await gmailRow()).readThrough).toBe('{"INBOX":"3:14"}');
      expect((await prisma.sellerMailbox.findUniqueOrThrow({ where: { id: yahoo.id } })).readThrough).toBe('{"INBOX":"9:2"}');

      // Gmail's password refused: Yahoo is still read, and the trouble is recorded on Gmail alone.
      const refused = { email: "seller@gmail.com", reason: "its password was refused — enter it again with Change" };
      mail.byHost = {
        "imap.gmail.com": fakeImap({ messages: [], login: "no" }).connect,
        "imap.mail.yahoo.com": fakeImap({ uidValidity: 9, messages: [{ uid: 1, raw: placed }, { uid: 2, raw: shipped }] }).connect,
      };
      expect(await checkSellerMail(SELLER)).toEqual({ ok: true, read: 0, updated: 0, failed: [refused] });
      expect(await gmailRow()).toMatchObject({
        lastError: expect.stringContaining("AUTHENTICATIONFAILED"),
        verifiedAt: null,
        refusedAt: expect.any(Date),
        readThrough: '{"INBOX":"3:14"}',
      });
      expect(await prisma.sellerMailbox.findUniqueOrThrow({ where: { id: yahoo.id } })).toMatchObject({
        lastError: null,
        refusedAt: null,
        readThrough: '{"INBOX":"9:2"}',
      });

      // The seller is told which inbox; the buyer, refreshing the same claim, isn't. And the refused
      // Gmail isn't tried again: its password stays refused until the seller saves another.
      const gmailAgain: ReturnType<typeof fakeImap>[] = [];
      const again = () => {
        gmailAgain.push(fakeImap({ messages: [], login: "no" }));
        mail.byHost = {
          "imap.gmail.com": gmailAgain[gmailAgain.length - 1].connect,
          "imap.mail.yahoo.com": fakeImap({ uidValidity: 9, messages: [] }).connect,
        };
        return prisma.sellerMailbox.updateMany({ where: { sellerId: SELLER }, data: { lastCheckedAt: new Date(Date.now() - 10 * 60_000) } });
      };
      await again();
      as(SELLER);
      expect(await checkMyMailbox()).toEqual({
        ok: true,
        message: `Read the order emails — nothing new. Couldn't read ${refused.email} (${refused.reason}).`,
      });
      await again();
      as(BUYER);
      expect(await refreshClaimTracking({ claimBatchId: TWO_INBOX_BATCH })).toEqual({ ok: true, message: "Read the order emails — nothing new." });
      expect(gmailAgain.flatMap((server) => server.commands())).toEqual([]);

      // Both refused: nothing read, and each named to the seller.
      await again();
      mail.byHost["imap.mail.yahoo.com"] = fakeImap({ messages: [], login: "no" }).connect;
      as(SELLER);
      expect(await checkMyMailbox()).toEqual({
        ok: false,
        error: `Couldn't read any of your inboxes: ${refused.email} (${refused.reason}); winners@yahoo.com (${refused.reason}).`,
      });
    } finally {
      mail.byHost = {};
      await prisma.sellerMailbox.delete({ where: { id: yahoo.id } });
    }
  });

  it("records a refused password where the seller sees it, and doesn't try it again until they save another", async () => {
    // From the start: the last test left this inbox refused.
    await prisma.sellerMailbox.updateMany({ where: { sellerId: SELLER }, data: { refusedAt: null, lastError: null } });
    const refusing = serve([], { login: "no" });
    expect(await checkSellerMail(SELLER)).toMatchObject({ ok: false, kind: "auth" });
    expect(refusing.commands()[0]).toBe('r1 LOGIN "seller@gmail.com" ***');
    const mailbox = await prisma.sellerMailbox.findFirstOrThrow({ where: { sellerId: SELLER } });
    expect(mailbox).toMatchObject({
      lastError: "[AUTHENTICATIONFAILED] Invalid credentials (Failure)",
      verifiedAt: null,
      refusedAt: expect.any(Date),
    });

    // Not by a refresh, nor by the hourly sweep -- even once the server would take it, and an hour on.
    const later = serve([]);
    await prisma.sellerMailbox.updateMany({ where: { sellerId: SELLER }, data: { lastCheckedAt: new Date(Date.now() - 2 * 3_600_000) } });
    expect(await checkSellerMail(SELLER)).toMatchObject({ ok: false, kind: "auth", error: "The seller's mail app password stopped working." });
    await sweepSellerMail(10_000);
    // (The sweep is everyone's: only this seller's logins are looked for.)
    expect(later.commands().filter((command) => command.includes("seller@gmail.com"))).toEqual([]);

    // A new password, saved with Change: read again.
    as(SELLER);
    expect(await saveSellerMailbox({ email: "seller@gmail.com", appPassword: "abcd efgh ijkl mnop" })).toMatchObject({ ok: true });
    expect(await prisma.sellerMailbox.findFirstOrThrow({ where: { sellerId: SELLER, email: "seller@gmail.com" } })).toMatchObject({
      refusedAt: null,
      lastError: null,
    });
    const fixed = serve([]);
    expect(await checkSellerMail(SELLER)).toMatchObject({ ok: true, failed: [] });
    expect(fixed.commands()[0]).toBe('r1 LOGIN "seller@gmail.com" ***');
  });

  it("leaves an inbox alone for six hours when its server asks us to slow down, without blaming the password", async () => {
    const busy = serve([], { login: "busy" });
    expect(await checkSellerMail(SELLER)).toEqual({
      ok: false,
      kind: "network",
      error: "The seller's mail server asked us to slow down. It'll be read again in a few hours.",
      failed: [{ email: "seller@gmail.com", reason: "its mail server asked us to slow down — it's left alone for a few hours" }],
    });
    expect(busy.commands()).toHaveLength(1);
    const row = await prisma.sellerMailbox.findFirstOrThrow({ where: { sellerId: SELLER } });
    expect(row).toMatchObject({ lastError: null, refusedAt: null });
    expect(row.verifiedAt).not.toBeNull();
    expect(row.waitUntil!.getTime()).toBeGreaterThan(Date.now() + 5.9 * 3_600_000);

    // Not read while it waits, by anyone; read again after.
    const after = serve([]);
    await prisma.sellerMailbox.updateMany({ where: { sellerId: SELLER }, data: { lastCheckedAt: new Date(Date.now() - 2 * 3_600_000) } });
    expect(await checkSellerMail(SELLER)).toMatchObject({ ok: false, kind: "network" });
    expect(after.commands()).toEqual([]);
    expect(await checkSellerMail(SELLER, { now: new Date(Date.now() + 6.1 * 3_600_000) })).toMatchObject({ ok: true });
    expect(after.commands()[0]).toBe('r1 LOGIN "seller@gmail.com" ***');
    expect(await prisma.sellerMailbox.findFirstOrThrow({ where: { sellerId: SELLER } })).toMatchObject({ waitUntil: null });
  });

  it("lets the claim's two sides refresh it, once every five minutes", async () => {
    serve([]);
    await prisma.sellerMailbox.updateMany({ where: { sellerId: SELLER }, data: { lastCheckedAt: new Date(Date.now() - 10 * 60_000) } });

    as(OUTSIDER);
    expect(await refreshClaimTracking({ claimBatchId: BATCH })).toMatchObject({ ok: false, error: expect.stringContaining("isn't yours") });
    as(BUYER);
    expect(await refreshClaimTracking({ claimBatchId: BATCH })).toEqual({ ok: true, message: "Read the order emails — nothing new." });
    expect(await refreshClaimTracking({ claimBatchId: BATCH })).toEqual({
      ok: false,
      error: "Just checked. Try again in 5 minutes.",
    });
    as(SELLER);
    expect(await checkMyMailbox()).toMatchObject({ ok: false, error: expect.stringContaining("Just checked") });
  });

  it("tests a mailbox password before keeping it, and keeps it encrypted, beside the others", async () => {
    as(BUYER);
    await expect(saveSellerMailbox({ email: "bea@gmail.com", appPassword: "abcd efgh ijkl mnop" })).rejects.toThrow("NEXT_NOT_FOUND");

    as(SELLER);
    login.ok = false;
    expect(await saveSellerMailbox({ email: "new@gmail.com", appPassword: "wrongwrongwrong1" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("Gmail refused that app password"),
    });
    expect(await prisma.sellerMailbox.findFirst({ where: { sellerId: SELLER, email: "new@gmail.com" } })).toBeNull();
    expect(await saveSellerMailbox({ email: "not-an-address", appPassword: "abcdefghijklmnop" })).toMatchObject({ ok: false });
    expect(await saveSellerMailbox({ email: "new@gmail.com", appPassword: "hunter2" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("app password"),
    });

    login.ok = true;
    expect(await saveSellerMailbox({ email: "New@Gmail.com", appPassword: "abcd efgh ijkl mnop" })).toEqual({
      ok: true,
      message: "Connected new@gmail.com. Order emails in this Gmail inbox and its spam folder are read every hour.",
    });
    // Another inbox, beside the first rather than in its place.
    const rows = await prisma.sellerMailbox.findMany({ where: { sellerId: SELLER }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.email)).toEqual(["seller@gmail.com", "new@gmail.com"]);
    const added = rows[1];
    expect(added).toMatchObject({ imapHost: "imap.gmail.com", imapPort: 993, lastError: null });
    expect(added.appPasswordEnc).not.toContain("abcdefghijklmnop");
    expect(decrypt(added.appPasswordEnc, MAILBOX_BINDING)).toBe("abcdefghijklmnop");

    // The same address again is a new password for it, not a third inbox.
    expect(await saveSellerMailbox({ email: "new@gmail.com", appPassword: "qrst uvwx yzab cdef" })).toEqual({
      ok: true,
      message: "Updated new@gmail.com. Order emails in this Gmail inbox and its spam folder are read every hour.",
    });
    expect(await prisma.sellerMailbox.count({ where: { sellerId: SELLER } })).toBe(2);
    expect(decrypt((await prisma.sellerMailbox.findUniqueOrThrow({ where: { id: added.id } })).appPasswordEnc, MAILBOX_BINDING)).toBe(
      "qrstuvwxyzabcdef",
    );

    // Ten at most: an eleventh address is turned away before any login is tried.
    await prisma.sellerMailbox.createMany({
      data: Array.from({ length: 8 }, (_, i) => ({
        sellerId: SELLER,
        email: `filler${i}@gmail.com`,
        appPasswordEnc: encrypt("abcdefghijklmnop", MAILBOX_BINDING),
        imapHost: "imap.gmail.com",
      })),
    });
    login.calls = [];
    expect(await saveSellerMailbox({ email: "eleventh@gmail.com", appPassword: "abcd efgh ijkl mnop" })).toEqual({
      ok: false,
      error: "That's 10 inboxes already, the most you can connect. Disconnect one first.",
    });
    expect(login.calls).toEqual([]);
    // One already connected can still have its password changed.
    expect(await saveSellerMailbox({ email: "filler0@gmail.com", appPassword: "abcd efgh ijkl mnop" })).toMatchObject({ ok: true });
    await prisma.sellerMailbox.deleteMany({ where: { sellerId: SELLER, email: { startsWith: "filler" } } });

    // Disconnecting goes by id, and only ever the seller's own.
    as(OWN_SERVER_SELLER);
    expect(await removeSellerMailbox({ id: added.id })).toEqual({ ok: false, error: "That inbox isn't connected any more." });
    expect(await prisma.sellerMailbox.count({ where: { sellerId: SELLER } })).toBe(2);
    as(SELLER);
    expect(await removeSellerMailbox({ id: "not-an-id" })).toMatchObject({ ok: false });
    expect(await removeSellerMailbox({ id: added.id })).toEqual({ ok: true, message: "Disconnected new@gmail.com, and its password is deleted." });
    expect(await removeSellerMailbox({ id: rows[0].id })).toMatchObject({ ok: true });
    expect(await prisma.sellerMailbox.count({ where: { sellerId: SELLER } })).toBe(0);
    as(BUYER);
    expect(await refreshClaimTracking({ claimBatchId: BATCH })).toMatchObject({
      ok: false,
      error: expect.stringContaining("hasn't connected"),
    });
  });

  it("connects a mailbox on the seller's own mail server, typed in or named by its DNS", async () => {
    // The reported failure: a catch-all domain whose MX is a mail host we don't list was refused
    // outright, with no way to say where its IMAP server is.
    as(OWN_SERVER_SELLER);
    dns.mx = { "catchall.example": ["mail-4.host.example"] };
    dns.srv = {};
    login.calls = [];
    const address = "orders@catchall.example";

    // Nothing says where the mail is: the form asks for the server, and nothing was dialled.
    expect(await saveSellerMailbox({ email: address, appPassword: "mailbox pass" })).toMatchObject({
      ok: false,
      needsServer: true,
      error: expect.stringContaining("mail-4.host.example"),
    });
    // A name only, on port 993 (all the readers speak).
    expect(await saveSellerMailbox({ email: address, appPassword: "mailbox pass", imapHost: "imap.catchall.example:143" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("993"),
    });
    expect(await saveSellerMailbox({ email: address, appPassword: "mailbox pass", imapHost: "10.0.0.5" })).toMatchObject({
      ok: false,
      needsServer: true,
    });
    expect(login.calls).toEqual([]);

    // Typed in. Its own password keeps its space -- only a provider's app password loses them.
    expect(
      await saveSellerMailbox({ email: "Orders@Catchall.example", appPassword: " mailbox pass ", imapHost: " IMAP.catchall.example " }),
    ).toEqual({
      ok: true,
      message: "Connected orders@catchall.example on imap.catchall.example. Order emails in its inbox and spam folder are read every hour.",
    });
    expect(login.calls).toEqual([{ host: "imap.catchall.example", port: 993, user: address, password: "mailbox pass" }]);
    const row = await prisma.sellerMailbox.findFirstOrThrow({ where: { sellerId: OWN_SERVER_SELLER } });
    expect(row).toMatchObject({ email: address, imapHost: "imap.catchall.example", imapPort: 993, lastError: null });
    expect(decrypt(row.appPasswordEnc, MAILBOX_BINDING)).toBe("mailbox pass");

    // Named by the domain's own `_imaps._tcp` record: the address and password are enough.
    dns.srv = { "_imaps._tcp.catchall.example": "imap.catchall.example" };
    login.calls = [];
    expect(await saveSellerMailbox({ email: address, appPassword: "mailbox pass" })).toMatchObject({ ok: true });
    expect(login.calls).toEqual([expect.objectContaining({ host: "imap.catchall.example", port: 993 })]);

    // A refusal names the server, and doesn't call it an app password.
    login.ok = false;
    expect(await saveSellerMailbox({ email: address, appPassword: "wrong pass", imapHost: "imap.catchall.example" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("imap.catchall.example refused that password."),
    });

    expect(await removeSellerMailbox({ id: row.id })).toMatchObject({ ok: true });
    dns.mx = {};
    dns.srv = {};
  });

  it("winds the clock: one last call per closing batch, and stale cards erased", async () => {
    const request = (token: string) =>
      new Request("http://localhost/api/bot/tick", { method: "POST", headers: { authorization: `Bearer ${token}` } });
    expect((await tick(request("wrong"))).status).toBe(401);

    const closing = new Date(Date.now() + 30 * 60_000);
    await prisma.marketListing.createMany({
      data: [1, 2].map(() => ({
        sellerId: SELLER,
        siteKey: "target",
        name: `${PREFIX}Booster Bundle`,
        qty: 1,
        priceCents: 2999,
        feeCents: 1000,
        deadline: closing,
        batchId: "0d9c8b7a-6f5e-4d3c-8b2a-1f0e9d8c7b6a",
      })),
    });
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    const stale = await listingAndClaim("w4@icloud.com", { createdAt: daysAgo(15), checkoutChosenAt: daysAgo(15) });
    // Claimed as long ago, but its card picked again yesterday: 14 days from then.
    const repicked = await listingAndClaim("w7@icloud.com", { createdAt: daysAgo(15), checkoutChosenAt: daysAgo(1) });

    // The tick sweeps the whole database, so its counts take in anything else closing or gone
    // stale -- another test file's rows, or the local demo data -- and this checks its own rows.
    const ours = (post: string) => post.includes("Last call") && post.includes(`${PREFIX}Booster Bundle`);
    const response = await tick(request("test-ingest-token"));
    expect(response.status).toBe(200);
    const swept = await response.json();
    expect(swept.lastCall).toBeGreaterThanOrEqual(1);
    expect(swept.cardsErased).toBeGreaterThanOrEqual(1);
    expect(posts.sent.filter(ours)).toHaveLength(1);
    expect(posts.sent.find(ours)).toContain("Wins left\n**2**");

    const erased = await prisma.marketClaim.findUniqueOrThrow({ where: { id: stale } });
    expect(erased).toMatchObject({ status: "CLAIMED", cardNumberEnc: null, cardCvvEnc: null });
    expect(await prisma.marketClaimEvent.count({ where: { claimId: stale, kind: "card_erased" } })).toBe(1);
    const kept = await prisma.marketClaim.findUniqueOrThrow({ where: { id: repicked } });
    expect(kept).toMatchObject({ cardErasedAt: null, cardNumberEnc: expect.any(String) });

    // Once each: a second tick neither warns again nor erases again.
    posts.sent = [];
    expect((await tick(request("test-ingest-token"))).status).toBe(200);
    expect(posts.sent.filter(ours)).toEqual([]);
    expect(await prisma.marketClaimEvent.count({ where: { claimId: stale, kind: "card_erased" } })).toBe(1);
  });

  it("never puts a finished order's late email on the buyer's next win", async () => {
    await prisma.sellerMailbox.create({
      data: { sellerId: FINISHED_SELLER, email: "finished@gmail.com", appPasswordEnc: encrypt("abcdefghijklmnop", MAILBOX_BINDING), imapHost: "imap.gmail.com" },
    });
    const by = { sellerId: FINISHED_SELLER };
    const done = { batchId: FINISHED_BATCH, cardNumberEnc: null, cardCvvEnc: null, cardErasedAt: new Date() };
    // Delivered by the seller's hand, before Target's own email says so.
    await listingAndClaim("w21@icloud.com", { ...done, status: "DELIVERED", orderNumber: "102003900000501" }, by);
    // Cancelled, and the win put back on the market: claimed again, on the same account.
    await listingAndClaim("w22@icloud.com", { ...done, status: "CANCELLED", orderNumber: "102003900000502" }, by);
    const next = await listingAndClaim("w23@icloud.com", { batchId: FINISHED_BATCH }, by);
    const relisted = await listingAndClaim("w22@icloud.com", { batchId: FINISHED_BATCH }, by);

    const late = [
      { uid: 1, raw: targetDelivered({ order: "102003900000501", to: relay("w21@icloud.com"), messageId: "<d21@oe.target.com>", date: soon(5) }) },
      { uid: 2, raw: targetCancelled({ order: "102003900000502", to: relay("w22@icloud.com"), messageId: "<x22@oe.target.com>", date: soon(6) }) },
    ];
    serve(late);
    expect(await checkSellerMail(FINISHED_SELLER)).toEqual({ ok: true, read: 2, updated: 0, failed: [] });
    for (const id of [next, relisted]) {
      const claim = await prisma.marketClaim.findUniqueOrThrow({ where: { id }, include: { events: true } });
      expect(claim).toMatchObject({ status: "CLAIMED", orderNumber: null, checkNote: null, cardErasedAt: null, events: [] });
      expect(claim.cardNumberEnc).not.toBeNull();
    }
    expect(await prisma.discordDm.count({ where: { OR: [{ entityId: FINISHED_BATCH }, { recipientId: FINISHED_SELLER }] } })).toBe(0);

    // Each one's own confirmation still finds it.
    serve([
      ...late,
      { uid: 3, raw: targetPlaced({ order: "102003900000503", to: relay("w23@icloud.com"), messageId: "<c23@oe.target.com>", date: soon(7) }) },
      { uid: 4, raw: targetPlaced({ order: "102003900000504", to: relay("w22@icloud.com"), messageId: "<c24@oe.target.com>", date: soon(8) }) },
    ]);
    expect(await checkSellerMail(FINISHED_SELLER)).toEqual({ ok: true, read: 2, updated: 2, failed: [] });
    expect(await prisma.marketClaim.findUniqueOrThrow({ where: { id: next } })).toMatchObject({ status: "ORDERED", orderNumber: "102003900000503" });
    expect(await prisma.marketClaim.findUniqueOrThrow({ where: { id: relisted } })).toMatchObject({ status: "ORDERED", orderNumber: "102003900000504" });
  });
});
