/**
 * Order tracking for members, against the real database and a scripted mail server.
 *
 * The properties with something behind them: a member's Target and Pokémon Center orders follow
 * the retailers' emails in the mailboxes their logins land in -- the login's own, or the one it
 * forwards into; a Target email about an order our bots didn't place is never downloaded; a
 * mailbox's first read is quiet, and after that one DM per check says what moved -- shipped,
 * delivered, running late -- never a cancellation and never old news; an email is used once and
 * an order never moves back; a refused password isn't tried again until a new one works, and a
 * server that asks us to slow down is left alone for six hours; the tick reads a mailbox every
 * three hours, never within half an hour of a checkout, never once switched off; switching off
 * deletes what it found; Check for updates waits five minutes; and the dashboard says it all.
 *
 * The emails follow real Target and Pokémon Center ones (tests/marketplace/emails.ts).
 *
 * Faked: who is signed in, Next's cache, and the mail server (via the reader's injected socket).
 * DMs go nowhere (DISCORD_BOT_TOKEN cleared): they're recorded as skipped, text and all.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import { getMemberDashboard } from "@/db/queries/member";
import { getOrderTracking } from "@/db/queries/order-tracking";
import type { ByteConnect } from "@/lib/marketplace/imap-read";
import { checkMyOrders, setOrderTracking } from "@/lib/orders/actions";
import { checkMemberOrders, sweepMemberOrders } from "@/lib/orders/tracking";
import { encrypt } from "@/lib/vault/crypto";
import {
  pokemonCenterPlaced,
  pokemonCenterShipped,
  retailerEmail,
  targetCancelled,
  targetDelayed,
  targetDelivered,
  targetPlaced,
  targetShipping,
} from "../../../tests/marketplace/emails";
import {
  fakeImap,
  type FakeImapScript,
  type FakeMessage,
} from "../../../tests/marketplace/fake-imap";

const asking = vi.hoisted(() => ({
  viewer: null as unknown as { discordUserId: string; displayName: string },
}));
vi.mock("@/lib/auth/guard", () => ({
  requireMember: async () => asking.viewer,
  currentViewer: async () => asking.viewer,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// The mail server: whatever the test last scripted, for every read.
const mail = vi.hoisted(() => ({ connect: null as ByteConnect | null }));
vi.mock("@/lib/marketplace/imap-read", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/marketplace/imap-read")>();
  return {
    ...real,
    readRetailerMail: (options: Parameters<typeof real.readRetailerMail>[0]) =>
      real.readRetailerMail({
        ...options,
        connect: options.connect ?? mail.connect ?? undefined,
        timeoutMs: 2000,
      }),
  };
});

const canRun = Boolean(process.env.DATABASE_URL && process.env.VAULT_KEY_ACTIVE);

const MEMBER = "999900000000002301";
const RUNNER = "999900000000002302";
const IDS = [MEMBER, RUNNER];
const PREFIX = "orders-spec-";
const PROFILE = `${PREFIX}mara`;
const MAILBOX = "orders-spec@gmail.com";
// A Pokémon Center login whose mail forwards into the Gmail above.
const PKC_LOGIN = "orders-spec-pkc@icloud.com";
const savedToken = process.env.DISCORD_BOT_TOKEN;

const ORDERS = {
  shipped: "102003900002301",
  delayed: "102003900002302",
  late: "102003900002303",
  pokemon: "P0041835931",
  // Placed 60 days ago: past the 45 days followed.
  old: "102003900002309",
  // The member's own shopping, not an ACO order.
  personal: "102003900009999",
};
const checkouts: Record<string, string> = {};

/** An email's Date header this many minutes from now (negative: ago). */
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toUTCString();

async function cleanup() {
  await prisma.checkout.deleteMany({ where: { profileKey: PROFILE } });
  await prisma.profile.deleteMany({ where: { profileKey: PROFILE } });
  await prisma.emailAlias.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.emailCredential.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.vaultAccount.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.discordDm.deleteMany({ where: { recipientId: { in: IDS } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: IDS } } });
}

