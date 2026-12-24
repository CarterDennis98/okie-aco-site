/**
 * Vault reads, scoped to one runner.
 *
 * The property under test is the one the whole assignment model rests on: a runner reads
 * the profiles assigned to them and nothing else -- not the roster, not a member's table,
 * not the counts, not the change queue. The queries do not check authorization themselves;
 * the pages hand them a scope from `vaultScopeFor`, so this pins that every predicate they
 * are handed is actually applied.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/db/client";
import {
  getMailboxesForAdmin,
  getMemberVaultForAdmin,
  getMembersForSite,
  getPendingChangeCount,
  getPendingChanges,
  getUnfinishedLoginsForAdmin,
  getVaultSites,
} from "@/db/queries/admin-vault";
import { VaultAction, VaultEntity } from "@/generated/prisma/enums";
import type { VaultScope } from "@/lib/auth/admin-scope";

const canRun = Boolean(process.env.DATABASE_URL);

// Pokémon Center, for its soft cap of five: the backup split is counted per runner.
const SITE = "pokemon-center";
const ALICE = "999900000000000121";
const BOB = "999900000000000122";
const MEMBER = "999900000000000111";
const OTHER = "999900000000000112";

const alice: VaultScope = { sites: [SITE], assigneeId: ALICE };
const bob: VaultScope = { sites: [SITE], assigneeId: BOB };

const PREFIX = "scope-test-";

/** One profile and its account, assigned to `runner`. */
async function profile(owner: string, runner: string, name: string, site = SITE) {
  const account = await prisma.vaultAccount.create({
    data: {
      siteKey: site,
      email: `${PREFIX}${name}@example.com`,
      discordUserId: owner,
      assigneeId: runner,
    },
  });
  return prisma.vaultProfile.create({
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
      cardNumberEnc: "not-a-real-ciphertext",
      cardCvvEnc: "not-a-real-ciphertext",
    },
  });
}

afterAll(() => prisma.$disconnect());

