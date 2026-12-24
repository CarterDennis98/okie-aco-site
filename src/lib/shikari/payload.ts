import "server-only";

import { prisma } from "@/db/client";
import { loadMailboxCoverage, mailboxFor } from "@/db/queries/email-coverage";
import { getSetsInLine, getSkusForProfiles } from "@/db/queries/products";
import { getRaffleEntries, getRaffles } from "@/db/queries/raffles";
import { SHIKARI_SITE } from "@/db/queries/shikari";
import { VaultAction, VaultEntity } from "@/generated/prisma/enums";
import { MISC_LINE } from "@/lib/products/misc-line";
import { rafflesByLogin, rafflesByProfile } from "@/lib/raffles/entries";
import { runsMiscLine, type ShikariInstanceConfig } from "@/lib/shikari/config";
import type {
  AbsentReason,
  CatalogProduct,
  DesiredInstance,
  DesiredProfile,
  DesiredRaffleLogin,
  KnownLogin,
  KnownProfile,
  ShikariAddress,
  ShikariMailbox,
} from "@/lib/shikari/types";
import { exportPhone } from "@/lib/vault/aycd";
import { normalizeExpiry } from "@/lib/vault/card";
import { decrypt } from "@/lib/vault/crypto";
import { providerForEmail } from "@/lib/vault/email-providers";
import { NO_OPEN_ERROR } from "@/lib/vault/profile-errors";
import { normalizePhone } from "@/lib/vault/profile-input";

/**
 * What Shikari should hold, according to the vault -- secrets included.
 *
 * The SECOND door secrets leave by, beside the AYCD export route, and built the same way:
 * the operator's own assignments only, every member's share recorded in `vault_exports` BEFORE
 * anything is decrypted, and nothing logged. What goes back is the vault's view of each profile
 * -- card, address, password, mailbox, products and the qty of each -- for the operator's
 * browser to write into a backup it never uploads.
 *
 * EVERYONE'S: every active Target profile on the operator's bot, whoever's it is and however
 * many they have. One Shikari runs them all since 2026-12-24. Until then there were several,
 * each with its own members and its own side of a main/backup split.
 *
 * The Miscellaneous line's products go only when Shikari is set to run the line (runsMiscLine),
 * flagged, for the builder's task group of their own. Otherwise none of them do -- the line is
 * Valor's then -- and a profile that picked only from the line goes out picking nothing.
 * Valor's export builds the line either way: which bot runs a drop of it is the operator's
 * call, made when starting tasks, since a product started on both is a member checked out twice.
 *
 * Every raffle on the site goes out, with the raffles each profile is entered in, for the
 * builder's raffle groups. So do the members' RAFFLE-ONLY logins (VaultAccount.raffleOnly) --
 * the operator's, switched on -- each with its password, mailbox and the raffles it's entered
 * in, for the builder's account-only entries. They're counted in `vault_exports` with the rest.
 */

export type PayloadResult = { ok: true; instance: DesiredInstance } | { ok: false; error: string };

/** Changes that earn a Wipe Account task. A move between runners edits nothing. */
const WIPE_ACTIONS = [VaultAction.CREATE, VaultAction.UPDATE, VaultAction.ACTIVATE];

const digits = (phone: string) => normalizePhone(phone) ?? phone.replace(/\D/g, "");

