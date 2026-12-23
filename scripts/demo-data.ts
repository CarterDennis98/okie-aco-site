/**
 * Demo data for looking at Generation Services and the Marketplace on localhost: seven made-up
 * members (Juniper, Rook, Marlowe, Sable, Tarn, Wren, Ossie), generation requests in every
 * status, listings on the market and in the archive, and claims at every step -- several of
 * them yours, so your own Services, Profiles and Marketplace pages have something on them.
 *
 *   npx tsx --conditions=react-server scripts/demo-data.ts            add it (replacing the last lot)
 *   npx tsx --conditions=react-server scripts/demo-data.ts --remove   take it all out
 *
 * Whose pages it fills: the first of ADMIN_DISCORD_IDS, or `--as <discordUserId>`.
 *
 * LOCAL ONLY. It refuses any database but the docker one, by port and user as well as host: the
 * Cloud SQL proxy to production listens on 127.0.0.1 too (port 5433, user okie_app).
 *
 * It writes straight to the database, so nothing posts to a webhook and nobody is DMed; the DM
 * log rows are made up to look sent. Times are relative to when it runs -- run it again to put
 * the deadlines back in the future. Every row it writes has an id starting "de300000-" (members
 * 99990000000000200x, away from the tests' ranges), which is how --remove finds them, along with
 * anything done to them on localhost since. Cards are the processors' published test numbers;
 * names, addresses and handles are made up.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client";
import { SERVICES_ROLE, TEAM_ROLE } from "../src/lib/auth/staff";
import { cancelledDm, claimedDm, completedDm, deliveredSummary } from "../src/lib/services/messages";
import { DEFAULT_PRICES, quote, type GenSpecialRule } from "../src/lib/services/pricing";
import { paymentLine, type StaffHandle } from "../src/lib/staff/payment";
import { sealCard } from "../src/lib/vault/card-secrets";
import { encrypt } from "../src/lib/vault/crypto";

// ---------------------------------------------------------------------------------------------
// Local only

const url = process.env.DATABASE_URL ?? "";
const db = (() => {
  try {
    const u = new URL(url);
    return { host: u.hostname, port: u.port || "5432", user: decodeURIComponent(u.username), name: u.pathname.slice(1) };
  } catch {
    return null;
  }
})();
if (!db || !["localhost", "127.0.0.1", "[::1]"].includes(db.host) || db.port !== "5432" || db.user === "okie_app") {
  console.error(`Refusing to run: DATABASE_URL is ${db ? `${db.user}@${db.host}:${db.port}/${db.name}` : "unparseable"}.`);
  console.error("Demo data goes in the local docker database only (port 5432). 127.0.0.1:5433 is the Cloud SQL proxy to PRODUCTION.");
  process.exit(1);
}

// Pinned to UTC like src/db/client.ts: Prisma sends naive UTC times, and a local Postgres set to
// America/Chicago would otherwise store every one of them six hours late.
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, options: "-c timezone=UTC" }) });

const REMOVE = process.argv.includes("--remove");
const asFlag = process.argv.indexOf("--as");
const YOU = (asFlag > -1 ? process.argv[asFlag + 1] : process.env.ADMIN_DISCORD_IDS?.split(",")[0])?.trim() ?? "";
const SITE = (process.env.AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");

// ---------------------------------------------------------------------------------------------
// Ids: every one starts "de300000-", so --remove takes out exactly this script's rows. Valid
// UUIDs, since the request and claim pages 404 anything else.

const PREFIX = "de300000-";
const TABLE = { special: 1, request: 2, listing: 3, listingBatch: 4, claim: 5, claimBatch: 6, event: 7, dm: 8, mailbox: 9 } as const;
const used = new Map<number, number>();
function demoId(table: number): string {
  const n = (used.get(table) ?? 0) + 1;
  used.set(table, n);
  return `${PREFIX}${table.toString(16).padStart(4, "0")}-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

// ---------------------------------------------------------------------------------------------
// The cast

const M = {
  juniper: "999900000000002001",
  rook: "999900000000002002",
  marlowe: "999900000000002003",
  sable: "999900000000002004",
  tarn: "999900000000002005",
  wren: "999900000000002006",
  ossie: "999900000000002007",
} as const;
const DEMO_MEMBERS: string[] = Object.values(M);

const MEMBERS: { id: string; username: string; name: string; roles: string[] }[] = [
  { id: M.juniper, username: "juniper.wav", name: "Juniper", roles: [] },
  { id: M.rook, username: "rookflips", name: "Rook", roles: [TEAM_ROLE] },
  { id: M.marlowe, username: "marlowe_tcg", name: "Marlowe", roles: [TEAM_ROLE, SERVICES_ROLE] },
  { id: M.sable, username: "sable.cards", name: "Sable", roles: [] },
  { id: M.tarn, username: "tarnished", name: "Tarn", roles: [] },
  { id: M.wren, username: "wrengen", name: "Wren", roles: [SERVICES_ROLE] },
  { id: M.ossie, username: "ossie_r", name: "Ossie", roles: [] },
];

/** Where members pay the demo staff. */
const PAYMENTS: Record<string, { handles: StaffHandle[]; note: string | null }> = {
  [M.rook]: {
    handles: [
      { method: "paypal", value: "rook.demo@example.com" },
      { method: "venmo", value: "@rookflips-demo" },
    ],
    note: null,
  },
  [M.marlowe]: {
    handles: [
      { method: "venmo", value: "@marlowe-tcg-demo" },
      { method: "zelle", value: "marlowe.demo@example.com" },
    ],
    note: "Friends & family only",
  },
  [M.wren]: { handles: [{ method: "cashapp", value: "$wrengen-demo" }], note: "Put your Discord name in the note" },
};