async function checkout(
  key: string,
  site: string,
  orderId: string,
  daysAgo: number,
  product: string,
) {
  const row = await prisma.checkout.create({
    data: {
      orderId,
      sourceBot: "orders-spec",
      discordMessageId: `${PREFIX}${key}`,
      discordChannelId: "1",
      occurredAt: new Date(Date.now() - daysAgo * 86_400_000),
      site,
      productRaw: product,
      productKey: `${PREFIX}${key}`,
      profileRaw: "mara - 1",
      profileKey: PROFILE,
      quantity: key === "shipped" ? 2 : 1,
    },
  });
  checkouts[key] = row.id;
}

function serve(messages: FakeMessage[], script: Omit<FakeImapScript, "messages"> = {}) {
  const server = fakeImap({ messages, ...script });
  mail.connect = server.connect;
  return server;
}

/** The UIDs whose whole message was downloaded, not just its headers. "1:2,4" is 1, 2 and 4. */
function downloaded(server: ReturnType<typeof fakeImap>): number[] {
  return server
    .commands()
    .filter((command) => /BODY\.PEEK\[\]/.test(command))
    .flatMap((command) => (/UID FETCH ([\d,:]+)/.exec(command)?.[1] ?? "").split(","))
    .flatMap((part) => {
      const [from, to = from] = part.split(":").map(Number);
      return Array.from({ length: to - from + 1 }, (_, i) => from + i);
    })
    .sort((a, b) => a - b);
}

const mailbox = () => prisma.emailCredential.findUniqueOrThrow({ where: { email: MAILBOX } });
const order = (key: string) =>
  prisma.checkoutOrder.findUnique({ where: { checkoutId: checkouts[key] } });
const dms = () =>
  prisma.discordDm.findMany({ where: { recipientId: MEMBER }, orderBy: { createdAt: "asc" } });
/** Back to "not read lately", so a Check for updates reads it. */
const rewind = (hours = 1) =>
  prisma.emailCredential.update({
    where: { email: MAILBOX },
    data: { ordersCheckedAt: new Date(Date.now() - hours * 3_600_000) },
  });

const firstRead = () => [
  {
    uid: 1,
    raw: targetPlaced({
      order: ORDERS.shipped,
      messageId: "<p1@oe.target.com>",
      date: at(-60 * 30),
    }),
  },
  {
    uid: 2,
    raw: targetShipping({
      order: ORDERS.shipped,
      tracking: "770000002301",
      messageId: "<s1@oe.target.com>",
      date: at(-60 * 20),
    }),
  },
  {
    uid: 3,
    raw: targetPlaced({
      order: ORDERS.personal,
      messageId: "<mine@oe.target.com>",
      date: at(-60 * 19),
    }),
  },
  {
    uid: 4,
    raw: pokemonCenterPlaced({
      order: ORDERS.pokemon,
      messageId: "<pk1@em.pokemon.com>",
      date: at(-60 * 18),
    }),
  },
  {
    uid: 5,
    raw: retailerEmail({
      subject: "Weekly ad: toys on sale",
      html: "<p>Deals</p>",
      messageId: "<ad@em.target.com>",
      date: at(-60),
    }),
  },
];

