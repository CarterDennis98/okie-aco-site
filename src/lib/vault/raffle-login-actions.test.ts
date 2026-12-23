/**
 * Adding raffle-only Target profiles, end to end: one at a time, and pasted as a list.
 *
 * A raffle-only profile is a login and nothing else, so when one wins, the operator checks it
 * out with the address and card from one of the member's FULL Target profiles. What the save
 * action must hold to, pinned against the real database: no full profile on file, no
 * raffle-only one -- refused, and nothing written; a full profile switched off still counts,
 * since it's the saved details that get used; and one already added stays editable after the
 * member's last full profile is gone.
 *
 * The paste box is held to the same rules line by line: the good lines are added, each of the
 * rest comes back by its number and email -- never a password, nor what a line held where its
 * email should have been -- and a paste refused whole adds nothing. One operator notice per
 * paste, a trail row per account.
 *
 * Switching or removing several at once reaches only the member's own raffle-only logins, however
 * the ids were come by: another member's, or the login a full profile signs in with, is left
 * alone.
 *
 * Faked: who is signed in, Next's cache revalidation, and the change log's operator notice.
 * The passwords are real ciphertexts, under a throwaway key.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import {
  addRaffleLogins,
  deleteRaffleLogins,
  saveLogin,
  setRaffleLoginsActive,
} from "@/lib/vault/actions";
import { decrypt, encrypt, resetKeyringCache } from "@/lib/vault/crypto";

const MEMBER = "999900000000002401";
/** Whose bot their logins run on. */
const RUNNER = "999900000000002402";
/** Another member, with a login of their own. */
const OTHER = "999900000000002403";
const SITE = "target";
const DOMAIN = "raffle-login-spec.example.com";
const NEEDS_FULL =
  "Add a full Target profile first: a raffle-only profile's win is checked out with the address and card from one of your full Target profiles.";

vi.mock("@/lib/auth/guard", () => ({
  requireMember: async () => ({
    discordUserId: "999900000000002401",
    username: "rafflespec",
    displayName: "Raffle Spec",
    avatarUrl: null,
    isOg: false,
    isAdmin: false,
    adminSites: [],
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const recorded = vi.hoisted(() => ({
  labels: [] as string[],
  bulk: [] as { labels: string[]; summary: string }[],
}));
vi.mock("@/lib/vault/audit", () => ({
  recordChange: async (change: { label: string }) => {
    recorded.labels.push(change.label);
  },
  recordBulkChange: async (changes: { label: string }[], _actor: string, summary: string) => {
    recorded.bulk.push({ labels: changes.map((change) => change.label).sort(), summary });
  },
  changedFields: () => [],
}));

const canRun = Boolean(process.env.DATABASE_URL);
let saved: NodeJS.ProcessEnv;

/** The raffle-only form as the profiles page submits it. */
function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ siteKey: SITE, raffleOnly: "true", ...fields })) {
    data.set(key, value);
  }
  return data;
}

/** The paste box as the profiles page submits it: the lines exactly as typed. */
function paste(lines: string[], newline = "\n") {
  const data = new FormData();
  data.set("siteKey", SITE);
  data.set("accounts", lines.join(newline));
  return data;
}

/** A full Target profile of the member's, on a login of its own. */
async function fullProfile(active: boolean) {
  const account = await prisma.vaultAccount.create({
    data: { siteKey: SITE, email: `full@${DOMAIN}`, discordUserId: MEMBER, assigneeId: RUNNER },
  });
  return prisma.vaultProfile.create({
    data: {
      siteKey: SITE,
      discordUserId: MEMBER,
      name: "rafflespec - 1",
      profileKey: "rafflespec - 1",
      accountId: account.id,
      active,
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
      cardNumberEnc: encrypt("4242424242424242", {
        entity: "vault_profile",
        field: "card_number",
      }),
      cardCvvEnc: encrypt("123", { entity: "vault_profile", field: "card_cvv" }),
    },
  });
}

const raffleLogins = () =>
  prisma.vaultAccount.findMany({
    where: { discordUserId: MEMBER, raffleOnly: true },
    select: { id: true, email: true, passwordEnc: true, assigneeId: true },
    orderBy: { email: "asc" },
  });

const passwordOf = (enc: string | null) =>
  enc ? decrypt(enc, { entity: "vault_account", field: "password" }) : null;

async function cleanup() {
  const owners = { in: [MEMBER, OTHER] };
  await prisma.vaultProfile.deleteMany({ where: { discordUserId: owners } });
  await prisma.vaultAccount.deleteMany({ where: { discordUserId: owners } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: owners } });
}