type Checkout = {
  sourceKind: "profile" | "address_book";
  sourceLabel: string;
  email: string | null;
  firstName: string;
  lastName: string;
  phone: string | null;
  shipLine1: string;
  shipLine2?: string;
  shipCity: string;
  shipState: string;
  shipPostalCode: string;
  bill?: { firstName: string; lastName: string; line1: string; city: string; state: string; postalCode: string };
  card: { pan: string; cvv: string; brand: string; month: string; year: string };
};

/** What each buyer checks out with. 555-01xx numbers are the fictional ones. */
const CHECKOUT = {
  you: {
    sourceKind: "address_book",
    sourceLabel: "Home · Visa 4242",
    email: null,
    firstName: "Avery",
    lastName: "Quinn",
    phone: "9185550142",
    shipLine1: "1 Main St",
    shipLine2: "Apt 4",
    shipCity: "Tulsa",
    shipState: "OK",
    shipPostalCode: "74103",
    card: { pan: "4242424242424242", cvv: "123", brand: "Visa", month: "08", year: "2029" },
  },
  juniper: {
    sourceKind: "profile",
    sourceLabel: "Target · juniper - 3",
    email: "juniper.raffles@example.com",
    firstName: "Juniper",
    lastName: "Hale",
    phone: "4055550188",
    shipLine1: "210 Oak Ave",
    shipCity: "Norman",
    shipState: "OK",
    shipPostalCode: "73069",
    card: { pan: "5555555555554444", cvv: "321", brand: "MasterCard", month: "11", year: "2028" },
  },
  sable: {
    sourceKind: "address_book",
    sourceLabel: "Work · AmericanExpress 0005",
    email: null,
    firstName: "Sable",
    lastName: "Moreno",
    phone: "4055550163",
    shipLine1: "88 Cedar Ln",
    shipCity: "Edmond",
    shipState: "OK",
    shipPostalCode: "73013",
    bill: { firstName: "Sable", lastName: "Moreno", line1: "PO Box 210", city: "Edmond", state: "OK", postalCode: "73083" },
    card: { pan: "378282246310005", cvv: "1234", brand: "AmericanExpress", month: "03", year: "2030" },
  },
  tarn: {
    sourceKind: "profile",
    sourceLabel: "Target · tarn - 1",
    email: "tarn.drops@example.com",
    firstName: "Tarn",
    lastName: "Whitlock",
    phone: null,
    shipLine1: "4500 W Elm Pl",
    shipCity: "Broken Arrow",
    shipState: "OK",
    shipPostalCode: "74012",
    card: { pan: "4000056655665556", cvv: "456", brand: "Visa", month: "05", year: "2028" },
  },
  ossie: {
    sourceKind: "address_book",
    sourceLabel: "Home · Visa 1881",
    email: null,
    firstName: "Ossie",
    lastName: "Reyes",
    phone: "5805550119",
    shipLine1: "17 Birch Ct",
    shipCity: "Stillwater",
    shipState: "OK",
    shipPostalCode: "74074",
    card: { pan: "4012888888881881", cvv: "789", brand: "Visa", month: "12", year: "2027" },
  },
} satisfies Record<string, Checkout>;

// ---------------------------------------------------------------------------------------------
// Time and made-up values

const NOW = Date.now();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const at = (offset: number) => new Date(NOW + offset);
const atOrNull = (offset: number | undefined) => (offset === undefined ? null : at(offset));
const DAY_LABEL = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Chicago" });
/** "Tue, Dec 8", the way the order emails put a date. */
const dayLabel = (offset: number) => DAY_LABEL.format(at(offset));

/** A small seeded generator (mulberry32), so a rerun makes the same addresses. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const ADJECTIVES = ["amber", "brisk", "cosmic", "dusty", "frosty", "gentle", "hidden", "jolly", "lucky", "mellow", "misty", "noble", "plucky", "quiet", "rapid", "rustic", "silent", "sunny", "vivid", "witty"];
const NOUNS = ["badger", "canyon", "cobalt", "comet", "drift", "ember", "falcon", "fjord", "garnet", "harbor", "heron", "island", "kestrel", "lantern", "maple", "meadow", "otter", "pebble", "willow", "wren"];

/** Made-up Hide My Email addresses. */
function fakeHmes(count: number, seed: number): string[] {
  const random = seeded(seed);
  const pick = (words: readonly string[]) => words[Math.floor(random() * words.length)];
  const made = new Set<string>();
  while (made.size < count) {
    made.add(`${pick(ADJECTIVES)}.${pick(NOUNS)}.${Math.floor(random() * 1296).toString(36).padStart(2, "0")}@icloud.com`);
  }
  return [...made];
}

function fakePassword(random: () => number): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let password = "";
  for (let i = 0; i < 12; i++) password += chars[Math.floor(random() * chars.length)];
  return `${password}!${Math.floor(random() * 10)}`;
}