describe.skipIf(!canRun)("vault reads scoped to a runner", () => {
  beforeAll(async () => {
    await cleanup();
    await prisma.discordMember.createMany({
      data: [MEMBER, OTHER, ALICE, BOB].map((discordUserId) => ({
        discordUserId,
        username: `scope-test-${discordUserId.slice(-3)}`,
        roles: [],
      })),
    });

    // MEMBER is split: seven profiles with alice -- two past her main bot's cap of five --
    // and one with bob. OTHER is bob's alone.
    for (let i = 1; i <= 7; i++) await profile(MEMBER, ALICE, `m${i}`);
    const bobs = await profile(MEMBER, BOB, "m8");
    await profile(OTHER, BOB, "o1");

    // One pending change on each runner's bot, and one mailbox change nobody runs.
    await prisma.vaultChange.createMany({
      data: [
        { assigneeId: ALICE, siteKey: SITE, entityId: "scope-a", label: `${PREFIX}m1` },
        { assigneeId: BOB, siteKey: SITE, entityId: bobs.id, label: `${PREFIX}m8` },
        { assigneeId: null, siteKey: null, entityId: "scope-mail", label: `${PREFIX}mail` },
      ].map((row) => ({
        ...row,
        actorDiscordId: MEMBER,
        ownerDiscordId: MEMBER,
        entity: row.siteKey ? VaultEntity.VAULT_PROFILE : VaultEntity.EMAIL_CREDENTIAL,
        action: VaultAction.UPDATE,
      })),
    });
  });

  afterAll(cleanup);

  it("puts a member on a runner's roster only for the profiles that runner holds", async () => {
    const hers = await getMembersForSite(SITE, undefined, alice);
    expect(hers.map((m) => m.discordUserId)).toEqual([MEMBER]);
    expect(hers[0]).toMatchObject({ profileCount: 7, runners: [ALICE] });

    const his = (await getMembersForSite(SITE, undefined, bob)).map((m) => m.discordUserId);
    expect(his.sort()).toEqual([MEMBER, OTHER].sort());
  });

  it("shows a full admin's everyone-view a split member as split", async () => {
    const everyone = await getMembersForSite(SITE, undefined, {});
    const row = everyone.find((m) => m.discordUserId === MEMBER);
    // Most-held first.
    expect(row).toMatchObject({ profileCount: 8, runners: [ALICE, BOB] });
  });

  it("opens a member's table on the runner's share only, with the slots counted per runner", async () => {
    const hers = await getMemberVaultForAdmin(SITE, MEMBER, alice);
    expect(hers.rows).toHaveLength(7);
    expect(hers.rows.every((row) => row.assigneeId === ALICE)).toBe(true);
    expect(hers.rows.filter((row) => row.onBackup).map((row) => row.name)).toEqual([
      `${PREFIX}m6`,
      `${PREFIX}m7`,
    ]);

    // Bob's one profile of this member is first on HIS main bot, whatever alice holds.
    const his = await getMemberVaultForAdmin(SITE, MEMBER, bob);
    expect(his.rows.map((row) => [row.name, row.onBackup])).toEqual([[`${PREFIX}m8`, false]]);
  });

  /**
   * What the per-member Mattel buttons are enabled by: the halves of the membership split,
   * counted exactly as the export reads -- active only, the runner's share only. The site here is Pokémon Center, but the
   * count doesn't care which retailer it is; only the page decides whether to split.
   */
  it("counts a member's active profiles in the share by membership", async () => {
    const names = (list: string[]) => list.map((name) => `${PREFIX}${name}`);
    const marked = { account: { select: { id: true } } } as const;
    const withIt = await prisma.vaultProfile.findMany({
      where: { name: { in: names(["m1", "m2", "m3", "m8"]) } },
      select: marked,
    });
    const idle = names(["m3"]);
    try {
      await prisma.vaultAccount.updateMany({
        where: { id: { in: withIt.map((p) => p.account.id) } },
        data: { hasMembership: true },
      });
      await prisma.vaultProfile.updateMany({
        where: { name: { in: idle } },
        data: { active: false },
      });

      // m1 and m2 have it; m3 does too but is switched off; m4-m7 don't.
      const hers = await getMemberVaultForAdmin(SITE, MEMBER, alice);
      expect(hers.membership).toEqual({ with: 2, without: 4 });

      // Bob's share of the same member is m8 alone.
      const his = await getMemberVaultForAdmin(SITE, MEMBER, bob);
      expect(his.membership).toEqual({ with: 1, without: 0 });
    } finally {
      await prisma.vaultAccount.updateMany({
        where: { id: { in: withIt.map((p) => p.account.id) } },
        data: { hasMembership: false },
      });
      await prisma.vaultProfile.updateMany({
        where: { name: { in: idle } },
        data: { active: true },
      });
    }
  });

  it("counts each retailer tab over the runner's share", async () => {
    expect((await getVaultSites(bob)).find((s) => s.siteKey === SITE)?.count).toBe(2);
  });

  /**
   * Every Costco login saved before Costco took full profiles has no profile behind it. It
   * is in no export and on no roster, so this list is how a runner sees who still has to
   * finish one -- and it is scoped like every other read here. The retailer's tab counts
   * them too, or a retailer holding only logins would drop out of the picker altogether.
   */
  it("lists the logins still to be finished, in the runner's share only", async () => {
    const COSTCO = "costco";
    const login = (owner: string, runner: string, name: string) =>
      prisma.vaultAccount.create({
        data: {
          siteKey: COSTCO,
          email: `${PREFIX}${name}@example.com`,
          discordUserId: owner,
          assigneeId: runner,
        },
      });
    await login(MEMBER, BOB, "costco-m");
    await login(OTHER, ALICE, "costco-o");
    // Finished: its profile puts it on the roster instead.
    await profile(MEMBER, BOB, "costco-done", COSTCO);

    const bobsCostco: VaultScope = { sites: [COSTCO], assigneeId: BOB };
    const his = await getUnfinishedLoginsForAdmin(COSTCO, bobsCostco);
    expect(his.map((row) => [row.email, row.assigneeId])).toEqual([
      [`${PREFIX}costco-m@example.com`, BOB],
    ]);

    // Everyone's, by member: scope-test-111 before scope-test-112. Filtered to this test's
    // rows, because the database it runs against may hold real Costco logins of its own.
    const everyone = (await getUnfinishedLoginsForAdmin(COSTCO, {})).filter((row) =>
      row.email.startsWith(PREFIX),
    );
    expect(everyone.map((row) => [row.member, row.email])).toEqual([
      ["scope-test-111", `${PREFIX}costco-m@example.com`],
      ["scope-test-112", `${PREFIX}costco-o@example.com`],
    ]);

    // Bob's tab: his one profile and his one login to finish.
    expect((await getVaultSites(bobsCostco)).find((s) => s.siteKey === COSTCO)?.count).toBe(2);
    // None on Target, where every login here has its profile.
    expect(await getUnfinishedLoginsForAdmin(SITE, bob)).toEqual([]);
  });

  it("keeps each runner's queue to the changes stamped for their bot", async () => {
    const hers = await getPendingChanges(undefined, alice);
    expect(hers.rows.map((row) => row.label)).toEqual([`${PREFIX}m1`]);
    expect(await getPendingChangeCount(bob)).toBe(1);
  });

  /**
   * COVERS: a runner covering a retailer reads every profile and change on it, whoever holds
   * them, so two runners can split a whole list between their bots -- and on their other
   * retailers still only their own. The roster, a member's table, the tab's count and the
   * queue all have to agree, or the export and the page would disagree about the list.
   */
  it("gives a runner covering a retailer everyone's there, and only their own elsewhere", async () => {
    const covering: VaultScope = {
      sites: [SITE, "walmart"],
      assigneeId: ALICE,
      wholeSites: [SITE],
    };
    // On a retailer alice runs but isn't covering, stamped for bob's bot.
    await prisma.vaultChange.create({
      data: {
        assigneeId: BOB,
        siteKey: "walmart",
        entityId: "scope-walmart",
        label: `${PREFIX}walmart`,
        actorDiscordId: MEMBER,
        ownerDiscordId: MEMBER,
        entity: VaultEntity.VAULT_PROFILE,
        action: VaultAction.UPDATE,
      },
    });

    // Filtered to this test's members: the whole retailer includes any real ones too.
    const roster = (await getMembersForSite(SITE, undefined, covering)).filter((m) =>
      [MEMBER, OTHER].includes(m.discordUserId),
    );
    expect(roster.map((m) => m.discordUserId).sort()).toEqual([MEMBER, OTHER].sort());
    expect(roster.find((m) => m.discordUserId === MEMBER)).toMatchObject({
      profileCount: 8,
      runners: [ALICE, BOB],
    });

    expect((await getMemberVaultForAdmin(SITE, MEMBER, covering)).rows).toHaveLength(8);
    expect((await getMemberVaultForAdmin(SITE, OTHER, covering)).rows).toHaveLength(1);

    // The tab counts the whole retailer, exactly as a full admin's everyone-view does.
    const count = async (scope: VaultScope) =>
      (await getVaultSites(scope)).find((s) => s.siteKey === SITE)?.count;
    expect(await count(covering)).toBe(await count({}));

    // Both runners' changes here; not bob's on Walmart, and never the mailbox one.
    const queue = (await getPendingChanges(undefined, covering)).rows
      .map((row) => row.label ?? "")
      .filter((label) => label.startsWith(PREFIX))
      .sort();
    expect(queue).toEqual([`${PREFIX}m1`, `${PREFIX}m8`]);
  });

  it("never shows a runner the mailbox changes, and always shows a full admin's own queue them", async () => {
    const runnerLabels = (await getPendingChanges(undefined, alice)).rows.map((row) => row.label);
    expect(runnerLabels).not.toContain(`${PREFIX}mail`);

    // A full admin's own view: their assignments (none here) plus the unowned mailbox work.
    const own = await getPendingChanges(undefined, {
      assigneeId: "999900000000000129",
      withUnassigned: true,
    });
    expect(own.rows.map((row) => row.label)).toContain(`${PREFIX}mail`);
    expect(own.rows.map((row) => row.label)).not.toContain(`${PREFIX}m1`);
  });
});

