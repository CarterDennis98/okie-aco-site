/**
 * Several profiles on one Topps login, end to end.
 *
 * One account per address with up to five cards on it is how Topps is run (profilesPerAccount in
 * sites.ts), and what only the actions and the database can decide is pinned here: adding a card
 * joins the login and keeps its password; the sixth is refused, even when two arrive at once; a
 * login's new password is a change to every profile on it; an email edit moves one profile --
 * onto another of their logins, off to a login of its own, or, when asked, renames the login for
 * all of them; a login outlives the profiles taken off it until the last; a move between runners
 * takes the whole login; and an import tells a login's profiles apart by card.
 *
 * Faked: who is signed in (the guard reads a session cookie that can't exist outside a request),
 * Next's cache revalidation, and the recording of changes -- which would otherwise post to the
 * real vault webhook the local .env points at. The secrets are real ciphertexts, so the keyring is
 * needed as well as the database.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import { RUNNER_ROLES } from "@/lib/auth/admin-scope";
import { deleteProfiles, saveProfile } from "@/lib/vault/actions";
import { assignProfiles } from "@/lib/vault/assign-actions";
import { toAycdProfile } from "@/lib/vault/aycd";
import { decrypt, encrypt } from "@/lib/vault/crypto";
import { importProfileFile } from "@/lib/vault/import-actions";

const MEMBER = "999900000000002901";
const OTHER = "999900000000002902";
const RUNNER = "999900000000002903";
const OTHER_RUNNER = "999900000000002904";
const SITE = "topps";
const DOMAIN = "shared-login-spec.example.com";

const viewer = {
  discordUserId: "999900000000002901",
  username: "sharespec",
  displayName: "Share Spec",
  avatarUrl: null,
  isOg: false,
  isAdmin: false,
  adminSites: [],
};
vi.mock("@/lib/auth/guard", () => ({
  requireMember: async () => viewer,
  requireAdmin: async () => ({ ...viewer, isAdmin: true, adminSites: "all" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

type Recorded = {
  entityId: string;
  action: string;
  label: string;
  assigneeId: string | null;
  fields?: string[];
};
const recorded = vi.hoisted(() => ({ changes: [] as Recorded[], notices: [] as string[] }));
vi.mock("@/lib/vault/audit", async (original) => ({
  ...(await original<typeof import("@/lib/vault/audit")>()),
  recordChange: async (change: Recorded) => {
    recorded.changes.push(change);
    recorded.notices.push(change.label);
  },
  recordBulkChange: async (changes: Recorded[], _actor: string, summary: string) => {
    recorded.changes.push(...changes);
    recorded.notices.push(summary);
  },
}));

const canRun = Boolean(process.env.DATABASE_URL && process.env.VAULT_KEY_ACTIVE);

/** Luhn-valid test numbers, told apart by their last four. */
const CARDS = [
  "4242424242424242",
  "4000056655665556",
  "5555555555554444",
  "5105105105105100",
  "4111111111111111",
  "4012888888881881",
];

/** What was recorded, as "carter - 2 UPDATE account password". */
const changes = () =>
  recorded.changes
    .map((c) => [c.label, c.action, ...(c.fields ?? [])].join(" "))
    .sort((a, b) => a.localeCompare(b));

async function login(
  local: string,
  { owner = MEMBER, runner = RUNNER, password = "old-pass" as string | null } = {},
) {
  return prisma.vaultAccount.create({
    data: {
      siteKey: SITE,
      email: `${local}@${DOMAIN}`,
      discordUserId: owner,
      assigneeId: runner,
      passwordEnc: password
        ? encrypt(password, { entity: "vault_account", field: "password" })
        : null,
    },
    select: { id: true, email: true },
  });
}