/** A member's own list, on a domain that takes no mail. */
const ownList = (base: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${base}.${String(i + 1).padStart(3, "0")}@example.com`);

/** An order email's line in a claim's history, as tracking.ts writes it. */
const fromEmail = (site: string, subject: string, ...rest: string[]) => [`${site}: “${subject}”`, ...rest].join(" · ");

// ---------------------------------------------------------------------------------------------
// Taking it out

async function removeDemo(): Promise<Record<string, number>> {
  const ours = { startsWith: PREFIX };
  const listings = await prisma.marketListing.findMany({
    where: { OR: [{ id: ours }, { sellerId: { in: DEMO_MEMBERS } }] },
    select: { id: true },
  });
  const listingIds = listings.map((l) => l.id);
  const claims = await prisma.marketClaim.findMany({
    where: { OR: [{ id: ours }, { listingId: { in: listingIds } }, { buyerId: { in: DEMO_MEMBERS } }] },
    select: { id: true },
  });
  const claimIds = claims.map((c) => c.id);
  const requests = await prisma.genRequest.findMany({
    where: { OR: [{ id: ours }, { discordUserId: { in: DEMO_MEMBERS } }] },
    select: { id: true },
  });
  const requestIds = requests.map((r) => r.id);

  const [dms, events, claimed, listed, asked, specials, payments, mailboxes, members] = await prisma.$transaction([
    prisma.discordDm.deleteMany({
      where: { OR: [{ id: ours }, { entityId: { in: [...claimIds, ...requestIds] } }, { recipientId: { in: DEMO_MEMBERS } }] },
    }),
    prisma.marketClaimEvent.deleteMany({ where: { claimId: { in: claimIds } } }),
    prisma.marketClaim.deleteMany({ where: { id: { in: claimIds } } }),
    prisma.marketListing.deleteMany({ where: { id: { in: listingIds } } }),
    prisma.genRequest.deleteMany({ where: { id: { in: requestIds } } }),
    prisma.genSpecial.deleteMany({ where: { id: ours } }),
    prisma.staffPayment.deleteMany({ where: { discordUserId: { in: DEMO_MEMBERS } } }),
    prisma.sellerMailbox.deleteMany({ where: { OR: [{ id: ours }, { sellerId: { in: DEMO_MEMBERS } }] } }),
    prisma.discordMember.deleteMany({ where: { discordUserId: { in: DEMO_MEMBERS } } }),
  ]);
  return {
    members: members.count,
    "generation requests": asked.count,
    specials: specials.count,
    listings: listed.count,
    claims: claimed.count,
    "claim events": events.count,
    "DM log rows": dms.count,
    "payment infos": payments.count,
    mailboxes: mailboxes.count,
  };
}

const counted = (counts: Record<string, number>) =>
  Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([what, n]) => `${n} ${what}`)
    .join(", ") || "nothing";

// ---------------------------------------------------------------------------------------------
// Generation services

const TARGET_LOGINS = { entity: "gen_request", field: "target_accounts" } as const;

type GenDef = {
  by: string;
  source: "HME" | "OWN";
  count: number;
  /** For OWN: the member's list is `<ownBase>.001@example.com` and on. */
  ownBase?: string;
  target: boolean;
  pkc: boolean;
  note?: string;
  created: number;
  status: "OPEN" | "CLAIMED" | "PAID" | "COMPLETED" | "CANCELLED";
  claimer?: string;
  claimed?: number;
  paid?: number;
  completed?: number;
  cancelled?: number;
  cancelledBy?: string;
  reason?: string;
  /** HMEs handed back so far, on a request still being worked. */
  partialHmes?: number;
  claimDm?: "SENT" | "DMS_CLOSED";
};

async function seedServices(you: string, nameOf: Map<string, string>): Promise<{ requests: number; numbers: number[] }> {
  const specials: GenSpecialRule[] = [
    { id: demoId(TABLE.special), name: "HME + Target bundle", requiresHme: true, requiresTarget: true, requiresPkc: false, minEmails: 100, kind: "PERCENT_OFF", value: 15, active: true },
    { id: demoId(TABLE.special), name: "The full set", requiresHme: true, requiresTarget: true, requiresPkc: true, minEmails: 250, kind: "PERCENT_OFF", value: 20, active: true },
    { id: demoId(TABLE.special), name: "$20 off 500+ HMEs", requiresHme: true, requiresTarget: false, requiresPkc: false, minEmails: 500, kind: "AMOUNT_OFF", value: 2000, active: true },
    { id: demoId(TABLE.special), name: "Black Friday: 30% off HMEs", requiresHme: true, requiresTarget: false, requiresPkc: false, minEmails: 50, kind: "PERCENT_OFF", value: 30, active: false },
  ];
  await prisma.genSpecial.createMany({
    data: specials.map((s) => ({ ...s, createdBy: M.marlowe, createdAt: at(-14 * DAY), updatedAt: at(-14 * DAY) })),
  });
  const offered = specials.filter((s) => s.active);

  // Oldest first, so the numbers run in order.
  const defs: GenDef[] = [
    { by: M.tarn, source: "HME", count: 150, target: true, pkc: false, note: "For this weekend's restock raffles", created: -3 * DAY, status: "COMPLETED", claimer: you, claimed: -3 * DAY + 20 * MIN, paid: -3 * DAY + HOUR, completed: -2 * DAY },
    { by: you, source: "HME", count: 200, target: false, pkc: false, created: -3 * DAY + 2 * HOUR, status: "COMPLETED", claimer: M.marlowe, claimed: -3 * DAY + 3 * HOUR, paid: -3 * DAY + 4 * HOUR, completed: -DAY },
    { by: M.sable, source: "OWN", count: 25, ownBase: "sable.cards", target: false, pkc: true, created: -2 * DAY, status: "CANCELLED", cancelled: -2 * DAY + 5 * HOUR, cancelledBy: M.wren, reason: "Same list as your other request, so we'll do them together there" },
    { by: M.ossie, source: "HME", count: 50, target: false, pkc: false, created: -DAY, status: "CANCELLED", cancelled: -DAY + 30 * MIN, cancelledBy: M.ossie },
    { by: M.juniper, source: "HME", count: 250, target: true, pkc: true, created: -22 * HOUR, status: "PAID", claimer: M.marlowe, claimed: -20 * HOUR, paid: -18 * HOUR },
    { by: M.ossie, source: "HME", count: 300, target: false, pkc: true, created: -20 * HOUR, status: "PAID", claimer: you, claimed: -19 * HOUR, paid: -17 * HOUR, partialHmes: 120 },
    { by: you, source: "OWN", count: 40, ownBase: "okie.demo", target: true, pkc: false, note: "All forward to one inbox", created: -6 * HOUR, status: "CLAIMED", claimer: M.wren, claimed: -HOUR },
    { by: M.sable, source: "HME", count: 100, target: false, pkc: false, created: -5 * HOUR, status: "CLAIMED", claimer: you, claimed: -40 * MIN, claimDm: "DMS_CLOSED" },
    { by: M.tarn, source: "OWN", count: 120, ownBase: "tarn.drops", target: true, pkc: true, note: "Gmail dot-trick list, all forward to my main", created: -3 * HOUR, status: "OPEN" },
    { by: M.juniper, source: "HME", count: 500, target: true, pkc: false, note: "Before Friday's raffle if you can", created: -2 * HOUR, status: "OPEN" },
    { by: you, source: "HME", count: 750, target: true, pkc: true, created: -20 * MIN, status: "OPEN" },
  ];

  const random = seeded(42);
  const numbers: number[] = [];
  let hmeSeed = 100;
  for (const d of defs) {
    const id = demoId(TABLE.request);
    const priced = quote({ source: d.source, emailCount: d.count, target: d.target, pkc: d.pkc }, DEFAULT_PRICES, offered);
    const own = d.source === "OWN" ? ownList(d.ownBase ?? "member", d.count) : null;
    const hmeCount = d.source === "HME" ? (d.status === "COMPLETED" ? d.count : (d.partialHmes ?? 0)) : 0;
    const hmes = hmeCount > 0 ? fakeHmes(hmeCount, hmeSeed++) : [];
    const logins =
      d.status === "COMPLETED" && d.target ? (own ?? hmes).map((email) => `${email}:${fakePassword(random)}`) : [];
    const pkcDone = d.status === "COMPLETED" && d.pkc;
    const touched = Math.max(d.created, d.claimed ?? -Infinity, d.paid ?? -Infinity, d.completed ?? -Infinity, d.cancelled ?? -Infinity);

    const row = await prisma.genRequest.create({
      data: {
        id,
        discordUserId: d.by,
        emailSource: d.source,
        emailCount: d.count,
        ownEmails: own ? own.join("\n") : null,
        wantsTarget: d.target,
        wantsPkc: d.pkc,
        note: d.note ?? null,
        hmeUnitCents: DEFAULT_PRICES.hmeCents,
        targetUnitCents: DEFAULT_PRICES.targetCents,
        pkcUnitCents: DEFAULT_PRICES.pkcCents,
        subtotalCents: priced.subtotalCents,
        discountCents: priced.special?.discountCents ?? 0,
        totalCents: priced.totalCents,
        specialName: priced.special?.name ?? null,
        status: d.status,
        claimedBy: d.claimer ?? null,
        claimedAt: atOrNull(d.claimed),
        paidAt: atOrNull(d.paid),
        paidMarkedBy: d.paid === undefined ? null : (d.claimer ?? null),
        completedAt: atOrNull(d.completed),
        cancelledAt: atOrNull(d.cancelled),
        cancelledBy: d.cancelledBy ?? null,
        cancelReason: d.reason ?? null,
        hmeEmails: hmes.length ? hmes.join("\n") : null,
        hmeDelivered: hmes.length,
        targetAccountsEnc: logins.length ? encrypt(logins.join("\n"), TARGET_LOGINS) : null,
        targetDelivered: logins.length,
        pkcDoneAt: pkcDone ? atOrNull(d.completed) : null,
        createdAt: at(d.created),
        updatedAt: at(touched),
      },
      select: { number: true },
    });
    numbers.push(row.number);

    // The DM log the request page shows, as if the bot had sent each.
    const link = `${SITE}/dashboard/services/${id}`;
    const dms: Prisma.DiscordDmCreateManyInput[] = [];
    const logDm = (kind: string, offset: number, content: string, status: "SENT" | "DMS_CLOSED" = "SENT") =>
      dms.push({
        id: demoId(TABLE.dm),
        recipientId: d.by,
        kind,
        entityId: id,
        content,
        status,
        createdAt: at(offset),
        sentAt: status === "SENT" ? at(offset) : null,
      });
    if (d.claimer && d.claimed !== undefined) {
      const pay = PAYMENTS[d.claimer];
      logDm(
        "gen_claimed",
        d.claimed,
        claimedDm({
          kind: "SERVICES",
          number: row.number,
          claimerName: nameOf.get(d.claimer) ?? d.claimer,
          claimerId: d.claimer,
          totalCents: priced.totalCents,
          paymentLine: pay ? paymentLine(pay) : "(your payment info)",
          paymentNote: pay?.note ?? null,
          url: link,
        }),
        d.claimDm,
      );
    }
    if (d.status === "COMPLETED" && d.claimer && d.completed !== undefined) {
      logDm(
        "gen_completed",
        d.completed,
        completedDm({
          kind: "SERVICES",
          number: row.number,
          delivered: deliveredSummary({
            hmeDelivered: hmes.length,
            targetDelivered: logins.length,
            pkcDone,
            emailCount: d.count,
            bandaiLogins: 0,
            bandaiEmails: 0,
          }),
          claimerId: d.claimer,
          url: link,
        }),
      );
    }
    if (d.status === "CANCELLED" && d.cancelledBy && d.cancelledBy !== d.by && d.cancelled !== undefined) {
      logDm(
        "gen_cancelled",
        d.cancelled,
        cancelledDm({
          kind: "SERVICES",
          number: row.number,
          byName: nameOf.get(d.cancelledBy) ?? d.cancelledBy,
          byId: d.cancelledBy,
          reason: d.reason ?? null,
          url: link,
        }),
      );
    }
    if (dms.length) await prisma.discordDm.createMany({ data: dms });
  }
  return { requests: defs.length, numbers };
}

// ---------------------------------------------------------------------------------------------
// Marketplace

type Product = { siteKey: string; name: string; setName: string | null; sku: string | null; url: string | null; imageUrl: string | null; priceCents: number };

type ListingDef = {
  seller: string;
  product: Product;
  qty: number;
  fee: number;
  count?: number;
  created: number;
  deadline: number;
  note?: string;
  withdrawn?: boolean;
};

type Step = { kind: string; at: number; source: "buyer" | "seller" | "email" | "system"; detail?: string };

type ClaimDef = {
  listings: string[];
  buyer: string;
  checkout: Checkout;
  created: number;
  feePaid?: number;
  status: "CLAIMED" | "ORDERED" | "SHIPPED" | "DELIVERED" | "CANCELLED";
  ordered?: number;
  shipped?: number;
  delivered?: number;
  cancelled?: number;
  reason?: string;
  /** A released claim's listing goes back on the market. */
  relist?: boolean;
  orderNumber?: string;
  orderTotal?: number;
  carrier?: string;
  tracking?: string;
  trackingUrl?: string;
  preorder?: boolean;
  estimate?: string;
  checkNote?: string;
  lastChecked?: number;
  /** After "claimed" and "fee_paid", which come from the fields above. */
  steps?: Step[];
};

async function seedMarketplace(you: string) {
  // Target products from the local SKU list, for their real names, links and pictures.
  const SKUS = ["1010892076", "1011407490", "1010892068", "1010892074", "1012422107", "1010892067", "1010892071"];
  const known = new Map<string, Product>();
  for (const p of await prisma.dropProduct.findMany({
    where: { siteKey: "target", sku: { in: SKUS } },
    orderBy: { createdAt: "desc" },
    select: { siteKey: true, name: true, setName: true, sku: true, url: true, imageUrl: true, priceCents: true },
  })) {
    if (!known.has(p.sku)) known.set(p.sku, { ...p, priceCents: p.priceCents ?? 0 });
  }
  const target = (sku: string, name: string, priceCents: number): Product => {
    const p = known.get(sku);
    return {
      siteKey: "target",
      name: p?.name ?? name,
      setName: p?.setName ?? null,
      sku,
      url: p?.url ?? `https://www.target.com/p/-/A-${sku}`,
      imageUrl: p?.imageUrl ?? null,
      priceCents: p?.priceCents || priceCents,
    };
  };
  const etb = target("1010892076", "Elite Trainer Box", 6999);
  const bundle = target("1011407490", "Booster Bundle", 3199);
  const sylveon = target("1010892068", "Sylveon ex Box", 2999);
  const binder = target("1010892074", "Binder Collection", 3999);
  const tin = target("1012422107", "Mini Tin", 1299);
  const poster = target("1010892067", "Poster Collection", 1999);
  const umbreon = target("1010892071", "Battle Deck - Umbreon ex", 2499);
  const pcEtb: Product = { siteKey: "pokemon-center", name: "Elite Trainer Box (Pokémon Center exclusive)", setName: null, sku: null, url: null, imageUrl: null, priceCents: 5999 };
  const upc: Product = { siteKey: "pokemon-center", name: "Ultra-Premium Collection", setName: null, sku: null, url: null, imageUrl: null, priceCents: 11999 };

  const winningAccounts = fakeHmes(40, 7);
  const listingRows: Prisma.MarketListingCreateManyInput[] = [];
  const list = (def: ListingDef): string[] => {
    const batchId = demoId(TABLE.listingBatch);
    return Array.from({ length: def.count ?? 1 }, () => {
      const id = demoId(TABLE.listing);
      listingRows.push({
        id,
        sellerId: def.seller,
        siteKey: def.product.siteKey,
        name: def.product.name,
        setName: def.product.setName,
        sku: def.product.sku,
        url: def.product.url,
        imageUrl: def.product.imageUrl,
        qty: def.qty,
        priceCents: def.product.priceCents,
        feeCents: def.fee,
        deadline: at(def.deadline),
        note: def.note ?? null,
        accountEmail: winningAccounts.pop() ?? null,
        batchId,
        status: def.withdrawn ? "WITHDRAWN" : "ACTIVE",
        createdAt: at(def.created),
        updatedAt: at(def.created),
      });
      return id;
    });
  };

  const R = M.rook;
  const MA = M.marlowe;
  // On the market.
  const etbs = list({ seller: R, product: etb, qty: 2, fee: 3000, count: 6, created: -3 * HOUR, deadline: 2 * DAY, note: "Ships straight to you from Target. Pay the fee and I check out right away." });
  list({ seller: R, product: bundle, qty: 2, fee: 1200, created: -20 * HOUR, deadline: 50 * MIN });
  list({ seller: MA, product: pcEtb, qty: 1, fee: 3500, count: 3, created: -2 * HOUR, deadline: 20 * HOUR, note: "Invites last 72 hours. I check out within an hour of payment." });
  list({ seller: MA, product: sylveon, qty: 2, fee: 1500, count: 2, created: -HOUR, deadline: 5 * HOUR });
  const binders = list({ seller: you, product: binder, qty: 2, fee: 1000, count: 4, created: -6 * HOUR, deadline: DAY });
  list({ seller: you, product: upc, qty: 1, fee: 4500, created: -30 * MIN, deadline: 3 * DAY, note: "Pokémon Center invite. I check out the morning it drops." });
  list({ seller: R, product: tin, qty: 2, fee: 500, count: 2, created: -4 * HOUR, deadline: 8 * HOUR });
  // The archive: closed unclaimed, and taken down.
  list({ seller: R, product: poster, qty: 1, fee: 500, count: 2, created: -3 * DAY, deadline: -DAY });
  list({ seller: MA, product: umbreon, qty: 2, fee: 800, created: -2 * DAY, deadline: DAY, withdrawn: true });
  // Older wins, claimed before they closed.
  const [yourEtb] = list({ seller: you, product: etb, qty: 2, fee: 2800, created: -5 * DAY, deadline: -4 * DAY });
  const [preorderEtb] = list({ seller: MA, product: etb, qty: 2, fee: 3000, created: -6 * DAY, deadline: -5 * DAY });
  const [shippedBox] = list({ seller: R, product: sylveon, qty: 2, fee: 1500, created: -4 * DAY, deadline: -3 * DAY });
  const [deliveredPc] = list({ seller: MA, product: pcEtb, qty: 1, fee: 3500, created: -9 * DAY, deadline: -8 * DAY });
  const [cancelledBundle] = list({ seller: R, product: bundle, qty: 2, fee: 1200, created: -7 * DAY, deadline: -6 * DAY });
  const [declinedTin] = list({ seller: R, product: tin, qty: 2, fee: 500, created: -8 * DAY, deadline: -7 * DAY });

  const claimRows: Prisma.MarketClaimCreateManyInput[] = [];
  const eventRows: Prisma.MarketClaimEventCreateManyInput[] = [];
  let emailN = 0;
  const claim = (def: ClaimDef) => {
    const batchId = demoId(TABLE.claimBatch);
    const c = def.checkout;
    const steps: Step[] = [
      { kind: "claimed", at: def.created, source: "buyer", detail: c.sourceLabel },
      ...(def.feePaid === undefined ? [] : [{ kind: "fee_paid", at: def.feePaid, source: "seller" as const }]),
      ...(def.steps ?? []),
    ];
    // The card stays only while the claim waits to be ordered; ordering or cancelling erases it.
    const cardKept = def.status === "CLAIMED";
    const erased = def.ordered ?? def.cancelled;
    for (const listingId of def.listings) {
      const listing = listingRows.find((l) => l.id === listingId);
      if (!listing) throw new Error(`No listing ${listingId}.`);
      const id = demoId(TABLE.claim);
      claimRows.push({
        id,
        listingId,
        buyerId: def.buyer,
        batchId,
        feeCents: listing.feeCents,
        feePaidAt: atOrNull(def.feePaid),
        feePaidMarkedBy: def.feePaid === undefined ? null : listing.sellerId,
        sourceKind: c.sourceKind,
        sourceLabel: c.sourceLabel,
        email: c.email,
        firstName: c.firstName,
        lastName: c.lastName,
        phone: c.phone,
        shipLine1: c.shipLine1,
        shipLine2: c.shipLine2 ?? null,
        shipCity: c.shipCity,
        shipState: c.shipState,
        shipPostalCode: c.shipPostalCode,
        shipCountry: "US",
        sameBillingAndShipping: !c.bill,
        billFirstName: c.bill?.firstName ?? null,
        billLastName: c.bill?.lastName ?? null,
        billLine1: c.bill?.line1 ?? null,
        billCity: c.bill?.city ?? null,
        billState: c.bill?.state ?? null,
        billPostalCode: c.bill?.postalCode ?? null,
        billCountry: c.bill ? "US" : null,
        cardBrand: c.card.brand,
        cardLast4: c.card.pan.slice(-4),
        cardExpMonth: c.card.month,
        cardExpYear: c.card.year,
        ...(cardKept ? sealCard(c.card.pan, c.card.cvv, "market_claim") : { cardNumberEnc: null, cardCvvEnc: null }),
        cardErasedAt: cardKept ? null : atOrNull(erased),
        status: def.status,
        orderNumber: def.orderNumber ?? null,
        orderTotalCents: def.orderTotal ?? null,
        orderedAt: atOrNull(def.ordered),
        shippedAt: atOrNull(def.shipped),
        deliveredAt: atOrNull(def.delivered),
        cancelledAt: atOrNull(def.cancelled),
        cancelReason: def.reason ?? null,
        carrier: def.carrier ?? null,
        trackingNumber: def.tracking ?? null,
        trackingUrl: def.trackingUrl ?? null,
        preorder: def.preorder ?? false,
        estimate: def.estimate ?? null,
        lastCheckedAt: atOrNull(def.lastChecked),
        checkNote: def.checkNote ?? null,
        createdAt: at(def.created),
        updatedAt: at(Math.max(...steps.map((s) => s.at))),
      });
      for (const step of steps) {
        eventRows.push({
          id: demoId(TABLE.event),
          claimId: id,
          at: at(step.at),
          kind: step.kind,
          detail: step.detail ?? null,
          source: step.source,
          emailMessageId: step.source === "email" ? `<demo-${++emailN}@mail.okie.test>` : null,
          createdAt: at(step.at),
        });
      }
      listing.status = def.status !== "CANCELLED" ? "CLAIMED" : def.relist ? "ACTIVE" : "WITHDRAWN";
    }
  };

  // Yours, as the buyer: one of every step.
  claim({ listings: etbs.slice(0, 2), buyer: you, checkout: CHECKOUT.you, created: -2 * HOUR, status: "CLAIMED" });
  claim({
    listings: [preorderEtb],
    buyer: you,
    checkout: CHECKOUT.you,
    created: -6 * DAY + HOUR,
    feePaid: -6 * DAY + 2 * HOUR,
    status: "ORDERED",
    ordered: -6 * DAY + 3 * HOUR,
    orderNumber: "102003900000123",
    orderTotal: 10823,
    preorder: true,
    estimate: `Releases ${dayLabel(15 * DAY)}`,
    lastChecked: -40 * MIN,
    steps: [
      {
        kind: "preordered",
        at: -6 * DAY + 3 * HOUR,
        source: "email",
        detail: fromEmail("Target", "Thanks for shopping with us! Here's your order #:102003900000123.", "order 102003900000123", `Arrives ${dayLabel(11 * DAY)} – ${dayLabel(14 * DAY)}`),
      },
      {
        kind: "release_moved",
        at: -DAY,
        source: "email",
        detail: fromEmail("Target", "Your preorder has a new release date. Order #102003900000123.", "order 102003900000123", `Releases ${dayLabel(15 * DAY)}`),
      },
    ],
  });
  claim({
    listings: [shippedBox],
    buyer: you,
    checkout: CHECKOUT.you,
    created: -4 * DAY + HOUR,
    feePaid: -4 * DAY + 2 * HOUR,
    status: "SHIPPED",
    ordered: -4 * DAY + 3 * HOUR,
    shipped: -6 * HOUR,
    orderNumber: "102003900000456",
    orderTotal: 17318,
    carrier: "UPS",
    tracking: "1Z999AA10123456784",
    trackingUrl: "https://www.ups.com/track?loc=en_US&tracknum=1Z999AA10123456784",
    estimate: `Arrives ${dayLabel(2 * DAY)}`,
    lastChecked: -40 * MIN,
    steps: [
      { kind: "ordered", at: -4 * DAY + 3 * HOUR, source: "seller", detail: "order 102003900000456" },
      {
        kind: "shipped",
        at: -6 * HOUR,
        source: "email",
        detail: fromEmail("Target", "Get ready for something special! Items from order #102003900000456are about to ship.", "order 102003900000456", "UPS 1Z999AA10123456784", `Arrives ${dayLabel(2 * DAY)}`),
      },
    ],
  });
  claim({
    listings: [deliveredPc],
    buyer: you,
    checkout: CHECKOUT.you,
    created: -9 * DAY + HOUR,
    feePaid: -9 * DAY + 2 * HOUR,
    status: "DELIVERED",
    ordered: -9 * DAY + 3 * HOUR,
    shipped: -3 * DAY,
    delivered: -DAY,
    orderNumber: "P0040000123",
    orderTotal: 17615,
    carrier: "FedEx",
    tracking: "770000000456",
    lastChecked: -40 * MIN,
    steps: [
      { kind: "ordered", at: -9 * DAY + 3 * HOUR, source: "email", detail: fromEmail("Pokémon Center", "Thank you for shopping at PokemonCenter.com!", "order P0040000123") },
      { kind: "shipped", at: -3 * DAY, source: "email", detail: fromEmail("Pokémon Center", "Your Pokémon Center order is on its way!", "order P0040000123", "FedEx 770000000456") },
      { kind: "delivered", at: -DAY, source: "email", detail: fromEmail("Pokémon Center", "Your package has been delivered!", "order P0040000123", "FedEx 770000000456") },
    ],
  });
  claim({
    listings: [cancelledBundle],
    buyer: you,
    checkout: CHECKOUT.you,
    created: -7 * DAY + HOUR,
    feePaid: -7 * DAY + 2 * HOUR,
    status: "ORDERED",
    ordered: -7 * DAY + 3 * HOUR,
    orderNumber: "102003900000789",
    lastChecked: -40 * MIN,
    checkNote: "Target says this order was cancelled. If so, the seller should cancel the claim.",
    steps: [
      { kind: "ordered", at: -7 * DAY + 3 * HOUR, source: "seller", detail: "order 102003900000789" },
      { kind: "order_cancelled", at: -2 * DAY, source: "email", detail: fromEmail("Target", "Sorry, we had to cancel order #102003900000789.", "order 102003900000789") },
    ],
  });
  const declined = "Card declined at checkout, so I refunded your fee";
  claim({
    listings: [declinedTin],
    buyer: you,
    checkout: CHECKOUT.you,
    created: -8 * DAY + HOUR,
    feePaid: -8 * DAY + 2 * HOUR,
    status: "CANCELLED",
    cancelled: -8 * DAY + 5 * HOUR,
    reason: declined,
    steps: [{ kind: "cancelled", at: -8 * DAY + 5 * HOUR, source: "seller", detail: declined }],
  });

  // Someone else's, so the ETBs show three left.
  claim({ listings: [etbs[2]], buyer: M.juniper, checkout: CHECKOUT.juniper, created: -90 * MIN, feePaid: -HOUR, status: "CLAIMED" });

  // On your listings, as the seller.
  claim({ listings: [binders[0]], buyer: M.juniper, checkout: CHECKOUT.juniper, created: -5 * HOUR, status: "CLAIMED" });
  claim({ listings: [binders[1]], buyer: M.sable, checkout: CHECKOUT.sable, created: -4 * HOUR, feePaid: -3 * HOUR, status: "CLAIMED" });
  claim({
    listings: [binders[2]],
    buyer: M.tarn,
    checkout: CHECKOUT.tarn,
    created: -5.5 * HOUR,
    feePaid: -5 * HOUR,
    status: "ORDERED",
    ordered: -2 * HOUR,
    orderNumber: "102003900000321",
    steps: [{ kind: "ordered", at: -2 * HOUR, source: "seller", detail: "order 102003900000321" }],
  });
  const released = "Buyer asked to release it";
  claim({
    listings: [binders[3]],
    buyer: M.ossie,
    checkout: CHECKOUT.ossie,
    created: -5 * HOUR,
    status: "CANCELLED",
    cancelled: -4 * HOUR,
    reason: released,
    relist: true,
    steps: [{ kind: "cancelled", at: -4 * HOUR, source: "seller", detail: released }],
  });
  claim({
    listings: [yourEtb],
    buyer: M.ossie,
    checkout: CHECKOUT.ossie,
    created: -5 * DAY + HOUR,
    feePaid: -5 * DAY + 2 * HOUR,
    status: "SHIPPED",
    ordered: -5 * DAY + 3 * HOUR,
    shipped: -DAY,
    orderNumber: "102003900000654",
    carrier: "FedEx",
    tracking: "770000000123",
    steps: [
      { kind: "ordered", at: -5 * DAY + 3 * HOUR, source: "seller", detail: "order 102003900000654" },
      { kind: "shipped", at: -DAY, source: "seller", detail: "FedEx · tracking 770000000123" },
    ],
  });

  await prisma.marketListing.createMany({ data: listingRows });
  await prisma.marketClaim.createMany({ data: claimRows });
  await prisma.marketClaimEvent.createMany({ data: eventRows });

  // Rook's and Marlowe's order-email inboxes, so their buyers' pages read "follows the emails".
  // On imap.example.com, which the reader refuses to dial: a Refresh fails without leaving the machine.
  await prisma.sellerMailbox.createMany({
    data: [R, MA].map((sellerId) => ({
      id: demoId(TABLE.mailbox),
      sellerId,
      email: `${MEMBERS.find((m) => m.id === sellerId)?.username ?? "seller"}.orders@example.com`,
      appPasswordEnc: encrypt("demo-app-password", { entity: "seller_mailbox", field: "app_password" }),
      imapHost: "imap.example.com",
      imapPort: 993,
      verifiedAt: at(-10 * DAY),
      lastCheckedAt: at(-40 * MIN),
      readThrough: "1:4821",
      createdAt: at(-10 * DAY),
      updatedAt: at(-40 * MIN),
    })),
  });

  const now = new Date(NOW);
  const onMarket = listingRows.filter((l) => l.status === "ACTIVE" && (l.deadline as Date) > now).length;
  const archived = listingRows.filter((l) => l.status === "WITHDRAWN" || (l.status === "ACTIVE" && (l.deadline as Date) <= now)).length;
  return {
    listings: listingRows.length,
    onMarket,
    archived,
    claims: claimRows.length,
    yours: claimRows.filter((c) => c.buyerId === you).length,
    onYours: claimRows.filter((c) => listingRows.find((l) => l.id === c.listingId)?.sellerId === you).length,
  };
}

