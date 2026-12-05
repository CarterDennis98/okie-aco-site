/**
 * Generation requests from sent to done, against the real database.
 *
 * The properties with something behind them: the price is the server's, never the form's; two
 * people pressing Claim at once can't both have a request; only whoever claimed it moves it on;
 * nothing is handed back before it's paid; the Target logins are stored encrypted and come out
 * only through a logged reveal -- to the member once it's done, or to whoever is doing it; the
 * requester's IMAP passwords go only to whoever is working the request, logged; and a member
 * can't see, withdraw or collect anyone else's.
 *
 * Faked: who is signed in, Next's cache revalidation, and the #aco-notifications post. DMs go
 * nowhere -- DISCORD_BOT_TOKEN is cleared, so each is recorded SKIPPED -- and fetch throws if
 * anything tries the network anyway.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import { getGenPricing, getGenRequestFor, getGenRequestMailboxes, getGenSpecials } from "@/db/queries/services";
import {
  cancelMyGenRequest,
  revealGenResults,
  submitGenRequest,
} from "@/lib/services/actions";
import { quote, type GenSelection } from "@/lib/services/pricing";
import {
  cancelGenRequest,
  claimGenRequest,
  completeGenRequest,
  markGenPaid,
  releaseGenRequest,
  revealGenMailboxPassword,
  saveGenPricing,
  saveGenSpecial,
  saveGenWork,
} from "@/lib/services/staff-actions";
import { encrypt } from "@/lib/vault/crypto";

type FakeViewer = {
  discordUserId: string;
  displayName: string;
  isAdmin: boolean;
  isServices: boolean;
  isSeller: boolean;
};
const asking = vi.hoisted(() => ({ viewer: null as unknown as FakeViewer }));
vi.mock("@/lib/auth/guard", () => ({
  requireMember: async () => asking.viewer,
  currentViewer: async () => asking.viewer,
  requireServices: async () => {
    if (!asking.viewer.isServices) throw new Error("NEXT_NOT_FOUND");
    return asking.viewer;
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const posts = vi.hoisted(() => ({ sent: [] as { url: string | undefined; content: string }[] }));
vi.mock("@/lib/discord/webhook", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord/webhook")>()),
  postWebhook: async (url: string | undefined, payload: { content?: string }) => {
    posts.sent.push({ url, content: payload.content ?? "" });
    return true;
  },
}));

const canRun = Boolean(process.env.DATABASE_URL && process.env.VAULT_KEY_ACTIVE);

const MEMBER = "999900000000001501";
const OTHER = "999900000000001502";
const NAMI = "999900000000001503";
const CHESS = "999900000000001504";
const PREFIX = "gen-spec-";
const IDS = [MEMBER, OTHER, NAMI, CHESS];

const people: Record<string, FakeViewer> = {
  [MEMBER]: { discordUserId: MEMBER, displayName: "member", isAdmin: false, isServices: false, isSeller: false },
  [OTHER]: { discordUserId: OTHER, displayName: "other", isAdmin: false, isServices: false, isSeller: false },
  [NAMI]: { discordUserId: NAMI, displayName: "nami", isAdmin: false, isServices: true, isSeller: true },
  [CHESS]: { discordUserId: CHESS, displayName: "chess", isAdmin: false, isServices: true, isSeller: true },
};
const as = (id: string) => (asking.viewer = people[id]);

let pricingBefore: Awaited<ReturnType<typeof prisma.genPricing.findUnique>> = null;
const savedToken = process.env.DISCORD_BOT_TOKEN;

async function cleanup() {
  await prisma.genRequest.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.discordDm.deleteMany({ where: { recipientId: { in: IDS } } });
  await prisma.staffPayment.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.genSpecial.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.adminAudit.deleteMany({ where: { actorDiscordId: { in: IDS } } });
  await prisma.vaultReveal.deleteMany({ where: { actorDiscordId: { in: IDS } } });
  await prisma.emailAlias.deleteMany({ where: { discordUserId: { in: IDS } } });
  await prisma.emailCredential.deleteMany({ where: { discordUserId: { in: IDS } } });
  // A new inbox added on the form is saved through the vault, which logs the change.
  await prisma.vaultChange.deleteMany({ where: { ownerDiscordId: { in: IDS } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: IDS } } });
}

/** What the form would show for this selection, from the prices and specials as they stand. */
async function expectedTotal(selection: GenSelection) {
  const [prices, specials] = await Promise.all([getGenPricing(), getGenSpecials(true)]);
  return quote(selection, prices, specials).totalCents;
}