describe.skipIf(!canRun)("member order tracking", () => {
  beforeAll(async () => {
    delete process.env.DISCORD_BOT_TOKEN;
    vi.stubGlobal("fetch", async () => {
      throw new Error("no network in tests");
    });
    await cleanup();
    await prisma.discordMember.createMany({
      data: IDS.map((discordUserId) => ({
        discordUserId,
        username: `${PREFIX}${discordUserId.slice(-2)}`,
        roles: [],
      })),
    });
    await prisma.profile.create({
      data: { profileKey: PROFILE, displayName: PROFILE, discordUserId: MEMBER },
    });
    const credential = await prisma.emailCredential.create({
      data: {
        discordUserId: MEMBER,
        email: MAILBOX,
        appPasswordEnc: encrypt("abcdefghijklmnop", {
          entity: "email_credential",
          field: "app_password",
        }),
        imapHost: "imap.gmail.com",
        imapPort: 993,
      },
    });
    await prisma.emailAlias.create({
      data: { discordUserId: MEMBER, email: PKC_LOGIN, credentialId: credential.id },
    });
    await prisma.vaultAccount.createMany({
      data: [
        { siteKey: "target", email: MAILBOX, discordUserId: MEMBER, assigneeId: RUNNER },
        { siteKey: "pokemon-center", email: PKC_LOGIN, discordUserId: MEMBER, assigneeId: RUNNER },
      ],
    });
    await checkout(
      "shipped",
      "Target",
      ORDERS.shipped,
      2,
      "Prismatic Evolutions Elite Trainer Box",
    );
    await checkout(
      "delayed",
      "https://www.target.com",
      ORDERS.delayed,
      2,
      "Destined Rivals Booster Bundle",
    );
    await checkout("late", "Target", ORDERS.late, 9, "Journey Together Booster Bundle");
    await checkout(
      "pokemon",
      "Pokemon Center US",
      ORDERS.pokemon,
      2,
      "Mega Evolution Booster Display",
    );
    await checkout("old", "Target", ORDERS.old, 60, "Surging Sparks ETB");
    await checkout("walmart", "Walmart", "200012345678901", 2, "Paldean Fates Tin");
  });

  beforeEach(() => {
    asking.viewer = { discordUserId: MEMBER, displayName: "mara" };
  });

  afterAll(async () => {
    await cleanup();
    if (savedToken !== undefined) process.env.DISCORD_BOT_TOKEN = savedToken;
    vi.unstubAllGlobals();
    await prisma.$disconnect();
  });

  it("follows the member's orders from the retailers' emails, and says nothing on a mailbox's first read", async () => {
    const server = serve(firstRead());
    expect(await checkMemberOrders(MEMBER, { mode: "manual" })).toEqual({
      ok: true,
      mailboxes: 1,
      emails: 3,
      updated: 3,
      told: false,
      trouble: [],
    });

    expect(await order("shipped")).toMatchObject({
      step: "SHIPPED",
      latestKind: "shipped",
      carrier: "FedEx",
      trackingNumber: "770000002301",
      estimate: "Arrives Tue, Dec 8",
      preorder: false,
    });
    // Forwarded into the Gmail: its order is followed from there.
    expect(await order("pokemon")).toMatchObject({ step: "ORDERED", preorder: false });
    expect(await order("old")).toBeNull();
    expect(await order("walmart")).toBeNull();

    // Neither the member's own Target order nor the sale was downloaded -- only their headers read.
    expect(downloaded(server)).toEqual([1, 2, 4]);
    expect(
      server.commands().some((command) => /\b(?:SELECT|STORE|COPY|MOVE|EXPUNGE)\b/.test(command)),
    ).toBe(false);
    // A first read is history: no DM.
    expect(await dms()).toEqual([]);
    expect(await mailbox()).toMatchObject({
      ordersReadThrough: '{"INBOX":"3:5"}',
      ordersRefusedAt: null,
      ordersWaitUntil: null,
    });
    expect((await mailbox()).ordersCheckedAt).not.toBeNull();
  });

  it("then DMs once per check, about what moved", async () => {
    await rewind();
    const server = serve([
      ...firstRead(),
      {
        uid: 6,
        raw: targetDelivered({
          order: ORDERS.shipped,
          messageId: "<d1@oe.target.com>",
          date: at(-30),
        }),
      },
      {
        uid: 7,
        raw: pokemonCenterShipped({
          order: ORDERS.pokemon,
          tracking: "1Z999AA10123456784",
          messageId: "<pk2@em.pokemon.com>",
          date: at(-20),
        }),
      },
      {
        uid: 8,
        raw: targetDelayed({
          order: ORDERS.delayed,
          newDate: "Thu, Dec 17",
          messageId: "<late2@oe.target.com>",
          date: at(-10),
        }),
      },
    ]);
    expect(await checkMemberOrders(MEMBER, { mode: "manual" })).toMatchObject({
      ok: true,
      updated: 3,
      told: true,
    });
    // From where the last read stopped.
    expect(server.commands()).toContainEqual(
      expect.stringMatching(/^r\d UID SEARCH UID 6:\* SINCE /),
    );

    expect(await order("shipped")).toMatchObject({
      step: "DELIVERED",
      trackingNumber: "770000002301",
    });
    expect(await order("pokemon")).toMatchObject({
      step: "SHIPPED",
      trackingNumber: "1Z999AA10123456784",
    });
    expect(await order("delayed")).toMatchObject({
      step: "ORDERED",
      latestKind: "delayed",
      estimate: "Arrives Thu, Dec 17",
    });

    const sent = await dms();
    expect(sent.map((dm) => [dm.kind, dm.entityId, dm.status])).toEqual([
      ["order_updates", MEMBER, "SKIPPED"],
    ]);
    const text = sent[0].content;
    expect(text).toContain("**Updates on 3 of your orders**");
    expect(text).toContain(
      "**Shipped**\n- **Mega Evolution Booster Display** — Pokémon Center, mara - 1 · [UPS 1Z999AA10123456784](<https://www.ups.com/track?tracknum=1Z999AA10123456784>)",
    );
    expect(text).toContain(
      "**Delivered**\n- 2 × **Prismatic Evolutions Elite Trainer Box** — Target, mara - 1",
    );
    expect(text).toContain(
      "**Running late**\n- **Destined Rivals Booster Bundle** — Target, mara - 1 · Arrives Thu, Dec 17",
    );
    expect(text).toMatch(
      /All your orders, and the switch to stop these: <https?:\/\/[^>]+\/dashboard#orders>$/,
    );
  });

  it("uses an email once, never moves an order back, and keeps quiet about cancellations and old news", async () => {
    await rewind();
    const server = serve([
      ...firstRead(),
      // The shipping email again, in a later UID (a copy moved back from spam): not even downloaded.
      {
        uid: 9,
        raw: pokemonCenterShipped({
          order: ORDERS.pokemon,
          tracking: "1Z999AA10123456784",
          messageId: "<pk2@em.pokemon.com>",
          date: at(-20),
        }),
      },
      // An order confirmation read late: the shipped order stays shipped.
      {
        uid: 10,
        raw: pokemonCenterPlaced({
          order: ORDERS.pokemon,
          messageId: "<pk1-copy@em.pokemon.com>",
          date: at(-60 * 40),
        }),
      },
      {
        uid: 11,
        raw: targetCancelled({
          order: ORDERS.delayed,
          messageId: "<x2@oe.target.com>",
          date: at(-5),
        }),
      },
      // Shipped a week ago: true, but not news.
      {
        uid: 12,
        raw: targetShipping({
          order: ORDERS.late,
          tracking: "770000002303",
          messageId: "<s3@oe.target.com>",
          date: at(-60 * 24 * 7),
        }),
      },
      // About the order that's been delivered: it isn't followed any more, so this isn't downloaded.
      {
        uid: 13,
        raw: targetDelivered({
          order: ORDERS.shipped,
          messageId: "<d1-again@oe.target.com>",
          date: at(-3),
        }),
      },
    ]);
    expect(await checkMemberOrders(MEMBER, { mode: "manual" })).toMatchObject({
      ok: true,
      updated: 3,
      told: false,
    });
    expect(downloaded(server)).toEqual([10, 11, 12]);
    expect(await order("pokemon")).toMatchObject({ step: "SHIPPED", latestKind: "shipped" });
    expect(
      await prisma.checkoutOrderEmail.count({ where: { checkoutId: checkouts.pokemon } }),
    ).toBe(3);
    expect(await order("delayed")).toMatchObject({ step: "CANCELLED", latestKind: "cancelled" });
    expect(await order("late")).toMatchObject({ step: "SHIPPED" });
    expect(await order("shipped")).toMatchObject({ step: "DELIVERED" });
    expect(await dms()).toHaveLength(1);
  });

  it("shows each order where it is on the dashboard, and the bar what's in its way", async () => {
    const { recentCheckouts } = await getMemberDashboard(MEMBER);
    const status = (key: string) => recentCheckouts.find((c) => c.id === checkouts[key])?.order;
    expect(status("shipped")).toMatchObject({
      tone: "good",
      label: "Delivered",
      tracking: { text: "FedEx ···2301" },
    });
    expect(status("pokemon")).toEqual({
      tone: "brand",
      label: "Shipped",
      detail: null,
      tracking: {
        text: "UPS ···6784",
        title: "UPS 1Z999AA10123456784",
        href: "https://www.ups.com/track?tracknum=1Z999AA10123456784",
      },
    });
    expect(status("delayed")).toMatchObject({ tone: "neutral", label: "Cancelled" });
    expect(status("late")).toMatchObject({
      label: "Shipped",
      tracking: { href: "https://www.fedex.com/fedextrack/?trknbr=770000002303" },
    });
    expect(status("walmart")).toBeNull();

    // A second Pokémon Center login with no app password: its orders can't be followed.
    await prisma.vaultAccount.create({
      data: {
        siteKey: "pokemon-center",
        email: "orders-spec-other@icloud.com",
        discordUserId: MEMBER,
        assigneeId: RUNNER,
      },
    });
    const bar = await getOrderTracking(MEMBER);
    expect(bar).toMatchObject({
      on: true,
      // The Pokémon Center order and the one shipped a week ago are still on their way.
      following: 2,
      refused: [],
      waiting: [],
      uncovered: [{ label: "Pokémon Center", count: 1 }],
      relevant: true,
    });
    expect(bar.lastCheckedAt).not.toBeNull();
    await prisma.vaultAccount.deleteMany({ where: { email: "orders-spec-other@icloud.com" } });
  });

  it("doesn't try a refused password again until a new one works", async () => {
    await rewind();
    const refusing = serve([], { login: "no" });
    expect(await checkMemberOrders(MEMBER, { mode: "manual" })).toEqual({
      ok: false,
      kind: "trouble",
      error: "None of your order mailboxes could be read just now.",
      trouble: [
        {
          email: MAILBOX,
          reason: "its app password was refused — save a new one on your Profiles page",
        },
      ],
    });
    expect(refusing.commands()).toEqual(['r1 LOGIN "orders-spec@gmail.com" ***']);
    // Where the member manages it, as its Test button would record it.
    const refused = await mailbox();
    expect(refused).toMatchObject({
      verifiedAt: null,
      lastError: "[AUTHENTICATIONFAILED] Invalid credentials (Failure)",
    });
    expect(refused.ordersRefusedAt).not.toBeNull();
    expect(refused.lastCheckedAt).not.toBeNull();
    expect((await getOrderTracking(MEMBER)).refused).toEqual([MAILBOX]);

    // Not by Check for updates, nor by the tick -- even hours on, with the server taking it now.
    const later = serve([]);
    await rewind(4);
    expect(await checkMemberOrders(MEMBER, { mode: "manual" })).toMatchObject({
      ok: false,
      kind: "trouble",
    });
    await sweepMemberOrders(10_000);
    expect(later.commands().filter((command) => command.includes(MAILBOX))).toEqual([]);

    // A new password, saved (or a Test that passes -- imap-test.test.ts): read again.
    await prisma.emailCredential.update({
      where: { email: MAILBOX },
      data: { ordersRefusedAt: null, verifiedAt: null, lastError: null, lastCheckedAt: null },
    });
    await rewind();
    expect(await checkMemberOrders(MEMBER, { mode: "manual" })).toMatchObject({
      ok: true,
      trouble: [],
    });
    expect(later.commands()).toContain('r1 LOGIN "orders-spec@gmail.com" ***');
  });

  it("leaves a mailbox alone for six hours when its server asks us to slow down, without blaming the password", async () => {
    await rewind();
    serve([], { login: "busy" });
    expect(await checkMemberOrders(MEMBER, { mode: "manual" })).toMatchObject({
      ok: false,
      trouble: [
        {
          email: MAILBOX,
          reason: "its mail server asked us to slow down — it's left alone for a few hours",
        },
      ],
    });
    const slowed = await mailbox();
    expect(slowed).toMatchObject({ ordersRefusedAt: null, lastError: null });
    expect(slowed.ordersWaitUntil!.getTime()).toBeGreaterThan(Date.now() + 5.9 * 3_600_000);

    const after = serve([]);
    await rewind(4);
    expect(await checkMemberOrders(MEMBER, { mode: "manual" })).toMatchObject({
      ok: false,
      kind: "trouble",
    });
    expect(after.commands()).toEqual([]);
    const sixHoursOn = new Date(Date.now() + 6.1 * 3_600_000);
    expect(await checkMemberOrders(MEMBER, { mode: "manual", now: sixHoursOn })).toMatchObject({
      ok: true,
      trouble: [],
    });
    expect(after.commands()).toContain('r1 LOGIN "orders-spec@gmail.com" ***');
    expect((await mailbox()).ordersWaitUntil).toBeNull();
  });

  it("reads on the tick every three hours -- not within half an hour of a checkout, and not once switched off", async () => {
    const logins = (server: ReturnType<typeof fakeImap>) =>
      server.commands().filter((command) => command.includes(MAILBOX));

    await rewind(4);
    let server = serve([]);
    await sweepMemberOrders(10_000);
    expect(logins(server)).toHaveLength(1);

    // Read a moment ago: not again for three hours.
    server = serve([]);
    await sweepMemberOrders(10_000);
    await rewind(2);
    await sweepMemberOrders(10_000);
    expect(logins(server)).toEqual([]);

    // A checkout ten minutes ago: their bots may be reading codes from the same mailbox.
    await rewind(4);
    await checkout("just-now", "Target", "102003900002377", 10 / 1440, "Twilight Masquerade ETB");
    await sweepMemberOrders(10_000);
    expect(logins(server)).toEqual([]);
    await prisma.checkout.delete({ where: { id: checkouts["just-now"] } });

    // Switched off: nothing read, and what it found is deleted.
    expect(await setOrderTracking({ on: false })).toEqual({
      ok: true,
      message:
        "Order tracking is off: your order emails aren't read for it, and what it found is deleted.",
    });
    expect(
      await prisma.checkoutOrder.count({ where: { checkoutId: { in: Object.values(checkouts) } } }),
    ).toBe(0);
    expect((await mailbox()).ordersReadThrough).toBeNull();
    await sweepMemberOrders(10_000);
    expect(logins(server)).toEqual([]);
    expect(await checkMyOrders()).toEqual({
      ok: false,
      error: "Order tracking is switched off. Switch it on first.",
    });
    expect(await getOrderTracking(MEMBER)).toMatchObject({ on: false });
    expect(await setOrderTracking({ on: "yes" })).toMatchObject({ ok: false });

    // On again: read afresh, quietly.
    expect(await setOrderTracking({ on: true })).toMatchObject({ ok: true });
    const before = (await dms()).length;
    server = serve(firstRead());
    await sweepMemberOrders(10_000);
    expect(logins(server)).toHaveLength(1);
    expect(await order("shipped")).toMatchObject({ step: "SHIPPED" });
    expect(await dms()).toHaveLength(before);
  });

  it("lets the member check for updates once every five minutes", async () => {
    await prisma.discordMember.update({
      where: { discordUserId: MEMBER },
      data: { ordersRefreshedAt: null },
    });
    await rewind();
    serve([]);
    expect(await checkMyOrders()).toEqual({
      ok: true,
      message: "Read your order emails — nothing new.",
    });
    expect(await checkMyOrders()).toEqual({
      ok: false,
      error: "Just checked. Try again in 5 minutes.",
    });
  });
});
