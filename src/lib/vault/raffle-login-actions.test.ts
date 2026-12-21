/**
 * Adding a raffle-only Target profile, end to end.
 *
 * A raffle-only profile is a login and nothing else, so when one wins, the operator checks it
 * out with the address and card from one of the member's FULL Target profiles. What the save
 * action must hold to, pinned against the real database: no full profile on file, no
 * raffle-only one -- refused, and nothing written; a full profile switched off still counts,
 * since it's the saved details that get used; and one already added stays editable after the
 * member's last full profile is gone.
 *
 * Faked: who is signed in, Next's cache revalidation, and the change log's operator notice.
 * The password is a real ciphertext, under a throwaway key.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/db/client";
import { saveLogin } from "@/lib/vault/actions";
import { decrypt, encrypt, resetKeyringCache } from "@/lib/vault/crypto";

const MEMBER = "999900000000002401";
/** Whose bot their logins run on. */
const RUNNER = "999900000000002402";
const SITE = "target";
const DOMAIN = "raffle-login-spec.example.com";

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

const recorded = vi.hoisted(() => ({ labels: [] as string[] }));
vi.mock("@/lib/vault/audit", () => ({
  recordChange: async (change: { label: string }) => {
    recorded.labels.push(change.label);
  },
  recordBulkChange: async () => {},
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
    select: { id: true, email: true, passwordEnc: true },
  });

async function cleanup() {
  await prisma.vaultProfile.deleteMany({ where: { discordUserId: MEMBER } });
  await prisma.vaultAccount.deleteMany({ where: { discordUserId: MEMBER } });
  await prisma.discordMember.deleteMany({ where: { discordUserId: MEMBER } });
}

describe.skipIf(!canRun)("adding a raffle-only Target profile", () => {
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
    await prisma.discordMember.create({
      data: { discordUserId: MEMBER, username: "rafflespec", roles: [] },
    });
  });

  afterAll(async () => {
    await cleanup();
    process.env = saved;
    resetKeyringCache();
    await prisma.$disconnect();
  });

  it("is refused until the member has a full Target profile, and writes nothing", async () => {
    const result = await saveLogin(
      form({ email: `entry1@${DOMAIN}`, accountPassword: "raffle-pass" }),
    );
    expect(result).toEqual({
      ok: false,
      error:
        "Add a full Target profile first: a raffle-only profile's win is checked out with the address and card from one of your full Target profiles.",
    });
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
    expect(decrypt(login.passwordEnc!, { entity: "vault_account", field: "password" })).toBe(
      "raffle-pass",
    );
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
    expect(decrypt(after.passwordEnc!, { entity: "vault_account", field: "password" })).toBe(
      "new-pass",
    );
  });
});