const sealed = (value: string) => encrypt(value, { entity: "email_credential", field: "app_password" });

type MailboxPick = { kind: "saved"; email: string } | { kind: "new"; email: string; appPassword: string };

/** The member's own iCloud inbox, saved once: what a request picks unless a test says otherwise. */
async function savedInbox(memberId: string): Promise<MailboxPick> {
  const email = `${PREFIX}${memberId.slice(-4)}@icloud.com`;
  await prisma.emailCredential.upsert({
    where: { email },
    create: { discordUserId: memberId, email, appPasswordEnc: sealed("abcd efgh ijkl mnop") },
    update: {},
  });
  return { kind: "saved", email };
}

async function hmeRequest(count: number, extras: { target?: boolean; pkc?: boolean } = {}, mailbox?: MailboxPick) {
  const target = Boolean(extras.target);
  const pkc = Boolean(extras.pkc);
  const result = await submitGenRequest({
    source: "HME",
    count: String(count),
    ownEmails: "",
    target,
    pkc,
    note: "",
    expectedTotalCents: await expectedTotal({ source: "HME", emailCount: count, target, pkc }),
    mailbox: mailbox ?? (await savedInbox(asking.viewer.discordUserId)),
  });
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

describe.skipIf(!canRun)("generation requests", () => {
  beforeAll(async () => {
    delete process.env.DISCORD_BOT_TOKEN;
    vi.stubGlobal("fetch", async () => {
      throw new Error("no network in tests");
    });
    await cleanup();
    pricingBefore = await prisma.genPricing.findUnique({ where: { id: 1 } });
    await prisma.discordMember.createMany({
      data: IDS.map((discordUserId) => ({
        discordUserId,
        username: `${PREFIX}${discordUserId.slice(-3)}`,
        roles: [],
      })),
    });
  });

  afterAll(async () => {
    await cleanup();
    // The prices are one shared row: put back whatever was there.
    if (pricingBefore) {
      await prisma.genPricing.update({
        where: { id: 1 },
        data: {
          hmeCents: pricingBefore.hmeCents,
          targetCents: pricingBefore.targetCents,
          pkcCents: pricingBefore.pkcCents,
          maxEmails: pricingBefore.maxEmails,
          updatedBy: pricingBefore.updatedBy,
        },
      });
    } else {
      await prisma.genPricing.deleteMany({ where: { id: 1 } });
    }
    if (savedToken !== undefined) process.env.DISCORD_BOT_TOKEN = savedToken;
    vi.unstubAllGlobals();
    await prisma.$disconnect();
  });

  it("prices a request on the server and refuses a total the form got wrong", async () => {
    as(MEMBER);
    const wrong = await submitGenRequest({
      source: "HME",
      count: "10",
      ownEmails: "",
      target: true,
      pkc: false,
      note: "",
      expectedTotalCents: 1,
      mailbox: await savedInbox(MEMBER),
    });
    expect(wrong).toMatchObject({ ok: false });
    if (!wrong.ok) expect(wrong.totalCents).toBe(await expectedTotal({ source: "HME", emailCount: 10, target: true, pkc: false }));

    posts.sent = [];
    const id = await hmeRequest(10, { target: true });
    const row = await prisma.genRequest.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({
      status: "OPEN",
      emailSource: "HME",
      emailCount: 10,
      wantsTarget: true,
      wantsPkc: false,
      mailboxEmail: `${PREFIX}${MEMBER.slice(-4)}@icloud.com`,
    });
    expect(row.subtotalCents).toBe(10 * row.hmeUnitCents + 10 * row.targetUnitCents);
    expect(posts.sent).toHaveLength(1);
    expect(posts.sent[0].content).toContain(`#${row.number}`);
    expect(posts.sent[0].content).toContain(`/dashboard/services/${id}`);
  });

  it("takes a member's own list only with a service on it, and counts it once", async () => {
    as(MEMBER);
    const none = await submitGenRequest({
      source: "OWN",
      count: "",
      ownEmails: "a@example.com",
      target: false,
      pkc: false,
      note: "",
      expectedTotalCents: 0,
      mailbox: await savedInbox(MEMBER),
    });
    expect(none).toMatchObject({ ok: false });

    const list = "A@example.com\na@example.com, b@example.com; <c@example.com>";
    const result = await submitGenRequest({
      source: "OWN",
      count: "",
      ownEmails: list,
      target: false,
      pkc: true,
      note: "",
      expectedTotalCents: await expectedTotal({ source: "OWN", emailCount: 3, target: false, pkc: true }),
      mailbox: await savedInbox(MEMBER),
    });
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    const row = await prisma.genRequest.findUniqueOrThrow({ where: { id: result.id } });
    expect(row.emailCount).toBe(3);
    expect(row.ownEmails).toBe("a@example.com\nb@example.com\nc@example.com");
  });

  it("needs the inbox the codes arrive in: one of the member's own saved ones, or a new one it saves", async () => {
    as(MEMBER);
    const selection = { source: "HME" as const, emailCount: 2, target: true, pkc: false };
    const ask = async (mailbox: MailboxPick | undefined, expectedTotalCents?: number) =>
      submitGenRequest({
        source: "HME",
        count: "2",
        ownEmails: "",
        target: true,
        pkc: false,
        note: "",
        expectedTotalCents: expectedTotalCents ?? (await expectedTotal(selection)),
        ...(mailbox ? { mailbox } : {}),
      });
    const sent = async () => prisma.genRequest.count({ where: { discordUserId: MEMBER } });
    const before = await sent();

    // None, someone else's, or one that isn't saved: refused, and nothing sent.
    expect(await ask(undefined)).toMatchObject({ ok: false, error: expect.stringContaining("Pick the inbox") });
    const theirs = await savedInbox(OTHER);
    expect(await ask(theirs)).toMatchObject({ ok: false });
    expect(await ask({ kind: "saved", email: `${PREFIX}nobody@icloud.com` })).toMatchObject({ ok: false });
    // Nor can a new one claim someone else's address.
    expect(await ask({ kind: "new", email: theirs.email, appPassword: "wxyz wxyz wxyz wxyz" })).toMatchObject({
      ok: false,
      error: "That address can't be added.",
    });
    expect(await sent()).toBe(before);

    // A request refused for its price doesn't save the new inbox it brought.
    const fresh = `${PREFIX}fresh@icloud.com`;
    expect(await ask({ kind: "new", email: fresh, appPassword: "wxyz wxyz wxyz wxyz" }, 1)).toMatchObject({ ok: false });
    expect(await prisma.emailCredential.count({ where: { email: fresh } })).toBe(0);

    // A new one: saved to their Email app passwords, sealed, and on the request.
    const added = await ask({ kind: "new", email: ` ${fresh.toUpperCase()} `, appPassword: "wxyz wxyz wxyz wxyz" });
    expect(added).toMatchObject({ ok: true });
    if (!added.ok) return;
    const credential = await prisma.emailCredential.findUniqueOrThrow({ where: { email: fresh } });
    expect(credential).toMatchObject({ discordUserId: MEMBER, imapHost: "imap.mail.me.com", imapPort: 993, verifiedAt: null });
    expect(credential.appPasswordEnc).not.toContain("wxyz");
    expect((await getGenRequestFor(added.id, people[MEMBER]))?.mailboxEmail).toBe(fresh);

    // And from then on it's one of their saved ones.
    const again = await ask({ kind: "saved", email: fresh });
    expect(again).toMatchObject({ ok: true });
    if (again.ok) expect((await prisma.genRequest.findUniqueOrThrow({ where: { id: again.id } })).mailboxEmail).toBe(fresh);

    // Out of the way of the open-request limit the tests after this one meet.
    await prisma.genRequest.deleteMany({ where: { id: { in: [added.id, ...(again.ok ? [again.id] : [])] } } });
  });

  it("applies the cheapest special, and keeps the quote after prices change", async () => {
    as(NAMI);
    const pricing = await saveGenPricing({ hme: "0.50", target: "0.50", pkc: "0.25", maxEmails: "750" });
    expect(pricing).toMatchObject({ ok: true });
    const special = await saveGenSpecial({
      id: null,
      name: `${PREFIX}Max bundle`,
      requiresHme: true,
      requiresTarget: true,
      requiresPkc: true,
      minEmails: "750",
      kind: "BUNDLE_PRICE",
      value: "700",
      active: true,
    });
    expect(special).toMatchObject({ ok: true });
    expect(await prisma.adminAudit.count({ where: { actorDiscordId: NAMI } })).toBe(2);

    as(OTHER);
    const id = await hmeRequest(750, { target: true, pkc: true });
    const row = await prisma.genRequest.findUniqueOrThrow({ where: { id } });
    expect(row.subtotalCents).toBe(93_750);
    expect(row.totalCents).toBe(70_000);
    expect(row.specialName).toBe(`${PREFIX}Max bundle`);

    as(NAMI);
    await saveGenPricing({ hme: "1", target: "1", pkc: "1", maxEmails: "750" });
    expect((await prisma.genRequest.findUniqueOrThrow({ where: { id } })).totalCents).toBe(70_000);
    await saveGenPricing({ hme: "0.50", target: "0.50", pkc: "0.25", maxEmails: "750" });
  });

  it("won't let anyone claim without saved payment info, and only one claim wins", async () => {
    as(MEMBER);
    const id = await hmeRequest(5);

    as(NAMI);
    expect(await claimGenRequest({ id })).toMatchObject({ ok: false });

    await prisma.staffPayment.createMany({
      data: [
        { discordUserId: NAMI, handles: [{ method: "venmo", value: "@nami" }], note: null },
        { discordUserId: CHESS, handles: [{ method: "zelle", value: "chess@example.com" }], note: null },
      ],
    });

    // Both at once: exactly one of them has it.
    const [first, second] = await Promise.all([
      (async () => {
        as(NAMI);
        return claimGenRequest({ id });
      })(),
      (async () => {
        asking.viewer = people[CHESS];
        return claimGenRequest({ id });
      })(),
    ]);
    const wins = [first, second].filter((r) => r.ok);
    expect(wins).toHaveLength(1);

    const row = await prisma.genRequest.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("CLAIMED");
    expect([NAMI, CHESS]).toContain(row.claimedBy);

    // The member was "messaged" -- recorded, and SKIPPED with no token.
    const dm = await prisma.discordDm.findFirstOrThrow({ where: { entityId: id, kind: "gen_claimed" } });
    expect(dm).toMatchObject({ recipientId: MEMBER, status: "SKIPPED" });
    expect(dm.content).toContain(row.claimedBy === NAMI ? "Venmo @nami" : "Zelle chess@example.com");
  });

  it("lets only whoever claimed it move it on, and nothing is handed back before payment", async () => {
    as(MEMBER);
    const id = await hmeRequest(3, { target: true, pkc: true });
    as(NAMI);
    expect(await claimGenRequest({ id })).toMatchObject({ ok: true });

    as(CHESS);
    expect(await markGenPaid({ id })).toMatchObject({ ok: false });
    expect(await releaseGenRequest({ id })).toMatchObject({ ok: false });

    as(NAMI);
    const early = await saveGenWork({ id, hmeEmails: "x1@icloud.com", targetAccounts: "", targetMode: "append", pkcDone: false });
    expect(early).toMatchObject({ ok: false });
    expect(await markGenPaid({ id })).toMatchObject({ ok: true });

    // Not done yet: nothing saved.
    expect(await completeGenRequest({ id })).toMatchObject({ ok: false });

    const saved = await saveGenWork({
      id,
      hmeEmails: "x1@icloud.com\nx2@icloud.com\nx3@icloud.com",
      targetAccounts: "x1@icloud.com:Pass:word1\nx2@icloud.com:::Pass2",
      targetMode: "append",
      pkcDone: true,
    });
    expect(saved).toMatchObject({ ok: true });
    // A third login added later is appended; a repeated email replaces its line.
    expect(
      await saveGenWork({
        id,
        hmeEmails: "x1@icloud.com\nx2@icloud.com\nx3@icloud.com",
        targetAccounts: "x3@icloud.com:Pass3\nx1@icloud.com:NewPass1",
        targetMode: "append",
        pkcDone: true,
      }),
    ).toMatchObject({ ok: true });

    const row = await prisma.genRequest.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ hmeDelivered: 3, targetDelivered: 3 });
    expect(row.pkcDoneAt).not.toBeNull();
    // Stored encrypted: no password in the column.
    expect(row.targetAccountsEnc).not.toContain("NewPass1");
    expect(row.targetAccountsEnc?.startsWith("v1.")).toBe(true);

    // The member can't collect before it's closed.
    as(MEMBER);
    expect(await revealGenResults({ id })).toMatchObject({ ok: false });

    as(NAMI);
    expect(await completeGenRequest({ id })).toMatchObject({ ok: true });
    expect(
      await prisma.discordDm.count({ where: { entityId: id, kind: "gen_completed", recipientId: MEMBER } }),
    ).toBe(1);

    as(MEMBER);
    const results = await revealGenResults({ id });
    expect(results).toEqual({
      ok: true,
      hmeEmails: "x1@icloud.com\nx2@icloud.com\nx3@icloud.com",
      targetAccounts: "x1@icloud.com:NewPass1\nx2@icloud.com:Pass2\nx3@icloud.com:Pass3",
    });
    expect(
      await prisma.vaultReveal.count({ where: { actorDiscordId: MEMBER, entityId: id, field: "target_accounts" } }),
    ).toBe(1);

    // Someone else gets nothing, and can't open the page either.
    as(OTHER);
    expect(await revealGenResults({ id })).toMatchObject({ ok: false });
    expect(await getGenRequestFor(id, people[OTHER])).toBeNull();
    expect(await getGenRequestFor(id, people[CHESS])).not.toBeNull();
  });

  it("puts a released request back in the queue and lets the member withdraw only an open one", async () => {
    as(MEMBER);
    const id = await hmeRequest(2);
    as(NAMI);
    await claimGenRequest({ id });

    as(MEMBER);
    expect(await cancelMyGenRequest({ id })).toMatchObject({ ok: false });

    as(NAMI);
    expect(await releaseGenRequest({ id })).toMatchObject({ ok: true });
    expect(await prisma.genRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "OPEN",
      claimedBy: null,
    });

    as(OTHER);
    expect(await cancelMyGenRequest({ id })).toMatchObject({ ok: false });
    as(MEMBER);
    expect(await cancelMyGenRequest({ id })).toMatchObject({ ok: true });
    expect((await prisma.genRequest.findUniqueOrThrow({ where: { id } })).status).toBe("CANCELLED");
  });

  it("keeps the Services actions to the Services team", async () => {
    as(MEMBER);
    const id = await hmeRequest(1);
    await expect(claimGenRequest({ id })).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(saveGenPricing({ hme: "0", target: "0", pkc: "0", maxEmails: "1" })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
  });

  it("shows the requester's IMAP settings only to whoever is working it, and logs each password read", async () => {
    const inbox = await prisma.emailCredential.create({
      data: { discordUserId: MEMBER, email: `${PREFIX}inbox@gmail.com`, appPasswordEnc: sealed("abcd efgh ijkl mnop") },
    });
    await prisma.emailAlias.create({ data: { discordUserId: MEMBER, email: `${PREFIX}alias@icloud.com`, credentialId: inbox.id } });
    await prisma.emailCredential.create({
      data: {
        discordUserId: OTHER,
        email: `${PREFIX}other@catchall.example`,
        appPasswordEnc: sealed("not theirs"),
        imapHost: "mail.catchall.example",
        imapPort: 993,
      },
    });
    as(MEMBER);
    // Picked for this request, out of the member's inboxes; their iCloud one is saved too.
    const id = await hmeRequest(5, {}, { kind: "saved", email: inbox.email });
    const notPicked = (await savedInbox(MEMBER)).email;
    const ask = (email: string) => {
      const form = new FormData();
      form.set("email", email);
      return revealGenMailboxPassword(id, form);
    };

    // Not before it's claimed, and never to a member.
    as(CHESS);
    expect(await ask(inbox.email)).toMatchObject({ ok: false });
    as(MEMBER);
    await expect(ask(inbox.email)).rejects.toThrow("NEXT_NOT_FOUND");

    as(CHESS);
    expect(await claimGenRequest({ id })).toMatchObject({ ok: true });
    // Services, but not the one working it.
    as(NAMI);
    expect(await ask(inbox.email)).toMatchObject({ ok: false });

    as(CHESS);
    expect(await ask(inbox.email)).toEqual({ ok: true, email: inbox.email, value: "abcd efgh ijkl mnop" });
    // An address forwarding into it opens the same inbox.
    expect(await ask(`${PREFIX}alias@icloud.com`)).toMatchObject({ ok: true, email: inbox.email });
    // Someone else's mailbox isn't part of this request.
    expect(await ask(`${PREFIX}other@catchall.example`)).toMatchObject({ ok: false });
    // Nor is another of the member's own, once they've picked one for it.
    expect(await ask(notPicked)).toEqual({ ok: false, error: "That isn't the inbox picked for this request." });
    expect(
      await prisma.vaultReveal.count({ where: { actorDiscordId: CHESS, ownerDiscordId: MEMBER, entityId: inbox.id, onBehalf: true } }),
    ).toBe(2);
    expect(await prisma.vaultReveal.count({ where: { actorDiscordId: NAMI } })).toBe(0);

    expect(await getGenRequestMailboxes(MEMBER)).toContainEqual({
      email: inbox.email,
      aliases: [`${PREFIX}alias@icloud.com`],
      imapHost: "imap.gmail.com",
      imapPort: 993,
      verifiedAt: null,
      lastError: null,
    });
    expect((await getGenRequestFor(id, people[CHESS]))?.mailboxEmail).toBe(inbox.email);

    // Closed, it's closed to them too.
    expect(await cancelGenRequest({ id, reason: "" })).toMatchObject({ ok: true });
    expect(await ask(inbox.email)).toMatchObject({ ok: false });
  });
});