/** A profile already on a login, straight into the database. */
async function profileOn(
  accountId: string,
  name: string,
  { card = 0, owner = MEMBER, site = SITE } = {},
) {
  const row = await prisma.vaultProfile.create({
    data: {
      siteKey: site,
      discordUserId: owner,
      name,
      profileKey: name,
      accountId,
      firstName: "Test",
      lastName: "Member",
      shipLine1: "1 Main St",
      shipCity: "Tulsa",
      shipState: "OK",
      shipPostalCode: "74103",
      cardBrand: CARDS[card].startsWith("5") ? "Mastercard" : "Visa",
      cardLast4: CARDS[card].slice(-4),
      cardExpMonth: "12",
      cardExpYear: "2030",
      cardNumberEnc: encrypt(CARDS[card], { entity: "vault_profile", field: "card_number" }),
      cardCvvEnc: encrypt("123", { entity: "vault_profile", field: "card_cvv" }),
    },
    select: { id: true },
  });
  return row.id;
}

/** The add form as a member would submit it, minus whatever `over` changes. */
function form(over: Record<string, string>) {
  const data = new FormData();
  const fields: Record<string, string> = {
    siteKey: SITE,
    firstName: "Test",
    lastName: "Member",
    shipLine1: "1 Main St",
    shipCity: "Tulsa",
    shipState: "OK",
    shipPostalCode: "74103",
    sameBillingAndShipping: "on",
    matchNameOnCardAndAddress: "on",
    cardNumber: CARDS[1],
    cardCvv: "123",
    cardExpMonth: "12",
    cardExpYear: "2030",
    ...over,
  };
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

/** An edit that leaves everything as profileOn wrote it, but for `over`. */
const edit = (profileId: string, over: Record<string, string>) =>
  saveProfile(form({ profileId, cardNumber: "", cardCvv: "", ...over }));

/** The member's Topps logins, each with its password and the profiles on it. */
async function logins() {
  const rows = await prisma.vaultAccount.findMany({
    where: { discordUserId: MEMBER, siteKey: SITE },
    orderBy: { email: "asc" },
    select: {
      email: true,
      passwordEnc: true,
      profiles: { select: { name: true }, orderBy: { name: "asc" } },
    },
  });
  return Object.fromEntries(
    rows.map((row) => [
      row.email.split("@")[0],
      {
        password:
          row.passwordEnc &&
          decrypt(row.passwordEnc, { entity: "vault_account", field: "password" }),
        on: row.profiles.map((profile) => profile.name),
      },
    ]),
  );
}

async function cleanup() {
  const owners = { in: [MEMBER, OTHER, RUNNER, OTHER_RUNNER] };
  await prisma.adminAudit.deleteMany({ where: { actorDiscordId: MEMBER } });
  await prisma.vaultChange.deleteMany({ where: { ownerDiscordId: owners } });
  await prisma.vaultProfile.deleteMany({ where: { discordUserId: owners } });
  await prisma.vaultAccount.deleteMany({ where: { discordUserId: owners } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: owners } });
}