// ---------------------------------------------------------------------------------------------

async function main() {
  if (REMOVE) {
    console.log(`Removed the demo data: ${counted(await removeDemo())}.`);
    return;
  }
  if (!/^\d{15,25}$/.test(YOU)) throw new Error("Whose pages should it fill? Set ADMIN_DISCORD_IDS, or pass --as <discordUserId>.");
  if (DEMO_MEMBERS.includes(YOU)) throw new Error("That's one of the demo members.");
  const member = await prisma.discordMember.findUnique({ where: { discordUserId: YOU }, select: { username: true, globalName: true } });
  if (!member) throw new Error(`No discord_members row for ${YOU}. Sign in on localhost once first.`);

  const before = await removeDemo();
  if (Object.values(before).some((n) => n > 0)) console.log(`Cleared the last demo data: ${counted(before)}.`);

  await prisma.discordMember.createMany({
    data: MEMBERS.map((m) => ({ discordUserId: m.id, username: m.username, globalName: m.name, roles: m.roles, joinedAt: at(-200 * DAY), syncedAt: at(-HOUR) })),
  });
  await prisma.staffPayment.createMany({
    data: Object.entries(PAYMENTS).map(([discordUserId, p]) => ({ discordUserId, handles: p.handles, note: p.note })),
  });

  const youName = member.globalName ?? member.username;
  const nameOf = new Map<string, string>([[YOU, youName], ...MEMBERS.map((m): [string, string] => [m.id, m.name])]);
  const services = await seedServices(YOU, nameOf);
  const market = await seedMarketplace(YOU);

  const first = services.numbers[0];
  const last = services.numbers[services.numbers.length - 1];
  console.log(`Demo data added for ${youName}, in ${db?.name}:`);
  console.log(`  ${MEMBERS.length} made-up members: ${MEMBERS.map((m) => m.name).join(", ")}`);
  console.log(`  ${services.requests} generation requests, #${first}–#${last}, and 4 specials (one switched off)`);
  console.log(
    `  ${market.listings} listings (${market.onMarket} on the market, ${market.archived} in the archive) and ${market.claims} claims` +
      ` (${market.yours} yours, ${market.onYours} on your listings)`,
  );
  console.log("");
  console.log(`  ${SITE}/dashboard/services`);
  console.log(`  ${SITE}/dashboard/profiles`);
  console.log(`  ${SITE}/dashboard/marketplace   (and ?tab=claims, ?tab=selling, ?tab=archive)`);
  console.log("");
  console.log("Take it out: npx tsx --conditions=react-server scripts/demo-data.ts --remove");
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