describe.skipIf(!canRun)("adding raffle-only Target profiles", () => {
  beforeAll(() => {
    saved = { ...process.env };
    for (const name of Object.keys(process.env)) {
      if (name.startsWith("VAULT_KEY")) delete process.env[name];
    }
    process.env.VAULT_KEY_K1 = randomBytes(32).toString("base64");
    process.env.VAULT_KEY_ACTIVE = "k1";
    resetKeyringCache();
  });

  beforeEach(async () => {
    await cleanup();
    recorded.labels = [];
    recorded.bulk = [];
    await prisma.discordMember.createMany({
      data: [MEMBER, OTHER].map((discordUserId) => ({
        discordUserId,
        username: `rafflespec-${discordUserId.slice(-1)}`,
        roles: [],
      })),
    });
  });

  afterAll(async () => {
    await cleanup();
    process.env = saved;
    resetKeyringCache();
    await prisma.$disconnect();
  });

  describe("one at a time", () => {
    it("is refused until the member has a full Target profile, and writes nothing", async () => {
      const result = await saveLogin(
        form({ email: `entry1@${DOMAIN}`, accountPassword: "raffle-pass" }),
      );
      expect(result).toEqual({ ok: false, error: NEEDS_FULL });
      expect(await raffleLogins()).toEqual([]);
      expect(recorded.labels).toEqual([]);
    });

    it("is taken once they have one, even switched off: its saved details are what get used", async () => {
      await fullProfile(false);
      const result = await saveLogin(
        form({ email: `Entry1@${DOMAIN}`, accountPassword: "raffle-pass" }),
      );
      expect(result).toEqual({ ok: true });
      const [login] = await raffleLogins();
      expect(login.email).toBe(`entry1@${DOMAIN}`);
      expect(passwordOf(login.passwordEnc)).toBe("raffle-pass");
      expect(recorded.labels).toEqual([`entry1@${DOMAIN} (raffle only)`]);
    });

    it("stays editable after their last full profile is gone", async () => {
      const login = await prisma.vaultAccount.create({
        data: {
          siteKey: SITE,
          email: `entry1@${DOMAIN}`,
          discordUserId: MEMBER,
          assigneeId: RUNNER,
          raffleOnly: true,
          passwordEnc: encrypt("old-pass", { entity: "vault_account", field: "password" }),
        },
      });
      const result = await saveLogin(
        form({ loginId: login.id, email: `entry1@${DOMAIN}`, accountPassword: "new-pass" }),
      );
      expect(result).toEqual({ ok: true });
      const [after] = await raffleLogins();
      expect(passwordOf(after.passwordEnc)).toBe("new-pass");
    });
  });

  describe("pasted, several at once", () => {
    it("is refused whole without a full Target profile, and writes nothing", async () => {
      const result = await addRaffleLogins(paste([`one@${DOMAIN}:pass-one`]));
      expect(result).toEqual({ ok: false, error: NEEDS_FULL });
      expect(await raffleLogins()).toEqual([]);
      expect(recorded.bulk).toEqual([]);
    });

    it("adds every good line, in any of the three shapes, and names the rest by line and email", async () => {
      await fullProfile(true);
      await prisma.vaultAccount.create({
        data: {
          siteKey: SITE,
          email: `kept@${DOMAIN}`,
          discordUserId: MEMBER,
          assigneeId: RUNNER,
          raffleOnly: true,
          passwordEnc: encrypt("kept-pass", { entity: "vault_account", field: "password" }),
        },
      });
      await prisma.vaultAccount.create({
        data: {
          siteKey: SITE,
          email: `theirs@${DOMAIN}`,
          discordUserId: OTHER,
          assigneeId: RUNNER,
          raffleOnly: true,
        },
      });

      const result = await addRaffleLogins(
        paste([
          "",
          "# my Target accounts",
          `One@${DOMAIN}:pass:with:colons`,
          `two@${DOMAIN}:::secret-two`,
          `three@${DOMAIN};secret;three`,
          "just some text",
          `hunter2:me@${DOMAIN}`,
          `nopass@${DOMAIN}:`,
          `one@${DOMAIN}:different`,
          `full@${DOMAIN}:x`,
          `kept@${DOMAIN}:x`,
          `theirs@${DOMAIN}:x`,
        ]),
      );

      // Numbered as the box numbers them: the blank line and the note at the top count.
      expect(result).toEqual({
        ok: true,
        added: 3,
        skipped: [
          { line: 6, email: null, problem: "Not an email:password line." },
          { line: 7, email: null, problem: "No valid email before the separator." },
          { line: 8, email: `nopass@${DOMAIN}`, problem: "No password after the email." },
          { line: 9, email: `one@${DOMAIN}`, problem: "Already further up the list." },
          {
            line: 10,
            email: `full@${DOMAIN}`,
            problem:
              "That email is already on one of your Target profiles, which is entered in raffles as it is.",
          },
          {
            line: 11,
            email: `kept@${DOMAIN}`,
            problem: "You already have that email as a raffle-only profile.",
          },
          { line: 12, email: `theirs@${DOMAIN}`, problem: "That account email is already in use." },
        ],
      });
      // Nothing pasted comes back but the addresses: not a password, and not the password-first
      // line's "email".
      const answer = JSON.stringify(result);
      for (const secret of [
        "pass:with:colons",
        "secret-two",
        "secret;three",
        "hunter2",
        "different",
      ]) {
        expect(answer).not.toContain(secret);
      }

      const logins = await raffleLogins();
      expect(logins.map((login) => [login.email, passwordOf(login.passwordEnc)])).toEqual([
        [`kept@${DOMAIN}`, "kept-pass"],
        [`one@${DOMAIN}`, "pass:with:colons"],
        [`three@${DOMAIN}`, "secret;three"],
        [`two@${DOMAIN}`, "secret-two"],
      ]);
      expect(logins.every((login) => login.assigneeId)).toBe(true);
      expect(recorded.bulk).toEqual([
        {
          labels: [
            `one@${DOMAIN} (raffle only)`,
            `three@${DOMAIN} (raffle only)`,
            `two@${DOMAIN} (raffle only)`,
          ],
          summary: "added 3 target raffle-only accounts",
        },
      ]);
      expect(recorded.labels).toEqual([]);
    });

    it("reads a paste with Windows line endings the same way", async () => {
      await fullProfile(true);
      const result = await addRaffleLogins(
        paste(["", `crlf@${DOMAIN}:pass`, "no separator"], "\r\n"),
      );
      expect(result).toEqual({
        ok: true,
        added: 1,
        skipped: [{ line: 3, email: null, problem: "Not an email:password line." }],
      });
      const [login] = await raffleLogins();
      expect(passwordOf(login.passwordEnc)).toBe("pass");
    });

    it("refuses an empty paste and one past 1,000 lines, and takes 1,000", async () => {
      await fullProfile(true);
      expect(await addRaffleLogins(paste(["", "  ", "# only a note"]))).toEqual({
        ok: false,
        error: "Paste at least one account: one email:password per line.",
      });
      const lines = Array.from({ length: 1001 }, (_, i) => `bulk${i}@${DOMAIN}:pass-${i}`);
      expect(await addRaffleLogins(paste(lines))).toEqual({
        ok: false,
        error: "That's 1,001 lines. Paste up to 1,000 at a time.",
      });
      expect(await raffleLogins()).toEqual([]);
      expect(recorded.bulk).toEqual([]);

      // All in one go: a thousand passwords encrypted, and one insert.
      expect(await addRaffleLogins(paste(lines.slice(0, 1000)))).toEqual({
        ok: true,
        added: 1000,
        skipped: [],
      });
      const added = await raffleLogins();
      expect(added).toHaveLength(1000);
      expect(
        passwordOf(added.find((login) => login.email === `bulk999@${DOMAIN}`)!.passwordEnc),
      ).toBe("pass-999");
      expect(recorded.bulk.map((change) => change.summary)).toEqual([
        "added 1000 target raffle-only accounts",
      ]);
    });
  });

  describe("several at once", () => {
    const ids = (list: string[], fields: Record<string, string> = {}) => {
      const data = new FormData();
      for (const id of list) data.append("loginId", id);
      for (const [key, value] of Object.entries(fields)) data.set(key, value);
      return data;
    };

    /** Two of theirs, one more already off, a full profile's login, and someone else's. */
    async function someLogins() {
      const profile = await fullProfile(true);
      const make = (owner: string, local: string, active = true) =>
        prisma.vaultAccount.create({
          data: {
            siteKey: SITE,
            email: `${local}@${DOMAIN}`,
            discordUserId: owner,
            assigneeId: RUNNER,
            raffleOnly: true,
            active,
          },
          select: { id: true },
        });
      const [one, two, off, theirs] = await Promise.all([
        make(MEMBER, "one"),
        make(MEMBER, "two"),
        make(MEMBER, "off", false),
        make(OTHER, "theirs"),
      ]);
      return { all: [one.id, two.id, off.id, theirs.id, profile.accountId], one, off, theirs };
    }
    const activeEmails = async () =>
      (
        await prisma.vaultAccount.findMany({
          where: { discordUserId: { in: [MEMBER, OTHER] }, active: true },
          select: { email: true },
          orderBy: { email: "asc" },
        })
      ).map((login) => login.email.split("@")[0]);

    it("switches off only their own raffle-only ones that are on", async () => {
      const { all } = await someLogins();
      expect(await setRaffleLoginsActive(ids(all, { active: "false" }))).toEqual({ ok: true });
      expect(await activeEmails()).toEqual(["full", "theirs"]);
      expect(recorded.bulk).toEqual([
        {
          labels: [`one@${DOMAIN} (raffle only)`, `two@${DOMAIN} (raffle only)`],
          summary: "disabled 2 raffle-only accounts",
        },
      ]);

      // Nothing left to change: nothing to tell the runner.
      expect(await setRaffleLoginsActive(ids(all, { active: "false" }))).toEqual({ ok: true });
      expect(recorded.bulk).toHaveLength(1);
    });

    it("switches them back on", async () => {
      const { off } = await someLogins();
      expect(await setRaffleLoginsActive(ids([off.id], { active: "true" }))).toEqual({ ok: true });
      expect(await activeEmails()).toEqual(["full", "off", "one", "theirs", "two"]);
      expect(recorded.bulk.map((change) => change.summary)).toEqual([
        "enabled 1 raffle-only account",
      ]);
    });

    it("removes only their own raffle-only ones", async () => {
      const { all, theirs } = await someLogins();
      expect(await deleteRaffleLogins(ids(all))).toEqual({ ok: true });
      expect(await activeEmails()).toEqual(["full", "theirs"]);
      expect(await raffleLogins()).toEqual([]);
      expect(recorded.bulk.map((change) => change.summary)).toEqual([
        "removed 3 raffle-only accounts",
      ]);

      expect(await deleteRaffleLogins(ids([theirs.id]))).toEqual({
        ok: false,
        error: "Not found.",
      });
      expect(await activeEmails()).toEqual(["full", "theirs"]);
    });
  });
});
