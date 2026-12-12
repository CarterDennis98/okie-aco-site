/**
 * Fetch orders, against the real database and scripted mail servers: from the seller's inboxes
 * to listings on the market.
 *
 * The properties with something behind them: only a seller can look, and only in their own
 * inboxes, read-only, keeping nothing -- no place in the inbox, no record of what was found; every
 * inbox is read with its own login, its spam folder too, and an email two of them hold is one win; losses, order
 * emails and wins older than the window are left out; a win is listed once however often it's
 * pressed, which the database holds too, and shows as listed next time, as does one the seller
 * typed in by hand; what comes back is checked like List wins, payment info included; an inbox
 * that can't be read is named and the rest still read; and a look is one per twenty seconds.
 *
 * Every email here is made up (see win-emails.ts). Faked: who is signed in, Next's cache, the
 * #marketplace posts, and the mail servers (via the reader's injected socket). The clock is moved
 * on, past the twenty seconds, where a test needs another look.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebhookPayload } from "@/lib/discord/webhook";
import { prisma } from "@/db/client";
import type { ByteConnect } from "@/lib/marketplace/imap-read";
import { MAILBOX_BINDING } from "@/lib/marketplace/tracking";
import { fetchSellerWins, listFoundWins, type FetchWinsResult } from "@/lib/marketplace/win-actions";
import { toZonedInput } from "@/lib/raffles/time";
import { STAFF_PAYMENT_MISSING } from "@/lib/staff/payment";
import { encrypt } from "@/lib/vault/crypto";
import { retailerEmail, targetPlaced } from "../../../tests/marketplace/emails";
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
// A scripted server per mail host. Each serves one connection: a test sets fresh ones per look.
const mail = vi.hoisted(() => ({ byHost: {} as Record<string, ByteConnect> }));
vi.mock("@/lib/marketplace/imap-read", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/marketplace/imap-read")>();
  return {
    ...real,
    readRetailerMail: (options: Parameters<typeof real.readRetailerMail>[0]) =>
      real.readRetailerMail({ ...options, connect: options.connect ?? mail.byHost[options.host], timeoutMs: 2000 }),
  };
});

const canRun = Boolean(process.env.DATABASE_URL && process.env.VAULT_KEY_ACTIVE);

const SELLER = "999900000000001701";
const NO_PAY = "999900000000001702";
const BUYER = "999900000000001703";
const IDS = [SELLER, NO_PAY, BUYER];
const PREFIX = "win-spec-";
const people: Record<string, FakeViewer> = {
  [SELLER]: { discordUserId: SELLER, displayName: "peacemaker", isAdmin: false, isSeller: true, isServices: false },
  [NO_PAY]: { discordUserId: NO_PAY, displayName: "nami", isAdmin: false, isSeller: true, isServices: false },
  [BUYER]: { discordUserId: BUYER, displayName: "bea", isAdmin: false, isSeller: false, isServices: false },
};
const as = (id: string) => (asking.viewer = people[id]);

// Made-up item numbers: nothing on a real SKU list.
const SKU = "99801701";
const BANDAI_SKU = "WSPEC1701";
const REFUSED = "its password was refused — enter it again with Change";

// The clock, moved on where a test needs another look.
let skew = 0;
const realNow = Date.now.bind(Date);
const later = () => (skew += 21_000);
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toUTCString();

const targetWin = (to: string, messageId: string, minutesAgo: number) =>
  retailerEmail({
    from: "Target <drawings@em.target.com>",
    to,
    subject: "You've been selected! Complete your purchase",
    messageId,
    date: ago(minutesAgo),
    text: ["Congratulations, you've been selected in the drawing.", `Item: ${PREFIX}Gizmo Deluxe`, "Qty: 2", "You have 48 hours to purchase."].join("\n"),
    html: `<a href="https://www.target.com/p/gizmo/-/A-${SKU}">Buy now</a>`,
  });

const emails = {
  w1: () => targetWin("w1@icloud.com", "<w1-1701@em.target.com>", 60),
  w2: () => targetWin("w2@icloud.com", "<w2-1701@em.target.com>", 30),
  w3: () => targetWin("w3@icloud.com", "<w3-1701@em.target.com>", 5),
  old: () => targetWin("w9@icloud.com", "<old-1701@em.target.com>", 20 * 24 * 60),
  bandai: () =>
    retailerEmail({
      from: "Premium Bandai USA <info@p-bandai.com>",
      to: "gunpla@catchall.example",
      subject: "[Premium Bandai] Lottery Results: Congratulations!",
      messageId: "<lottery-1701@p-bandai.com>",
      date: ago(10),
      text: [`Congratulations! You have been selected in the lottery for ${PREFIX}Gizmo Kit.`, "You have 3 days to purchase."].join("\n"),
      html: `<a href="https://p-bandai.com/us/item/${BANDAI_SKU}">Complete your purchase</a>`,
    }),
  loss: () =>
    retailerEmail({
      from: "Target <drawings@em.target.com>",
      to: "w4@icloud.com",
      subject: "Your drawing results",
      messageId: "<loss-1701@em.target.com>",
      date: ago(8),
      text: "Thanks for entering. You weren't selected this time.",
      html: "<p>Thanks for entering.</p>",
    }),
  order: () => targetPlaced({ order: "102003900017001", to: "w1@icloud.com", messageId: "<o-1701@oe.target.com>", date: ago(3) }),
};

/** Fresh servers for the next look: Gmail's and Yahoo's own mail, or a refused login. */
function inboxes(script: { gmail?: FakeMessage[] | "refused"; yahoo?: FakeMessage[] | "refused" } = {}) {
  const server = (messages: FakeMessage[] | "refused" | undefined, fallback: FakeMessage[]) =>
    messages === "refused" ? fakeImap({ messages: [], login: "no" }) : fakeImap({ messages: messages ?? fallback });
  const gmail = server(script.gmail, [
    { uid: 1, raw: emails.old() },
    { uid: 2, raw: emails.w1() },
    { uid: 3, raw: emails.loss() },
    { uid: 4, raw: emails.order() },
    { uid: 5, raw: emails.bandai() },
  ]);
  // w1 lands here too, forwarded.
  const yahoo = server(script.yahoo, [
    { uid: 1, raw: emails.w1() },
    { uid: 2, raw: emails.w2() },
  ]);
  mail.byHost = { "imap.gmail.com": gmail.connect, "imap.mail.yahoo.com": yahoo.connect };
  return { gmail, yahoo };
}

