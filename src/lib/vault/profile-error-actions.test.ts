/**
 * Flagging profiles with errors from the admin Profiles page, against the real database.
 *
 * The properties with something behind them: one save is one DM, listing every profile it
 * flagged or gave a new note, and a clear tells nobody; a save that changes nothing sends
 * nothing; a runner reaches only what the page showed them -- their own assignments on their own
 * retailers, or every profile on one they're covering -- and a request naming anything else is
 * refused whole; and the pages read the open error back, for the admin's table and the member's
 * list alike.
 *
 * The exports leaving a flagged profile out are pinned where each export is tested
 * (api/admin/vault/export/route.test.ts, lib/shikari/payload.test.ts), and the member's edit
 * clearing it beside the failure flags it clears with (address-book-actions.test.ts).
 *
 * Faked: who is signed in, and Next's cache revalidation. DMs go nowhere -- DISCORD_BOT_TOKEN is
 * cleared, so each is recorded SKIPPED -- and fetch throws if anything tries the network anyway.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import { getMemberVaultForAdmin, getMembersForSite } from "@/db/queries/admin-vault";
import { getMemberProfiles } from "@/db/queries/vault";
import type { AdminSites } from "@/lib/auth/admin-scope";
import { NOTE_MAX } from "@/lib/vault/profile-errors";
import { saveProfileErrors, type ErrorEditInput } from "@/lib/vault/profile-error-actions";

type FakeViewer = {
  discordUserId: string;
  displayName: string;
  adminSites: AdminSites;
  coveringSites?: readonly string[];
  isAdmin: boolean;
};

const asking = vi.hoisted(() => ({ viewer: null as unknown as FakeViewer }));
vi.mock("@/lib/auth/guard", () => ({ requireAnyAdmin: async () => asking.viewer }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const canRun = Boolean(process.env.DATABASE_URL);

const OPERATOR = "999900000000001901";
const RUNNER = "999900000000001902";
const MEMBER = "999900000000001911";
const OTHER = "999900000000001912";
const IDS = [OPERATOR, RUNNER, MEMBER, OTHER];
const PREFIX = "profile-error-spec-";
const SITE = "target";

const operator: FakeViewer = {
  discordUserId: OPERATOR,
  displayName: "Okie Operator",
  adminSites: "all",
  isAdmin: true,
};
const runner: FakeViewer = {
  discordUserId: RUNNER,
  displayName: "Okie Runner",
  adminSites: [SITE, "walmart"],
  isAdmin: false,
};

const savedToken = process.env.DISCORD_BOT_TOKEN;

/** Profile ids by short name, made fresh for each test. */
let id: Record<string, string> = {};

/** One profile and its account: owned by `owner`, run by `assignee`. */
async function profile(owner: string, assignee: string, name: string, site = SITE) {
  const account = await prisma.vaultAccount.create({
    data: {
      siteKey: site,
      email: `${PREFIX}${name}@example.com`,
      discordUserId: owner,
      assigneeId: assignee,
    },
  });
  const row = await prisma.vaultProfile.create({
    data: {
      siteKey: site,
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
      cardLast4: "4242",
      cardExpMonth: "12",
      cardExpYear: "2030",
      // Nothing here decrypts.
      cardNumberEnc: "not-a-real-ciphertext",
      cardCvvEnc: "not-a-real-ciphertext",
    },
  });
  id[name] = row.id;
}

/** A save, as the page sends it, of these rows -- ticked with their notes, or not. */
function save(
  viewer: FakeViewer,
  rows: Record<string, string | false>,
  { site = SITE, member = MEMBER }: { site?: string; member?: string } = {},
) {
  asking.viewer = viewer;
  const edits: ErrorEditInput[] = Object.entries(rows).map(([name, note]) => ({
    profileId: id[name],
    flagged: note !== false,
    note: note === false ? "" : note,
  }));
  return saveProfileErrors({ siteKey: site, memberId: member, edits });
}

/** This test's profiles with an open error, by short name, with their notes. */
async function openErrors() {
  const rows = await prisma.vaultProfileError.findMany({
    where: { clearedAt: null, profile: { name: { startsWith: PREFIX } } },
    select: { note: true, profile: { select: { name: true } } },
  });
  return Object.fromEntries(
    rows.map((row) => [row.profile.name.slice(PREFIX.length), row.note]).sort(),
  );
}

const dms = () =>
  prisma.discordDm.findMany({
    where: { recipientId: { in: IDS } },
    orderBy: { createdAt: "asc" },
    select: { recipientId: true, kind: true, status: true, content: true },
  });