describe.skipIf(!canRun)("app passwords, across every retailer", () => {
  const at = (name: string) => `${PREFIX}${name}@example.com`;

  beforeAll(async () => {
    await cleanup();
    await prisma.discordMember.createMany({
      data: [
        { discordUserId: MEMBER, username: `${PREFIX}rowan`, globalName: "Rowan", roles: [] },
        { discordUserId: OTHER, username: `${PREFIX}orla`, roles: [] },
      ],
    });
    const login = (owner: string, email: string, siteKey: string, active = true) =>
      prisma.vaultAccount.create({
        data: { siteKey, email, discordUserId: owner, assigneeId: ALICE, active },
      });
    // Rowan's inbox reads its own codes on two retailers and one forwarded address's.
    await login(MEMBER, at("inbox"), "target");
    await login(MEMBER, at("inbox"), "walmart");
    await login(MEMBER, at("forwarded"), "target");
    // Nothing reads these. The retailer that emails no code, and the login that's off, don't count.
    await login(MEMBER, at("bare"), "walmart");
    await login(MEMBER, at("guest"), "pokemon-center");
    await login(MEMBER, at("off"), "target", false);
    await login(OTHER, at("orla-bare"), "target");

    const password = (owner: string, email: string, lastError: string | null) =>
      prisma.emailCredential.create({
        data: { discordUserId: owner, email, appPasswordEnc: "not-a-real-ciphertext", lastError },
      });
    const inbox = await password(MEMBER, at("inbox"), null);
    await password(OTHER, at("orla"), "Invalid credentials");
    await prisma.emailAlias.createMany({
      data: ["forwarded", "unused"].map((name) => ({
        email: at(name),
        discordUserId: MEMBER,
        credentialId: inbox.id,
      })),
    });
  });
  afterAll(cleanup);

  // Filtered to this test's rows, because the database it runs against may hold others.
  const read = async (options?: Parameters<typeof getMailboxesForAdmin>[0]) => {
    const view = await getMailboxesForAdmin(options);
    return {
      mailboxes: view.mailboxes.filter((m) => m.email.startsWith(PREFIX)),
      missing: view.missing.filter((m) => [MEMBER, OTHER].includes(m.memberId)),
    };
  };

  it("lists what each one covers, the ones that couldn't be signed in to first", async () => {
    const { mailboxes } = await read();
    expect(mailboxes.map((m) => [m.member, m.email])).toEqual([
      [`${PREFIX}orla`, at("orla")],
      ["Rowan", at("inbox")],
    ]);
    expect(mailboxes[1].covers).toEqual([
      { email: at("forwarded"), siteKeys: ["target"] },
      { email: at("inbox"), siteKeys: ["target", "walmart"] },
      { email: at("unused"), siteKeys: [] },
    ]);
  });

  it("lists the addresses with nowhere to read a code from, by member", async () => {
    const { missing } = await read();
    expect(missing).toEqual([
      {
        memberId: MEMBER,
        member: "Rowan",
        addresses: [{ email: at("bare"), siteKeys: ["walmart"] }],
      },
      {
        memberId: OTHER,
        member: `${PREFIX}orla`,
        addresses: [{ email: at("orla-bare"), siteKeys: ["target"] }],
      },
    ]);
  });

  it("finds one by its member, its address or an address it covers", async () => {
    const found = async (...terms: string[]) =>
      (await read({ terms })).mailboxes.map((m) => m.email);
    expect(await found("rowan", PREFIX)).toEqual([at("inbox")]);
    expect(await found(at("forwarded"))).toEqual([at("inbox")]);
    expect(await found("rowan", at("orla"))).toEqual([]);
  });

  it("keeps to one member, and counts only theirs", async () => {
    const view = await getMailboxesForAdmin({ discordUserId: MEMBER });
    expect(view.mailboxes.map((m) => m.email)).toEqual([at("inbox")]);
    expect(view.missing.map((m) => m.memberId)).toEqual([MEMBER]);
    expect([view.failingCount, view.missingCount]).toEqual([0, 1]);
  });
});

async function cleanup() {
  await prisma.emailAlias.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.emailCredential.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.vaultChange.deleteMany({ where: { label: { startsWith: PREFIX } } });
  await prisma.vaultProfile.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.vaultAccount.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.discordMember.deleteMany({
    where: { discordUserId: { in: [MEMBER, OTHER, ALICE, BOB] } },
  });
}