function found(result: FetchWinsResult) {
  if (!result.ok) throw new Error(`expected wins, got: ${result.error}`);
  return result;
}

const terms = (patch: Record<string, string> = {}) => ({
  site: "target",
  name: `${PREFIX}Gizmo Deluxe`,
  setName: "",
  sku: SKU,
  url: "",
  imageUrl: "",
  qty: "2",
  price: "49.99",
  fee: "25",
  deadline: toZonedInput(new Date(realNow() + 86_400_000)),
  note: "",
  ...patch,
});
const bandaiTerms = () => terms({ site: "premium-bandai", name: `${PREFIX}Gizmo Kit`, sku: BANDAI_SKU, qty: "1", price: "60", fee: "30" });

async function cleanup() {
  await prisma.marketListing.deleteMany({ where: { sellerId: { in: IDS } } });
  await prisma.sellerMailbox.deleteMany({ where: { sellerId: { in: IDS } } });
  await prisma.staffPayment.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: IDS } } });
}

describe.skipIf(!canRun)("Fetch orders", () => {
  const keys = { w1: "", w2: "", bandai: "" };

  beforeAll(async () => {
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + skew);
    vi.stubGlobal("fetch", async () => {
      throw new Error("no network in tests");
    });
    await cleanup();
    await prisma.discordMember.createMany({
      data: IDS.map((discordUserId) => ({ discordUserId, username: `${PREFIX}${discordUserId.slice(-3)}`, roles: [] })),
    });
    await prisma.staffPayment.create({ data: { discordUserId: SELLER, handles: [{ method: "venmo", value: "@pm" }], note: null } });
    // Gmail first, so it's the inbox a win both hold is said to be in.
    await prisma.sellerMailbox.create({
      data: { sellerId: SELLER, email: "seller@gmail.com", appPasswordEnc: encrypt("abcdefghijklmnop", MAILBOX_BINDING), imapHost: "imap.gmail.com" },
    });
    await prisma.sellerMailbox.create({
      data: {
        sellerId: SELLER,
        email: "winners@yahoo.com",
        appPasswordEnc: encrypt("qrstuvwxyzabcdef", MAILBOX_BINDING),
        imapHost: "imap.mail.yahoo.com",
        createdAt: new Date(realNow() + 1000),
      },
    });
  });

  beforeEach(() => {
    posts.sent = [];
  });

  afterAll(async () => {
    await cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await prisma.$disconnect();
  });

  it("is a seller's alone, and needs an inbox", async () => {
    as(BUYER);
    await expect(fetchSellerWins()).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(listFoundWins({ groups: [] })).rejects.toThrow("NEXT_NOT_FOUND");
    as(NO_PAY);
    expect(await fetchSellerWins()).toEqual({ ok: false, error: "Connect the inboxes your wins land in first — it's just above." });
  });

  it("finds the new wins in every inbox, read-only, and keeps nothing of them", async () => {
    as(SELLER);
    const { gmail, yahoo } = inboxes();
    const result = found(await fetchSellerWins());

    expect(result.days).toBe(10);
    expect(result.inboxes).toEqual([
      { email: "seller@gmail.com", reason: null },
      { email: "winners@yahoo.com", reason: null },
    ]);
    // Newest first. The loss, the order email and the old win aren't there; w1, in both, once.
    expect(result.wins.map((w) => [w.siteKey, w.account, w.qty, w.listed])).toEqual([
      ["premium-bandai", "gunpla@catchall.example", 1, false],
      ["target", "w2@icloud.com", 2, false],
      ["target", "w1@icloud.com", 2, false],
    ]);
    const [bandai, w2, w1] = result.wins;
    expect(bandai).toMatchObject({
      product: null,
      productName: `${PREFIX}Gizmo Kit`,
      emailSku: BANDAI_SKU,
      qtyFromEmail: false,
      inbox: "seller@gmail.com",
      lastFeeCents: null,
    });
    expect(w2).toMatchObject({ productName: `${PREFIX}Gizmo Deluxe`, emailSku: SKU, qtyFromEmail: true, inbox: "winners@yahoo.com" });
    expect(w1.inbox).toBe("seller@gmail.com");
    expect(Date.parse(w2.expiresAt!) - Date.parse(w2.receivedAt)).toBe(48 * 3_600_000);
    for (const win of result.wins) expect(win.key).toMatch(/^[0-9a-f]{32}$/);
    keys.w1 = w1.key;
    keys.w2 = w2.key;
    keys.bandai = bandai.key;

    // Each inbox as itself, read-only: EXAMINE, never SELECT, and only peeks.
    expect(gmail.commands()[0]).toBe('r1 LOGIN "seller@gmail.com" ***');
    expect(yahoo.commands()[0]).toBe('r1 LOGIN "winners@yahoo.com" ***');
    const sent = [...gmail.commands(), ...yahoo.commands()];
    expect(sent).toContain("r2 EXAMINE INBOX");
    expect(sent.some((c) => /\b(?:SELECT|STORE|COPY|MOVE|EXPUNGE)\b/.test(c))).toBe(false);
    expect(sent.filter((c) => c.includes("UID FETCH")).every((c) => c.includes("BODY.PEEK"))).toBe(true);
    // Nothing kept: no place in either inbox, and nothing listed.
    expect((await prisma.sellerMailbox.findMany({ where: { sellerId: SELLER } })).map((m) => m.readThrough)).toEqual([null, null]);
    expect(await prisma.marketListing.count({ where: { sellerId: SELLER } })).toBe(0);
  });

  it("lists the picked wins: a listing per product, a win per account, checked like List wins", async () => {
    const input = {
      groups: [
        {
          fields: terms(),
          wins: [
            { key: keys.w1, account: "W1@icloud.com" },
            { key: keys.w2, account: "w2@icloud.com" },
          ],
        },
        { fields: bandaiTerms(), wins: [{ key: keys.bandai, account: "gunpla@catchall.example" }] },
      ],
    };

    as(NO_PAY);
    expect(await listFoundWins(input)).toEqual({ ok: false, error: STAFF_PAYMENT_MISSING });

    as(SELLER);
    const broken = { groups: [input.groups[0], { ...input.groups[1], fields: { ...bandaiTerms(), fee: "" } }] };
    expect(await listFoundWins(broken)).toEqual({ ok: false, error: "Listing 2: Enter your fee for each win, like 25.", group: 1 });
    const badAccount = { groups: [{ fields: terms(), wins: [{ key: keys.w1, account: "not-an-email" }] }] };
    expect(await listFoundWins(badAccount)).toEqual({ ok: false, error: "Not an email address: not-an-email", group: 0 });
    const twice = { groups: [{ fields: terms(), wins: [{ key: keys.w1, account: null }, { key: keys.w1, account: null }] }] };
    expect(await listFoundWins(twice)).toMatchObject({ ok: false });
    expect(await listFoundWins({ groups: [{ fields: terms(), wins: [{ key: "not-a-key", account: null }] }] })).toMatchObject({ ok: false });
    expect(await prisma.marketListing.count({ where: { sellerId: SELLER } })).toBe(0);

    expect(await listFoundWins(input)).toEqual({ ok: true, listed: 3, skipped: 0, batches: 2 });
    const listed = await prisma.marketListing.findMany({ where: { sellerId: SELLER }, orderBy: { createdAt: "asc" } });
    expect(listed.map((l) => [l.siteKey, l.accountEmail, l.winEmailKey, l.qty, l.feeCents])).toEqual([
      ["target", "w1@icloud.com", keys.w1, 2, 2500],
      ["target", "w2@icloud.com", keys.w2, 2, 2500],
      ["premium-bandai", "gunpla@catchall.example", keys.bandai, 1, 3000],
    ]);
    expect(listed[0].batchId).toBe(listed[1].batchId);
    expect(listed[2].batchId).not.toBe(listed[0].batchId);
    expect(posts.sent).toHaveLength(2);
    expect(posts.sent[0]).toContain(`${PREFIX}Gizmo Deluxe`);

    // Pressed again: nothing listed twice, nothing posted.
    posts.sent = [];
    expect(await listFoundWins(input)).toEqual({ ok: true, listed: 0, skipped: 3, batches: 0 });
    expect(await prisma.marketListing.count({ where: { sellerId: SELLER } })).toBe(3);
    expect(posts.sent).toEqual([]);

    // The database holds it too -- while listings typed by hand, with no email behind them, can be many.
    const base = { sellerId: SELLER, siteKey: "target", name: `${PREFIX}Spare`, qty: 1, priceCents: 100, feeCents: 100, deadline: new Date(realNow() + 86_400_000) };
    await expect(prisma.marketListing.create({ data: { ...base, batchId: crypto.randomUUID(), winEmailKey: keys.w1 } })).rejects.toThrow();
    await prisma.marketListing.createMany({ data: [1, 2].map(() => ({ ...base, batchId: crypto.randomUUID() })) });
    await prisma.marketListing.deleteMany({ where: { sellerId: SELLER, name: `${PREFIX}Spare` } });
  });

  it("shows listed wins as listed -- typed in by hand too -- with the fee charged last time", async () => {
    // w3 was listed by hand, for its account, after its email came.
    await prisma.marketListing.create({
      data: {
        sellerId: SELLER,
        siteKey: "target",
        name: `${PREFIX}Gizmo Deluxe`,
        sku: SKU,
        accountEmail: "w3@icloud.com",
        qty: 2,
        priceCents: 4999,
        feeCents: 2600,
        deadline: new Date(realNow() + 86_400_000),
        batchId: crypto.randomUUID(),
      },
    });
    later();
    inboxes({ yahoo: [{ uid: 1, raw: emails.w1() }, { uid: 2, raw: emails.w2() }, { uid: 3, raw: emails.w3() }] });
    const result = found(await fetchSellerWins());
    expect(result.wins.map((w) => [w.account, w.listed, w.lastFeeCents])).toEqual([
      ["w3@icloud.com", true, 2600],
      ["gunpla@catchall.example", true, 3000],
      ["w2@icloud.com", true, 2600],
      ["w1@icloud.com", true, 2600],
    ]);

    // One look per twenty seconds.
    expect(await fetchSellerWins()).toMatchObject({ ok: false, error: expect.stringMatching(/^Just looked\. Try again in \d+ seconds\.$/) });
  });

  it("names an inbox it couldn't read and reads the rest; with none read, says why for each", async () => {
    later();
    inboxes({ yahoo: "refused" });
    const result = found(await fetchSellerWins());
    expect(result.inboxes).toEqual([
      { email: "seller@gmail.com", reason: null },
      { email: "winners@yahoo.com", reason: REFUSED },
    ]);
    expect(result.wins.map((w) => w.account)).toEqual(["gunpla@catchall.example", "w1@icloud.com"]);
    // Recorded on that inbox, where the panel shows it.
    expect(await prisma.sellerMailbox.findFirstOrThrow({ where: { sellerId: SELLER, email: "winners@yahoo.com" } })).toMatchObject({
      lastError: expect.stringContaining("AUTHENTICATIONFAILED"),
      verifiedAt: null,
    });

    later();
    inboxes({ gmail: "refused", yahoo: "refused" });
    expect(await fetchSellerWins()).toEqual({
      ok: false,
      error: `Couldn't read any of your inboxes: seller@gmail.com (${REFUSED}); winners@yahoo.com (${REFUSED}).`,
    });
    // A refused password isn't tried again until the seller saves another (tracking.test.ts). As if
    // they had, for the next test:
    await prisma.sellerMailbox.updateMany({ where: { sellerId: SELLER }, data: { refusedAt: null } });
  });

  it("finds a win Gmail put in spam, read the same read-only way, and keeps no place there either", async () => {
    later();
    const gmail = fakeImap({
      messages: [{ uid: 2, raw: emails.w1() }],
      folders: [
        { name: "[Gmail]", attributes: "\\HasChildren \\Noselect", messages: [] },
        { name: "[Gmail]/Spam", attributes: "\\HasNoChildren \\Junk", messages: [{ uid: 1, raw: targetWin("w5@icloud.com", "<w5-1701@em.target.com>", 2) }] },
      ],
    });
    mail.byHost = { "imap.gmail.com": gmail.connect, "imap.mail.yahoo.com": fakeImap({ messages: [] }).connect };
    const result = found(await fetchSellerWins());
    // The new one first, from spam; w1, from the inbox, listed earlier.
    expect(result.wins.map((w) => [w.account, w.inbox, w.listed])).toEqual([
      ["w5@icloud.com", "seller@gmail.com", false],
      ["w1@icloud.com", "seller@gmail.com", true],
    ]);
    const sent = gmail.commands();
    expect(sent).toContain('r7 EXAMINE "[Gmail]/Spam"');
    expect(sent.some((c) => /\b(?:SELECT|STORE|COPY|MOVE|EXPUNGE)\b/.test(c))).toBe(false);
    expect(sent.filter((c) => c.includes("UID FETCH")).every((c) => c.includes("BODY.PEEK"))).toBe(true);
    expect((await prisma.sellerMailbox.findMany({ where: { sellerId: SELLER } })).map((m) => m.readThrough)).toEqual([null, null]);
  });
});