describe.skipIf(!canRun)("profile errors", () => {
  beforeAll(() => {
    delete process.env.DISCORD_BOT_TOKEN;
    vi.stubGlobal("fetch", async () => {
      throw new Error("no network in tests");
    });
  });

  beforeEach(async () => {
    await cleanup();
    id = {};
    await prisma.discordMember.createMany({
      data: IDS.map((discordUserId) => ({
        discordUserId,
        username: `${PREFIX}${discordUserId.slice(-3)}`,
        roles: [],
      })),
    });
    // The member: three Target profiles on the operator's bot, one on the runner's, and one
    // Walmart profile on the runner's. Another member's one, on the runner's.
    await profile(MEMBER, OPERATOR, "t1");
    await profile(MEMBER, OPERATOR, "t2");
    await profile(MEMBER, OPERATOR, "t3");
    await profile(MEMBER, RUNNER, "t4");
    await profile(MEMBER, RUNNER, "w1", "walmart");
    await profile(OTHER, RUNNER, "o1");
  });

  afterAll(async () => {
    await cleanup();
    if (savedToken !== undefined) process.env.DISCORD_BOT_TOKEN = savedToken;
    vi.unstubAllGlobals();
    await prisma.$disconnect();
  });

  it("flags several profiles in one save, and sends the member one DM naming them all", async () => {
    const result = await save(operator, {
      t1: "Target disabled this account",
      t2: "",
      t3: "  Target disabled\nthis account ",
    });
    expect(result).toEqual({
      ok: true,
      flagged: 3,
      renoted: 0,
      cleared: 0,
      told: expect.stringMatching(/isn't set up to send DMs/),
    });
    // The third note came in with a line break and extra spaces: kept as the same one line.
    expect(await openErrors()).toEqual({
      t1: "Target disabled this account",
      t2: null,
      t3: "Target disabled this account",
    });

    const sent = await dms();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      recipientId: MEMBER,
      kind: "profile_errors",
      status: "SKIPPED",
    });
    // The shared note once, over the two it's on; the one without a note a blank line below,
    // so it can't read as falling under that note.
    expect(sent[0].content.split("\n")).toEqual([
      "**Okie Operator flagged 3 of your Target profiles with an error.**",
      "They're left out of the bot until you fix them:",
      "> Target disabled this account",
      `- **${PREFIX}t1** (${PREFIX}t1@example.com)`,
      `- **${PREFIX}t3** (${PREFIX}t3@example.com)`,
      "",
      `- **${PREFIX}t2** (${PREFIX}t2@example.com)`,
      "",
      expect.stringMatching(
        /^Edit each one on your Profiles page and save .*\/dashboard\/profiles>$/,
      ),
      `Questions? DM <@${OPERATOR}>.`,
    ]);

    // On the record, against whoever did it.
    const audit = await prisma.adminAudit.findMany({
      where: { actorDiscordId: OPERATOR, action: "vault_profile.errors" },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0].after).toMatchObject({ siteKey: SITE, member: MEMBER, cleared: [] });
  });

  it("re-notes and clears in one save, telling the member only of the new note", async () => {
    await save(operator, { t1: "Bad zip", t2: "Bad zip" });
    await prisma.discordDm.deleteMany({ where: { recipientId: { in: IDS } } });

    const result = await save(operator, { t1: "Bad zip — use the 5-digit one", t2: false });
    expect(result).toMatchObject({ ok: true, flagged: 0, renoted: 1, cleared: 1 });
    expect(await openErrors()).toEqual({ t1: "Bad zip — use the 5-digit one" });

    const cleared = await prisma.vaultProfileError.findFirstOrThrow({
      where: { profileId: id.t2 },
    });
    expect(cleared.clearedAt).not.toBeNull();
    expect(cleared.clearedBy).toBe(OPERATOR);

    const sent = await dms();
    expect(sent).toHaveLength(1);
    expect(sent[0].content).toContain(`**${PREFIX}t1**`);
    expect(sent[0].content).toContain("Bad zip — use the 5-digit one");
    expect(sent[0].content).not.toContain(`${PREFIX}t2`);
  });

  it("sends nothing for a clear alone, or for a save that changes nothing", async () => {
    await save(operator, { t1: "Bad zip" });
    await prisma.discordDm.deleteMany({ where: { recipientId: { in: IDS } } });

    // The same tick and the same note again -- a page drawn before the last save.
    expect(await save(operator, { t1: "Bad zip" })).toEqual({
      ok: true,
      flagged: 0,
      renoted: 0,
      cleared: 0,
      told: null,
    });
    expect(await save(operator, { t1: false })).toEqual({
      ok: true,
      flagged: 0,
      renoted: 0,
      cleared: 1,
      told: null,
    });
    expect(await openErrors()).toEqual({});
    expect(await dms()).toEqual([]);

    // Flagged again after a clear: a fresh error, and a fresh DM.
    expect(await save(operator, { t1: "Still a bad zip" })).toMatchObject({ ok: true, flagged: 1 });
    expect(await dms()).toHaveLength(1);
  });

  it("keeps a runner to their own profiles, refusing a save that names anyone else's", async () => {
    // One of the operator's in with the runner's own: the whole save is refused.
    expect(await save(runner, { t4: "Disabled", t1: "Disabled" })).toMatchObject({ ok: false });
    expect(await openErrors()).toEqual({});

    expect(await save(runner, { t4: "Disabled" })).toMatchObject({ ok: true, flagged: 1 });
    expect(await openErrors()).toEqual({ t4: "Disabled" });

    // Another member's profile, under this member's id; a Walmart one under Target's.
    expect(await save(runner, { o1: "Disabled" })).toMatchObject({ ok: false });
    expect(await save(runner, { w1: "Disabled" })).toMatchObject({ ok: false });
    // On its own retailer, the Walmart one is theirs.
    expect(await save(runner, { w1: "Disabled" }, { site: "walmart" })).toMatchObject({
      ok: true,
      flagged: 1,
    });

    // The runner signs their DMs.
    const sent = await dms();
    expect(sent).toHaveLength(2);
    expect(sent[0].content).toMatch(/^\*\*Okie Runner flagged one of your Target profiles/);
    expect(sent[0].content).toContain(`Questions? DM <@${RUNNER}>.`);
  });

  it("lets a runner covering a retailer flag every runner's profiles on it, and only there", async () => {
    const covering = { ...runner, coveringSites: [SITE] };
    expect(await save(covering, { t1: "Disabled", t4: "Disabled" })).toMatchObject({
      ok: true,
      flagged: 2,
    });
    // Walmart isn't covered, so only their own there -- and the operator's would be refused.
    expect(await save(covering, { w1: "Disabled" }, { site: "walmart" })).toMatchObject({
      ok: true,
    });
  });

  it("refuses a request that isn't the shape it expects", async () => {
    expect(await save(operator, { t1: "x" }, { site: "nowhere" })).toMatchObject({ ok: false });
    expect(await save(operator, { t1: "x" }, { member: "not-an-id" })).toMatchObject({
      ok: false,
    });
    expect(await save(operator, {})).toMatchObject({ ok: false, error: "Nothing to save." });
    expect(await save(operator, { t1: "x".repeat(NOTE_MAX + 1) })).toMatchObject({
      ok: false,
      error: `Keep each note to ${NOTE_MAX} characters.`,
    });
    asking.viewer = operator;
    expect(
      await saveProfileErrors({
        siteKey: SITE,
        memberId: MEMBER,
        edits: [{ profileId: id.t1, flagged: "yes" as unknown as boolean, note: "" }],
      }),
    ).toMatchObject({ ok: false });
    expect(await openErrors()).toEqual({});
  });

  it("reads the open error back on the admin's table and the member's own list", async () => {
    await save(operator, { t2: "Bad zip" });

    const table = await getMemberVaultForAdmin(SITE, MEMBER);
    const rows = Object.fromEntries(table.rows.map((row) => [row.name, row]));
    expect(rows[`${PREFIX}t2`].error).toMatchObject({ note: "Bad zip", flaggedBy: OPERATOR });
    expect(rows[`${PREFIX}t1`].error).toBeNull();

    const roster = await getMembersForSite(SITE);
    expect(roster.find((m) => m.discordUserId === MEMBER)?.errorCount).toBe(1);

    const groups = await getMemberProfiles(MEMBER);
    const mine = groups.find((g) => g.siteKey === SITE)!.profiles;
    expect(mine.find((p) => p.name === `${PREFIX}t2`)?.error).toMatchObject({
      note: "Bad zip",
      flaggedByName: `${PREFIX}901`,
    });
    expect(mine.find((p) => p.name === `${PREFIX}t1`)?.error).toBeNull();
  });
});

async function cleanup() {
  // Errors go with their profiles.
  await prisma.vaultProfile.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.vaultAccount.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.discordDm.deleteMany({ where: { recipientId: { in: IDS } } });
  await prisma.adminAudit.deleteMany({ where: { actorDiscordId: { in: IDS } } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: { in: IDS } } });
}