describe.skipIf(!canRun)("profiles sharing a login", () => {
  beforeEach(async () => {
    await cleanup();
    recorded.changes = [];
    recorded.notices = [];
    await prisma.discordMember.createMany({
      data: [
        { discordUserId: MEMBER, username: "sharespec", roles: [] },
        { discordUserId: OTHER, username: "sharespec-other", roles: [] },
        // Both run Topps, as Crisp does.
        { discordUserId: RUNNER, username: "sharespec-runner", roles: [RUNNER_ROLES.topps] },
        { discordUserId: OTHER_RUNNER, username: "sharespec-two", roles: [RUNNER_ROLES.topps] },
      ],
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  describe("adding a card", () => {
    it("goes on the login its email names, keeping the password and leaving the others alone", async () => {
      const account = await login("one");
      await profileOn(account.id, "sharespec");

      expect(await saveProfile(form({ email: account.email }))).toEqual({ ok: true });

      expect(await logins()).toEqual({
        one: { password: "old-pass", on: ["sharespec", "sharespec - 2"] },
      });
      // One new profile for the runner to load, and nothing else: no login was finished.
      expect(changes()).toEqual(["sharespec - 2 CREATE"]);
    });

    it("takes a password typed again as the account's, so a change to every profile on it", async () => {
      const account = await login("one");
      const first = await profileOn(account.id, "sharespec");
      await prisma.vaultProfileError.create({
        data: { profileId: first, flaggedBy: RUNNER, note: "wrong password" },
      });

      const added = await saveProfile(form({ email: account.email, accountPassword: "new-pass" }));
      expect(added).toEqual({ ok: true });

      expect((await logins()).one.password).toBe("new-pass");
      expect(changes()).toEqual(["sharespec - 2 CREATE", "sharespec UPDATE account password"]);
      expect(recorded.notices).toEqual([
        "added topps profile `sharespec - 2` and changed the login it shares with 1 other",
      ]);
      // The error it was flagged with may well have been this password.
      expect(
        await prisma.vaultProfileError.count({ where: { profileId: first, clearedAt: null } }),
      ).toBe(0);
    });

    it("asks for a password when the login has none to reuse", async () => {
      const account = await login("one", { password: null });
      await profileOn(account.id, "sharespec");
      expect(await saveProfile(form({ email: account.email }))).toEqual({
        ok: false,
        error: "Enter the retailer account password.",
      });
    });

    it("refuses a sixth, and someone else's login", async () => {
      const full = await login("full");
      for (let i = 0; i < 5; i++) await profileOn(full.id, `sharespec - ${i + 1}`, { card: i });
      const sixth = await saveProfile(form({ email: full.email, cardNumber: CARDS[5] }));
      expect(sixth).toMatchObject({ ok: false });
      expect((sixth as { error: string }).error).toMatch(/already has 5 profiles/);

      const theirs = await login("theirs", { owner: OTHER });
      expect(await saveProfile(form({ email: theirs.email }))).toEqual({
        ok: false,
        error: "That account email is already in use.",
      });
      expect(recorded.changes).toEqual([]);
    });

    it("leaves every other retailer at one, in the database itself", async () => {
      const elsewhere = await prisma.vaultAccount.create({
        data: {
          siteKey: "walmart",
          email: `walmart@${DOMAIN}`,
          discordUserId: MEMBER,
          assigneeId: RUNNER,
        },
        select: { id: true },
      });
      await profileOn(elsewhere.id, "sharespec", { site: "walmart" });
      await expect(
        profileOn(elsewhere.id, "sharespec - 2", { site: "walmart", card: 1 }),
      ).rejects.toMatchObject({ code: "P2002" });
    });
  });

  describe("changing an email", () => {
    it("moves a profile onto another of their logins, and drops the one it leaves empty", async () => {
      const real = await login("buyer", { password: "real-pass" });
      const dotted = await login("b.uyer", { password: "dotted-pass" });
      await profileOn(real.id, "sharespec");
      const second = await profileOn(dotted.id, "sharespec - 2", { card: 1 });

      expect(await edit(second, { email: real.email })).toEqual({ ok: true });

      // No password typed: the account it joined already has the right one.
      expect(await logins()).toEqual({
        buyer: { password: "real-pass", on: ["sharespec", "sharespec - 2"] },
      });
      expect(changes()).toEqual(["sharespec - 2 UPDATE account email"]);
    });

    it("hands the profile over when another runner holds the login it joins", async () => {
      const theirs = await login("buyer", { runner: OTHER_RUNNER });
      const dotted = await login("b.uyer");
      await profileOn(theirs.id, "sharespec");
      const second = await profileOn(dotted.id, "sharespec - 2", { card: 1 });
      const waiting = await prisma.vaultChange.create({
        data: {
          actorDiscordId: MEMBER,
          ownerDiscordId: MEMBER,
          entity: "VAULT_PROFILE",
          entityId: second,
          action: "UPDATE",
          siteKey: SITE,
          assigneeId: RUNNER,
        },
        select: { id: true },
      });

      expect(await edit(second, { email: theirs.email })).toEqual({ ok: true });

      expect(recorded.changes.map((c) => [c.action, c.assigneeId])).toEqual([
        ["UPDATE", OTHER_RUNNER],
        ["UNASSIGN", RUNNER],
        ["ASSIGN", OTHER_RUNNER],
      ]);
      // An edit still waiting to be loaded goes with it.
      expect(
        (await prisma.vaultChange.findUniqueOrThrow({ where: { id: waiting.id } })).assigneeId,
      ).toBe(OTHER_RUNNER);
    });

    it("takes a profile to a login of its own, which needs a password, and leaves the rest", async () => {
      const account = await login("one");
      await profileOn(account.id, "sharespec");
      const second = await profileOn(account.id, "sharespec - 2", { card: 1 });

      expect(await edit(second, { email: `two@${DOMAIN}` })).toEqual({
        ok: false,
        error: "Enter the password for that account.",
      });
      expect(await edit(second, { email: `two@${DOMAIN}`, accountPassword: "two-pass" })).toEqual({
        ok: true,
      });

      expect(await logins()).toEqual({
        one: { password: "old-pass", on: ["sharespec"] },
        two: { password: "two-pass", on: ["sharespec - 2"] },
      });
      // Still with the runner it had: the new login is as much theirs as the old one.
      const made = await prisma.vaultAccount.findFirstOrThrow({
        where: { email: `two@${DOMAIN}` },
      });
      expect(made.assigneeId).toBe(RUNNER);
      expect(changes()).toEqual(["sharespec - 2 UPDATE account password account email"]);
    });

    it("renames the login for everyone on it when asked to", async () => {
      const account = await login("typo");
      await profileOn(account.id, "sharespec");
      const second = await profileOn(account.id, "sharespec - 2", { card: 1 });

      expect(await edit(second, { email: `fixed@${DOMAIN}`, emailForAll: "on" })).toEqual({
        ok: true,
      });

      expect(await logins()).toEqual({
        fixed: { password: "old-pass", on: ["sharespec", "sharespec - 2"] },
      });
      expect(changes()).toEqual([
        "sharespec - 2 UPDATE account email",
        "sharespec UPDATE account email",
      ]);
    });

    it("won't rename a login to the email of another of theirs", async () => {
      const account = await login("one");
      await profileOn(account.id, "sharespec");
      const second = await profileOn(account.id, "sharespec - 2", { card: 1 });
      // Added in another tab, after the page this save came from was drawn.
      await profileOn((await login("two")).id, "sharespec - 3", { card: 2 });

      expect(await edit(second, { email: `two@${DOMAIN}`, emailForAll: "on" })).toEqual({
        ok: false,
        error: "You already have a Topps login for that email. Reload the page.",
      });
      expect((await logins()).one.on).toEqual(["sharespec", "sharespec - 2"]);
      expect(recorded.changes).toEqual([]);
    });

    it("renames a login the profile has to itself, as it always did", async () => {
      const account = await login("typo");
      const only = await profileOn(account.id, "sharespec");
      expect(await edit(only, { email: `fixed@${DOMAIN}` })).toEqual({ ok: true });
      expect(await logins()).toEqual({ fixed: { password: "old-pass", on: ["sharespec"] } });
      expect(changes()).toEqual(["sharespec UPDATE account email"]);
    });

    /**
     * The five is counted, not a constraint, so it only holds because whoever adds to a login holds
     * it first (holdLogins). Two moves rather than two adds: adds made at once also pick the same
     * profile name, and it's the name that would stop one of them.
     */
    it("lets one in when two move onto the last place at once", async () => {
      const account = await login("one");
      for (let i = 0; i < 4; i++) await profileOn(account.id, `sharespec - ${i + 1}`, { card: i });
      const arriving = await Promise.all(
        ["two", "three"].map(async (local, i) =>
          profileOn((await login(local)).id, `sharespec - ${i + 5}`, { card: 4 + i }),
        ),
      );

      const results = await Promise.all(arriving.map((id) => edit(id, { email: account.email })));
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.find((result) => !result.ok)).toMatchObject({
        error: expect.stringMatching(/already has 5 profiles/),
      });
      expect((await logins()).one.on).toHaveLength(5);
    });

    it("refuses a login that's full, and someone else's", async () => {
      const full = await login("full");
      for (let i = 0; i < 5; i++) await profileOn(full.id, `sharespec - ${i + 1}`, { card: i });
      const own = await login("own");
      const sixth = await profileOn(own.id, "sharespec - 6", { card: 5 });
      const theirs = await login("theirs", { owner: OTHER });

      expect(await edit(sixth, { email: full.email })).toMatchObject({ ok: false });
      expect(await edit(sixth, { email: theirs.email })).toEqual({
        ok: false,
        error: "That account email is already in use.",
      });
      expect((await logins()).own.on).toEqual(["sharespec - 6"]);
      expect(recorded.changes).toEqual([]);
    });
  });

  it("records a new password against every profile on the login, and clears what each had failed", async () => {
    const account = await login("one");
    const first = await profileOn(account.id, "sharespec");
    const second = await profileOn(account.id, "sharespec - 2", { card: 1 });

    expect(await edit(second, { email: account.email, accountPassword: "new-pass" })).toEqual({
      ok: true,
    });

    expect((await logins()).one.password).toBe("new-pass");
    expect(changes()).toEqual([
      "sharespec - 2 UPDATE account password",
      "sharespec UPDATE account password",
    ]);
    const cleared = await prisma.vaultProfile.findMany({
      where: { id: { in: [first, second] } },
      select: { failuresClearedAt: true },
    });
    expect(cleared.every((profile) => profile.failuresClearedAt !== null)).toBe(true);
  });

  it("keeps an edit of anything else to the profile it was made on", async () => {
    const account = await login("one");
    const first = await profileOn(account.id, "sharespec");
    const second = await profileOn(account.id, "sharespec - 2", { card: 1 });

    expect(await edit(second, { email: account.email, shipLine1: "2 Elm St" })).toEqual({
      ok: true,
    });

    expect(changes()).toEqual(["sharespec - 2 UPDATE shipLine1"]);
    const untouched = await prisma.vaultProfile.findUniqueOrThrow({ where: { id: first } });
    expect(untouched).toMatchObject({ shipLine1: "1 Main St", failuresClearedAt: null });
  });

  it("deletes a login with the last profile on it, and not before", async () => {
    const account = await login("one");
    const ids = [
      await profileOn(account.id, "sharespec"),
      await profileOn(account.id, "sharespec - 2", { card: 1 }),
    ];
    const remove = (id: string) => {
      const data = new FormData();
      data.append("profileId", id);
      return deleteProfiles(data);
    };

    expect(await remove(ids[0])).toEqual({ ok: true, removed: 1 });
    expect(await logins()).toEqual({ one: { password: "old-pass", on: ["sharespec - 2"] } });
    expect(await remove(ids[1])).toEqual({ ok: true, removed: 1 });
    expect(await logins()).toEqual({});
  });

  it("moves the whole login to a runner, a line for each profile", async () => {
    const account = await login("one");
    await profileOn(account.id, "sharespec");
    await profileOn(account.id, "sharespec - 2", { card: 1 });

    const data = new FormData();
    data.set("siteKey", SITE);
    data.set("assigneeId", OTHER_RUNNER);
    data.append("accountId", account.id);
    expect(await assignProfiles(data)).toEqual({ ok: true, moved: 2 });

    expect(recorded.changes.map((c) => [c.label, c.action, c.assigneeId])).toEqual([
      ["sharespec", "UNASSIGN", RUNNER],
      ["sharespec", "ASSIGN", OTHER_RUNNER],
      ["sharespec - 2", "UNASSIGN", RUNNER],
      ["sharespec - 2", "ASSIGN", OTHER_RUNNER],
    ]);
    expect(recorded.notices[0]).toMatch(/^moved 2 topps profiles to /);
  });

  describe("importing", () => {
    const row = (local: string, card: number) =>
      toAycdProfile({
        id: `spec-${local}-${card}`,
        siteKey: SITE,
        name: `${local} ${card}`,
        email: `${local}@${DOMAIN}`,
        firstName: "Test",
        lastName: "Member",
        phone: "4055550123",
        shipLine1: "1 Main St",
        shipLine2: null,
        shipCity: "Tulsa",
        shipState: "OK",
        shipPostalCode: "74103",
        shipCountry: "US",
        sameBillingAndShipping: true,
        billFirstName: null,
        billLastName: null,
        billLine1: null,
        billLine2: null,
        billCity: null,
        billState: null,
        billPostalCode: null,
        billCountry: null,
        onlyCheckoutOnce: false,
        matchNameOnCardAndAddress: true,
        cardBrand: "Visa",
        cardNumber: CARDS[card],
        cardCvv: "123",
        cardExpMonth: "12",
        cardExpYear: "2030",
      });

    const upload = (rows: ReturnType<typeof row>[], passwords: Record<string, string> = {}) => {
      const data = new FormData();
      data.set("siteKey", SITE);
      data.set("profiles", new File([JSON.stringify(rows)], "profiles.json"));
      const lines = Object.entries(passwords).map(([local, pw]) => `${local}@${DOMAIN}:${pw}`);
      if (lines.length > 0) data.set("accounts", new File([lines.join("\n")], "accounts.txt"));
      return importProfileFile(data);
    };

    it("puts a repeated email on one login, and matches each by card the next time", async () => {
      // One of theirs already, so new logins go to the runner who has it.
      await login("seed");
      const file = [row("one", 0), row("one", 1), row("one", 2)];
      expect(await upload(file, { one: "one-pass" })).toMatchObject({
        ok: true,
        created: 3,
        updated: 0,
        skipped: 0,
      });
      const before = (await logins()).one;
      expect(before).toMatchObject({ password: "one-pass" });
      expect(before.on).toHaveLength(3);

      // In another order, and with one more card.
      const again = await upload([row("one", 3), file[2], file[0], file[1]]);
      expect(again).toMatchObject({ ok: true, created: 1, updated: 3, skipped: 0 });
      expect((await logins()).one.on).toHaveLength(4);
    });

    it("stops at five, and says which rows didn't fit", async () => {
      await login("seed");
      const result = await upload(
        CARDS.map((_, card) => row("one", card)),
        { one: "one-pass" },
      );
      expect(result).toMatchObject({ ok: true, created: 5, skipped: 1 });
      const [issue] = (result as { issues: { name: string; problem: string }[] }).issues;
      expect(issue.name).toBe("one 5");
      expect(issue.problem).toMatch(/already has 5 profiles/);
    });

    it("records a supplied password against the profiles on the login that weren't in the file", async () => {
      const account = await login("one");
      await profileOn(account.id, "sharespec");
      await profileOn(account.id, "sharespec - 2", { card: 1 });

      const result = await upload([row("one", 1)], { one: "new-pass" });
      expect(result).toMatchObject({ ok: true, created: 0, updated: 1 });
      expect((await logins()).one.password).toBe("new-pass");
      expect(changes()).toEqual([
        "sharespec - 2 UPDATE imported from AYCD",
        "sharespec UPDATE account password",
      ]);
    });

    it("names an address once, however many of its profiles it held back", async () => {
      await login("seed");
      expect(await upload([row("one", 0), row("one", 1)])).toMatchObject({
        ok: true,
        created: 0,
        skipped: 2,
        needPassword: [`one@${DOMAIN}`],
      });
    });
  });
});
