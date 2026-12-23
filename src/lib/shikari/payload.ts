import "server-only";

import { prisma } from "@/db/client";
import { loadMailboxCoverage, mailboxFor } from "@/db/queries/email-coverage";
import { getSetsInLine, getSkusForProfiles } from "@/db/queries/products";
import { getRaffleEntries, getRaffles } from "@/db/queries/raffles";
import { SHIKARI_SITE } from "@/db/queries/shikari";
import { VaultAction, VaultEntity } from "@/generated/prisma/enums";
import { MISC_LINE } from "@/lib/products/misc-line";
import { rafflesByLogin, rafflesByProfile } from "@/lib/raffles/entries";
import { runsMiscLine, type ExportRequest } from "@/lib/shikari/config";
import type {
  AbsentReason,
  CatalogProduct,
  DesiredInstance,
  DesiredProfile,
  DesiredRaffleLogin,
  KnownLogin,
  KnownProfile,
  RaffleGap,
  ShikariAddress,
  ShikariMailbox,
} from "@/lib/shikari/types";
import { siteStyle } from "@/lib/sites";
import { exportPhone } from "@/lib/vault/aycd";
import { profilesForBot, raffleLoginsForBot } from "@/lib/vault/bot-split";
import { normalizeExpiry } from "@/lib/vault/card";
import { decrypt } from "@/lib/vault/crypto";
import { providerForEmail } from "@/lib/vault/email-providers";
import { NO_OPEN_ERROR } from "@/lib/vault/profile-errors";
import { normalizePhone } from "@/lib/vault/profile-input";

/**
 * What each Shikari instance should hold, according to the vault -- secrets included.
 *
 * The SECOND door secrets leave by, beside the AYCD export route, and built the same way:
 * the operator's own assignments only, the main/backup split by the one shared rule, every
 * member's share recorded in `vault_exports` BEFORE anything is decrypted, and nothing logged.
 * What goes back is the vault's view of each profile -- card, address, password, mailbox,
 * products and the qty of each -- for the operator's browser to write into backups it never
 * uploads.
 *
 * The request holds every instance's setup and which of them to build. The others are only
 * placed, never decrypted or recorded: they are what says a profile runs somewhere else.
 *
 * Refused outright, rather than half-built, when an instance being built would share a profile
 * with another: that is a member checked out twice, the failure every export split exists to
 * prevent.
 *
 * The Miscellaneous line's products go only to an instance set to run the line (runsMiscLine),
 * flagged, for the builder's task group of their own. Any other instance gets none of them --
 * the line is Valor's there -- and a profile on it that picked only from the line goes out
 * picking nothing; how many did is sent along for the review. Valor's export builds the line
 * either way: which bot runs a drop of it is the operator's call, made when starting tasks,
 * since a product started on both is a member checked out twice.
 *
 * Every raffle on the site goes out, with the raffles each profile is entered in, for the
 * builder's raffle groups. And since a raffle has a deadline, the members whose entries fall
 * between the instances -- profiles one being built would run, whose member isn't ticked on it
 * -- come back too, for the review to name (RaffleGap).
 *
 * So do the members' RAFFLE-ONLY logins (VaultAccount.raffleOnly) -- the operator's, switched
 * on -- each with its password, mailbox and the raffles it's entered in, for the builder's
 * account-only entries. They go where raffleLoginsForBot puts them: the main instance's slots a
 * member's profiles leave, then a backup. Counted in `vault_exports` with the rest, and checked
 * against going out twice the same way.
 */

export type PayloadResult =
  | { ok: true; instances: DesiredInstance[]; raffleGaps: RaffleGap[] }
  | { ok: false; error: string };

/** Changes that earn a Wipe Account task. A move between runners edits nothing. */
const WIPE_ACTIONS = [VaultAction.CREATE, VaultAction.UPDATE, VaultAction.ACTIVATE];

const digits = (phone: string) => normalizePhone(phone) ?? phone.replace(/\D/g, "");