/** The order every page lists profiles in, and a member's logins. */
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export async function buildShikariPayload(
  operatorId: string,
  config: Pick<ShikariInstanceConfig, "sections">,
): Promise<PayloadResult> {
  const [rows, logins] = await Promise.all([
    prisma.vaultProfile.findMany({
      where: {
        siteKey: SHIKARI_SITE,
        active: true,
        // Not one flagged with an error until its member fixes it: it leaves the backup the way
        // a switched-off one does, and the review says why. See lib/vault/profile-errors.ts.
        ...NO_OPEN_ERROR,
        account: { assigneeId: operatorId },
      },
      include: {
        account: { select: { id: true, email: true, passwordEnc: true } },
        member: { select: { username: true, globalName: true } },
      },
    }),
    prisma.vaultAccount.findMany({
      where: {
        siteKey: SHIKARI_SITE,
        raffleOnly: true,
        active: true,
        assigneeId: operatorId,
      },
      select: {
        id: true,
        email: true,
        passwordEnc: true,
        discordUserId: true,
        member: { select: { username: true, globalName: true } },
      },
    }),
  ]);
  type Row = (typeof rows)[number];
  type LoginRow = (typeof logins)[number];
  rows.sort((a, b) => collator.compare(a.name, b.name));
  logins.sort((a, b) => collator.compare(a.email, b.email));

  if (rows.length === 0 && logins.length === 0) {
    return { ok: false, error: "There are no active Target profiles on your bot to export." };
  }

  // Audited BEFORE anything is decrypted, one row per member -- the same shape the AYCD route
  // writes for a multi-member export, so the table answers "whose credentials left, when, and
  // in what" for this door too.
  // A member's raffle-only logins are accounts going out with no profile, counted with the rest.
  const perMember = new Map<string, { profiles: Row[]; logins: LoginRow[] }>();
  const of = (id: string) => {
    const mine = perMember.get(id) ?? { profiles: [], logins: [] };
    perMember.set(id, mine);
    return mine;
  };
  for (const row of rows) of(row.discordUserId).profiles.push(row);
  for (const login of logins) of(login.discordUserId).logins.push(login);
  await prisma.vaultExport.createMany({
    data: [...perMember].map(([discordUserId, mine]) => ({
      actorDiscordId: operatorId,
      siteKey: SHIKARI_SITE,
      format: "shikari",
      scope: "instance",
      targetDiscordId: discordUserId,
      profileCount: mine.profiles.length,
      accountCount:
        mine.profiles.filter((r) => r.account.passwordEnc).length +
        mine.logins.filter((l) => l.passwordEnc).length,
    })),
  });

  const accountToProfile = new Map(rows.map((r) => [r.account.id, r.id]));
  const [
    coverage,
    { skus, qty, catalog },
    pending,
    knownRead,
    miscSets,
    raffles,
    entries,
    knownLoginRows,
  ] = await Promise.all([
    // Unscoped, like every other coverage read: an alias row is unique globally.
    loadMailboxCoverage(),
    getSkusForProfiles(
      SHIKARI_SITE,
      rows.map((r) => ({ id: r.id, discordUserId: r.discordUserId })),
    ),
    prisma.vaultChange.findMany({
      where: {
        appliedAt: null,
        siteKey: SHIKARI_SITE,
        action: { in: WIPE_ACTIONS },
        OR: [
          { entity: VaultEntity.VAULT_PROFILE, entityId: { in: rows.map((r) => r.id) } },
          { entity: VaultEntity.VAULT_ACCOUNT, entityId: { in: [...accountToProfile.keys()] } },
        ],
      },
      orderBy: { at: "asc" },
      select: { entity: true, entityId: true, action: true, fields: true },
    }),
    // Every Target profile on file, any runner's: what says why a profile in the backup doesn't
    // run here -- or that the site has never heard of it.
    prisma.vaultProfile.findMany({
      where: { siteKey: SHIKARI_SITE },
      select: {
        name: true,
        active: true,
        account: { select: { email: true, assigneeId: true } },
        // Whether it has an open error: one more reason it doesn't run here.
        errors: { where: { clearedAt: null }, select: { id: true }, take: 1 },
      },
    }),
    // The Miscellaneous line's sets: their products go only where the line runs.
    getSetsInLine(SHIKARI_SITE, MISC_LINE),
    // Every raffle on the site: one stays in the backup until it's taken down.
    getRaffles(SHIKARI_SITE),
    getRaffleEntries(SHIKARI_SITE),
    // Every raffle-only login on file, any runner's: what tells an account-only entry of ours
    // in the backup from one the export never made.
    prisma.vaultAccount.findMany({
      where: { siteKey: SHIKARI_SITE, raffleOnly: true },
      select: { email: true, active: true, assigneeId: true },
    }),
  ]);
  // Prisma reads these profiles and their accounts in TWO queries, so a profile deleted in
  // between -- its account goes with it, by cascade -- comes back with `account: null`, though
  // the schema says it can't. It no longer exists, so it isn't known: skip it rather than crash
  // the export on its email. In production that takes a member removing a profile mid-export;
  // in CI it's every other test file creating and deleting Target accounts in parallel, which
  // failed run #83 here.
  const known = knownRead.filter((profile) => profile.account !== null);
  const listed = new Set(catalog.map((p) => p.sku));
  const inLine = new Set(catalog.filter((p) => miscSets.has(p.setName)).map((p) => p.sku));
  const runsLine = runsMiscLine(config);
  /** Whether Shikari runs a pick: anything listed, but the line only when it runs that. */
  const runsHere = (sku: string) => listed.has(sku) && (runsLine || !inLine.has(sku));

  // Raffles oldest first, so they fill a backup's raffle groups in the order they were listed.
  const raffleOrder = [...raffles].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const entered = rafflesByProfile(rows, entries, raffleOrder);
  // And the raffle-only logins, by the same rule.
  const enteredLogins = rafflesByLogin(logins, entries, raffleOrder);

  const pendingFields = new Map<string, Set<string>>();
  for (const change of pending) {
    const profileId =
      change.entity === VaultEntity.VAULT_PROFILE
        ? change.entityId
        : accountToProfile.get(change.entityId);
    if (!profileId) continue;
    const fields = pendingFields.get(profileId) ?? new Set<string>();
    if (change.action === VaultAction.CREATE) fields.add("new profile");
    else if (change.action === VaultAction.ACTIVATE) fields.add("switched back on");
    for (const field of change.fields) fields.add(field);
    pendingFields.set(profileId, fields);
  }

  // The mailboxes behind these profiles and raffle-only logins, decrypted once each.
  const boxes = [
    ...new Set(
      [...rows.map((r) => r.account.email), ...logins.map((l) => l.email)]
        .map((email) => mailboxFor(coverage, email))
        .filter((b): b is string => Boolean(b)),
    ),
  ];
  const credentials = await prisma.emailCredential.findMany({
    where: { email: { in: boxes } },
    select: { email: true, imapHost: true, imapPort: true, appPasswordEnc: true },
  });
  const mailboxByEmail = new Map<string, ShikariMailbox>();
  for (const credential of credentials) {
    const server = credential.imapHost ?? providerForEmail(credential.email)?.imapHost ?? null;
    // No server, no row Shikari can use: the profile goes out without a mailbox, and its
    // task keeps whichever one the backup already gave it.
    if (!server) continue;
    mailboxByEmail.set(credential.email.toLowerCase(), {
      server,
      port: credential.imapPort ?? providerForEmail(credential.email)?.imapPort ?? 993,
      username: credential.email,
      password: decrypt(credential.appPasswordEnc, {
        entity: "email_credential",
        field: "app_password",
      }),
    });
  }

  const toDesired = (row: Row): DesiredProfile => {
    const phone = digits(
      exportPhone({ id: row.id, siteKey: row.siteKey, phone: row.phone, shipState: row.shipState }),
    );
    const shipping: ShikariAddress = {
      firstName: row.firstName,
      lastName: row.lastName,
      street: row.shipLine1,
      street2: row.shipLine2 ?? "",
      city: row.shipCity,
      state: row.shipState.toUpperCase(),
      zip: row.shipPostalCode,
      country: row.shipCountry || "US",
      phone,
    };
    const billing: ShikariAddress | null = row.sameBillingAndShipping
      ? null
      : {
          firstName: row.billFirstName ?? row.firstName,
          lastName: row.billLastName ?? row.lastName,
          street: row.billLine1 ?? "",
          street2: row.billLine2 ?? "",
          city: row.billCity ?? "",
          state: (row.billState ?? "").toUpperCase(),
          zip: row.billPostalCode ?? "",
          country: row.billCountry || "US",
          phone,
        };
    const expiry = normalizeExpiry(row.cardExpMonth, row.cardExpYear);
    const box = mailboxFor(coverage, row.account.email);
    const fields = pendingFields.get(row.id);
    return {
      key: row.id,
      ownerId: row.discordUserId,
      ownerName: row.member.globalName ?? row.member.username,
      name: row.name,
      email: row.account.email,
      shipping,
      billing,
      card: {
        number: decrypt(row.cardNumberEnc, {
          entity: "vault_profile",
          field: "card_number",
        }).replace(/\D/g, ""),
        expMonth: Number(expiry.month),
        expYear: Number(expiry.year),
        cvv: decrypt(row.cardCvvEnc, { entity: "vault_profile", field: "card_cvv" }),
      },
      password: row.account.passwordEnc
        ? decrypt(row.account.passwordEnc, { entity: "vault_account", field: "password" })
        : null,
      mailbox: box ? (mailboxByEmail.get(box.toLowerCase()) ?? null) : null,
      skus: (skus.get(row.id) ?? []).filter(runsHere),
      qty: Object.fromEntries(
        Object.entries(qty.get(row.id) ?? {}).filter(([sku]) => runsHere(sku)),
      ),
      raffles: entered.get(row.id) ?? [],
      pending: fields ? { fields: [...fields] } : null,
    };
  };

  const toDesiredLogin = (login: LoginRow): DesiredRaffleLogin => {
    const box = mailboxFor(coverage, login.email);
    return {
      key: login.id,
      ownerId: login.discordUserId,
      ownerName: login.member.globalName ?? login.member.username,
      email: login.email,
      password: login.passwordEnc
        ? decrypt(login.passwordEnc, { entity: "vault_account", field: "password" })
        : null,
      mailbox: box ? (mailboxByEmail.get(box.toLowerCase()) ?? null) : null,
      raffles: enteredLogins.get(login.id) ?? [],
    };
  };

  const products: CatalogProduct[] = catalog
    .filter((p) => runsLine || !inLine.has(p.sku))
    .map((p) => ({
      sku: p.sku,
      name: p.name,
      setName: p.setName,
      misc: inLine.has(p.sku),
      // The builder's to apply, against the standard qty the operator types in the browser.
      maxQty: p.maxQty,
    }));

  // Why each profile and raffle-only login the site holds does or doesn't run here, in the
  // order the reasons are checked. A raffle-only login is never flagged.
  const why = (active: boolean, assigneeId: string, flagged = false): AbsentReason | null =>
    !active ? "inactive" : assigneeId !== operatorId ? "runner" : flagged ? "error" : null;

  return {
    ok: true,
    instance: {
      profiles: rows.map(toDesired),
      known: known.map((profile): KnownProfile => ({
        name: profile.name,
        email: profile.account.email,
        why: why(profile.active, profile.account.assigneeId, profile.errors.length > 0),
      })),
      products,
      raffles: raffleOrder.map((r) => ({ sku: r.sku, name: r.name })),
      raffleLogins: logins.map(toDesiredLogin),
      knownLogins: knownLoginRows.map((login): KnownLogin => ({
        email: login.email,
        why: why(login.active, login.assigneeId),
      })),
      runsMisc: runsLine,
    },
  };
}