export async function buildShikariPayload(
  operatorId: string,
  request: ExportRequest,
): Promise<PayloadResult> {
  const memberIds = [...new Set(request.instances.flatMap((i) => i.config.memberIds))];
  const rows = await prisma.vaultProfile.findMany({
    where: {
      siteKey: SHIKARI_SITE,
      active: true,
      // Not one flagged with an error until its member fixes it: it leaves the backup the way a
      // switched-off one does, and the review says why. See lib/vault/profile-errors.ts.
      ...NO_OPEN_ERROR,
      discordUserId: { in: memberIds },
      account: { assigneeId: operatorId },
    },
    include: {
      account: { select: { id: true, email: true, passwordEnc: true } },
      member: { select: { username: true, globalName: true } },
    },
  });
  type Row = (typeof rows)[number];
  const loginRows = await prisma.vaultAccount.findMany({
    where: {
      siteKey: SHIKARI_SITE,
      raffleOnly: true,
      active: true,
      discordUserId: { in: memberIds },
      assigneeId: operatorId,
    },
    select: {
      id: true,
      email: true,
      passwordEnc: true,
      discordUserId: true,
      member: { select: { username: true, globalName: true } },
    },
  });
  type LoginRow = (typeof loginRows)[number];
  const loginsByMember = new Map<string, LoginRow[]>();
  for (const login of loginRows)
    loginsByMember.set(login.discordUserId, [
      ...(loginsByMember.get(login.discordUserId) ?? []),
      login,
    ]);

  const byMember = new Map<string, Row[]>();
  for (const row of rows)
    byMember.set(row.discordUserId, [...(byMember.get(row.discordUserId) ?? []), row]);
  const cap = siteStyle(SHIKARI_SITE).profileSoftCap;

  const chosen = request.instances.map(({ position, config }) => ({
    position,
    config,
    rows: [...new Set(config.memberIds)].flatMap((id) =>
      profilesForBot(byMember.get(id) ?? [], cap, config.bot),
    ),
    logins: [...new Set(config.memberIds)].flatMap((id) =>
      raffleLoginsForBot(
        loginsByMember.get(id) ?? [],
        (byMember.get(id) ?? []).length,
        cap,
        config.bot,
      ),
    ),
  }));

  const building = new Set(request.build);
  const built = chosen.filter((c) => building.has(c.position));

  const empty = built
    .filter((c) => c.rows.length === 0 && c.logins.length === 0)
    .map((c) => `Shikari ${c.position}`);
  if (empty.length > 0) {
    return { ok: false, error: `${empty.join(" and ")} has no profiles to run. Pick its members.` };
  }

  const placed = new Map<string, number>();
  const placedLogins = new Map<string, number>();
  const twice: string[] = [];
  // A clash between two instances that aren't being built is theirs to hear about.
  const clash = (other: number | undefined, position: number) =>
    other !== undefined && other !== position && (building.has(other) || building.has(position));
  for (const { position, rows: list, logins } of chosen) {
    for (const row of list) {
      const other = placed.get(row.id);
      if (clash(other, position)) twice.push(`${row.name} (Shikari ${other} and ${position})`);
      placed.set(row.id, position);
    }
    for (const login of logins) {
      const other = placedLogins.get(login.id);
      if (clash(other, position))
        twice.push(`${login.email}, raffle only (Shikari ${other} and ${position})`);
      placedLogins.set(login.id, position);
    }
  }
  if (twice.length > 0) {
    return {
      ok: false,
      error:
        `${twice.length} profile${twice.length === 1 ? "" : "s"} would run on two instances: ` +
        `${twice.slice(0, 4).join(", ")}${twice.length > 4 ? ", …" : ""}. ` +
        "Change the members of one, or which profiles it runs.",
    };
  }

  // Audited BEFORE anything is decrypted, one row per member per instance -- the same shape
  // the AYCD route writes for a multi-member export, so the table answers "whose
  // credentials left, when, and in what" for this door too.
  // A member's raffle-only logins are accounts going out with no profile, counted with the rest.
  await prisma.vaultExport.createMany({
    data: built.flatMap(({ position, rows: list, logins }) => {
      const perMember = new Map<string, { profiles: Row[]; logins: LoginRow[] }>();
      const of = (id: string) => {
        const mine = perMember.get(id) ?? { profiles: [], logins: [] };
        perMember.set(id, mine);
        return mine;
      };
      for (const row of list) of(row.discordUserId).profiles.push(row);
      for (const login of logins) of(login.discordUserId).logins.push(login);
      return [...perMember].map(([discordUserId, mine]) => ({
        actorDiscordId: operatorId,
        siteKey: SHIKARI_SITE,
        format: "shikari",
        scope: `instance-${position}`,
        targetDiscordId: discordUserId,
        profileCount: mine.profiles.length,
        accountCount:
          mine.profiles.filter((r) => r.account.passwordEnc).length +
          mine.logins.filter((l) => l.passwordEnc).length,
      }));
    }),
  });

  const all = built.flatMap((c) => c.rows);
  const allLogins = built.flatMap((c) => c.logins);
  const accountToProfile = new Map(all.map((r) => [r.account.id, r.id]));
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
      all.map((r) => ({ id: r.id, discordUserId: r.discordUserId })),
    ),
    prisma.vaultChange.findMany({
      where: {
        appliedAt: null,
        siteKey: SHIKARI_SITE,
        action: { in: WIPE_ACTIONS },
        OR: [
          { entity: VaultEntity.VAULT_PROFILE, entityId: { in: all.map((r) => r.id) } },
          { entity: VaultEntity.VAULT_ACCOUNT, entityId: { in: [...accountToProfile.keys()] } },
        ],
      },
      orderBy: { at: "asc" },
      select: { entity: true, entityId: true, action: true, fields: true },
    }),
    // Every Target profile on file, any runner's: what says why a profile in the backup isn't
    // this instance's -- or that the site has never heard of it.
    prisma.vaultProfile.findMany({
      where: { siteKey: SHIKARI_SITE },
      select: {
        id: true,
        name: true,
        active: true,
        discordUserId: true,
        account: { select: { email: true, assigneeId: true } },
        // Whether it has an open error: one more reason it isn't on an instance.
        errors: { where: { clearedAt: null }, select: { id: true }, take: 1 },
      },
    }),
    // The Miscellaneous line's sets: their products go only where the line runs.
    getSetsInLine(SHIKARI_SITE, MISC_LINE),
    // Every raffle, open or closed: a raffle's group stays in the backups until it's deleted.
    getRaffles(SHIKARI_SITE, { includeClosed: true }),
    // Every member's entries, not only the picked members': what the gaps are found from.
    getRaffleEntries(SHIKARI_SITE),
    // Every raffle-only login on file, any runner's: what tells an account-only entry of ours
    // in the backup from one the export never made.
    prisma.vaultAccount.findMany({
      where: { siteKey: SHIKARI_SITE, raffleOnly: true },
      select: { id: true, email: true, active: true, discordUserId: true, assigneeId: true },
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
  /** Whether an instance runs a pick: anything listed, but the line only where it runs. */
  const runs = (runsLine: boolean) => (sku: string) =>
    listed.has(sku) && (runsLine || !inLine.has(sku));

  // Raffles oldest first, so a backup's groups come in the order the raffles were listed.
  const raffleOrder = [...raffles].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  // Who's entered in what, over every active profile of the operator's whose member entered
  // anything: the instances' profiles, and the ones no instance runs.
  const entrants = [...new Set(entries.map((e) => e.discordUserId))];
  const entrantProfiles =
    entrants.length === 0
      ? []
      : await prisma.vaultProfile.findMany({
          where: {
            siteKey: SHIKARI_SITE,
            active: true,
            // A flagged profile is left out on purpose, so its entries are no gap.
            ...NO_OPEN_ERROR,
            discordUserId: { in: entrants },
            account: { assigneeId: operatorId },
          },
          select: {
            id: true,
            name: true,
            discordUserId: true,
            member: { select: { username: true, globalName: true } },
          },
        });
  const entered = rafflesByProfile(entrantProfiles, entries, raffleOrder);
  // And their raffle-only logins, by the same rule.
  const entrantLogins =
    entrants.length === 0
      ? []
      : await prisma.vaultAccount.findMany({
          where: {
            siteKey: SHIKARI_SITE,
            raffleOnly: true,
            active: true,
            discordUserId: { in: entrants },
            assigneeId: operatorId,
          },
          select: {
            id: true,
            email: true,
            discordUserId: true,
            member: { select: { username: true, globalName: true } },
          },
        });
  const enteredLogins = rafflesByLogin(entrantLogins, entries, raffleOrder);

  // The gaps: a member's entered profiles that an instance being built would run -- they're on
  // its side of the split -- but that none does, because the member isn't ticked on it. A
  // profile on the other side isn't one: the main instance built alone says nothing about
  // anyone's sixth profile, which the backup's build answers for.
  // A raffle-only login missed is counted with the profiles: to a member, it is one.
  const sides = [...new Set(built.map((c) => c.config.bot))];
  const byEntrant = new Map<
    string,
    { profiles: typeof entrantProfiles; logins: typeof entrantLogins; name: string }
  >();
  const entrant = (id: string, member: { username: string; globalName: string | null }) => {
    const mine = byEntrant.get(id) ?? {
      profiles: [],
      logins: [],
      name: member.globalName ?? member.username,
    };
    byEntrant.set(id, mine);
    return mine;
  };
  for (const profile of entrantProfiles)
    entrant(profile.discordUserId, profile.member).profiles.push(profile);
  for (const login of entrantLogins) entrant(login.discordUserId, login.member).logins.push(login);
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const raffleGaps: RaffleGap[] = [...byEntrant.values()]
    .flatMap((mine) => {
      const here = new Set(
        sides
          .flatMap((bot) => profilesForBot(mine.profiles, cap, bot))
          .map((profile) => profile.id),
      );
      const hereLogins = new Set(
        sides
          .flatMap((bot) => raffleLoginsForBot(mine.logins, mine.profiles.length, cap, bot))
          .map((login) => login.id),
      );
      const missed = mine.profiles.filter(
        (profile) =>
          here.has(profile.id) &&
          !placed.has(profile.id) &&
          (entered.get(profile.id) ?? []).length > 0,
      );
      const missedLogins = mine.logins.filter(
        (login) =>
          hereLogins.has(login.id) &&
          !placedLogins.has(login.id) &&
          (enteredLogins.get(login.id) ?? []).length > 0,
      );
      if (missed.length + missedLogins.length === 0) return [];
      return [
        {
          member: mine.name,
          profiles: missed.length + missedLogins.length,
          raffles: new Set([
            ...missed.flatMap((profile) => entered.get(profile.id) ?? []),
            ...missedLogins.flatMap((login) => enteredLogins.get(login.id) ?? []),
          ]).size,
        },
      ];
    })
    .sort((a, b) => collator.compare(a.member, b.member));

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
      [...all.map((r) => r.account.email), ...allLogins.map((l) => l.email)]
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

  const toDesired = (row: Row, runsLine: boolean): DesiredProfile => {
    const runsHere = runs(runsLine);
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

  // Each raffle-only login's raffles, by the rule the products page counts with.
  const loginRaffles = rafflesByLogin(allLogins, entries, raffleOrder);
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
      raffles: loginRaffles.get(login.id) ?? [],
    };
  };

  const productsFor = (runsLine: boolean): CatalogProduct[] =>
    catalog
      .filter((p) => runsLine || !inLine.has(p.sku))
      .map((p) => ({
        sku: p.sku,
        name: p.name,
        setName: p.setName,
        misc: inLine.has(p.sku),
        // The builder's to apply, against the standard qty the operator types in the browser.
        maxQty: p.maxQty,
      }));

  // Why each profile the site holds is or isn't on an instance, in the order the reasons are
  // checked: switched off, another runner's, flagged with an error, its member not picked, or
  // -- its member picked, its profile not -- the other side of the main/backup split.
  const whyNot = (
    profile: (typeof known)[number],
    config: ExportRequest["instances"][number]["config"],
  ): AbsentReason => {
    if (!profile.active) return "inactive";
    if (profile.account.assigneeId !== operatorId) return "runner";
    if (profile.errors.length > 0) return "error";
    if (!config.memberIds.includes(profile.discordUserId)) return "member";
    return config.bot === "backup" ? "main" : "backup";
  };
  const knownFor = ({ position, config }: (typeof chosen)[number]): KnownProfile[] =>
    known.map((profile) => {
      const on = placed.get(profile.id);
      return {
        name: profile.name,
        email: profile.account.email,
        why: on === position ? null : whyNot(profile, config),
        ...(on !== undefined && on !== position ? { instance: on } : {}),
      };
    });
  // The same for raffle-only logins, by the same reasons: none can be flagged.
  const knownLoginsFor = ({ position, config }: (typeof chosen)[number]): KnownLogin[] =>
    knownLoginRows.map((login) => {
      const on = placedLogins.get(login.id);
      const why: AbsentReason = !login.active
        ? "inactive"
        : login.assigneeId !== operatorId
          ? "runner"
          : !config.memberIds.includes(login.discordUserId)
            ? "member"
            : config.bot === "backup"
              ? "main"
              : "backup";
      return {
        email: login.email,
        why: on === position ? null : why,
        ...(on !== undefined && on !== position ? { instance: on } : {}),
      };
    });

  return {
    ok: true,
    instances: built.map((instance) => {
      const runsLine = runsMiscLine(instance.config);
      return {
        position: instance.position,
        profiles: instance.rows.map((row) => toDesired(row, runsLine)),
        known: knownFor(instance),
        products: productsFor(runsLine),
        raffles: raffleOrder.map((r) => ({ sku: r.sku, name: r.name })),
        raffleLogins: instance.logins.map(toDesiredLogin),
        knownLogins: knownLoginsFor(instance),
        misc: {
          runs: runsLine,
          picked: instance.rows.filter((row) =>
            (skus.get(row.id) ?? []).some((sku) => inLine.has(sku)),
          ).length,
        },
      };
    }),
    raffleGaps,
  };
}
