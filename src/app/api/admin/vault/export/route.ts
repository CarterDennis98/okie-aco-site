import { prisma } from "@/db/client";
import { EVERYONE, coversSite, mayExport, vaultScopeFor } from "@/lib/auth/admin-scope";
import { requireAnyAdmin } from "@/lib/auth/guard";
import {
  siteHiddenGroup,
  siteMembership,
  siteStoresPassword,
  siteStyle,
  siteUsesAccounts,
  siteUsesProfiles,
} from "@/lib/sites";
import { loadMailboxCoverage, mailboxFor } from "@/db/queries/email-coverage";
import { getSkusForProfiles } from "@/db/queries/products";
import { skuListFor } from "@/lib/products/sku-lists";
import { DEFAULT_ACCOUNT_FORMAT, isAccountFormat } from "@/lib/vault/account-format";
import { toAccountList } from "@/lib/vault/aycd";
import { profilesForBot, type BotScope } from "@/lib/vault/bot-split";
import { providerForEmail } from "@/lib/vault/email-providers";
import { NO_OPEN_ERROR } from "@/lib/vault/profile-errors";
import { decrypt } from "@/lib/vault/crypto";
import { aycdFile, fileResponse, hiddenFile, makebotFile } from "@/lib/vault/export-file";
import { toMakebotMailboxes } from "@/lib/vault/makebot";
import {
  DEFAULT_MAILBOX_FORMAT,
  MAILBOX_FORMATS,
  isMailboxFormat,
  isProfileFormat,
  profileFormatLabel,
  siteMailboxFormats,
  siteProfileFormats,
} from "@/lib/vault/profile-format";

/**
 * Profile export — one of the audited exports that decrypt stored secrets. Another is the
 * operator's Shikari export (lib/shikari/payload.ts), built the same way: scoped to a
 * runner's share, and recorded in `vault_exports` first. The
 * third is a member's download of their own profiles (api/vault/export), which writes the
 * same AYCD file through the same helper.
 *
 *   /api/admin/vault/export?site=target                  your members
 *   /api/admin/vault/export?site=pokemon-center&bot=main      your members, up to the cap
 *   /api/admin/vault/export?site=pokemon-center&bot=backup    your members, past the cap
 *   /api/admin/vault/export?site=target&runner=all       EVERY runner's members
 *   /api/admin/vault/export?site=target&runner=<id>      one other runner's
 *   /api/admin/vault/export?site=target&member=<id>      one member
 *   /api/admin/vault/export?site=target&member=<a>&member=<b>   several, one file
 *   /api/admin/vault/export?site=costco&format=hidden    Hidden AIO's profile CSV (Costco only)
 *   /api/admin/vault/export?site=topps&format=makebot    Makebot's profile CSV (Topps only)
 *   /api/admin/vault/export?site=target&format=accounts  username:password list
 *   /api/admin/vault/export?site=target&format=accounts&sep=triple-colon   username:::password
 *   /api/admin/vault/export?site=target&format=accounts&sep=semicolon      username;password
 *   /api/admin/vault/export?site=mattel&membership=with     only accounts with Red Line Club
 *   /api/admin/vault/export?site=mattel&membership=without  only accounts without it
 *   /api/admin/vault/export?format=imap                  EVERY mailbox app password, CSV
 *   /api/admin/vault/export?format=imap&member=<id>      one member's, CSV
 *   /api/admin/vault/export?site=topps&format=imap       the mailboxes behind your share
 *   /api/admin/vault/export?site=topps&format=imap&lines=makebot   host:port:email:password
 *   /api/admin/vault/export?site=topps&signup=any        only profiles signed up for a posted SKU
 *   /api/admin/vault/export?site=topps&signup=<id>       only those signed up for this one
 *
 * EVERY PROFILE FORMAT IS ONE RUNNER'S SHARE. An export is what gets loaded onto a bot, and
 * a file holding another runner's profiles puts them on two bots at once -- a member checking
 * out twice. So with no `runner` the file is the viewer's own assignments, exactly what their
 * bot should run; a runner can never ask for more, and a hand-typed `runner=` from one is a
 * 404. A full admin may ask for another runner's share, or for `runner=all`, knowingly.
 *
 * `site` is required by every format EXCEPT `imap`, which has no retailer in it: a mailbox
 * belongs to a person and its codes cover whichever retailers that person uses. Scoping the
 * app-password file per site produced overlapping files with no way to tell which was
 * current, so the site-less form is the one a full admin's UI links to. `site` is still
 * accepted there -- and it is the ONLY form a runner gets, below.
 *
 * Guarded by `requireAnyAdmin`, which 404s rather than 403s, and every call writes a
 * `vault_exports` row before the body is produced -- ONE PER MEMBER when several were
 * selected, so the table can still say whose credentials left. If credentials ever surface
 * somewhere they shouldn't, that table is the trail.
 *
 * A RUNNER exports their own retailers and nothing else: chess gets the Crunchyroll profiles
 * assigned to him, and a hand-typed `?site=target` is a 404 exactly as it is for a member.
 * On a retailer they are COVERING (COVERS in lib/auth/admin-scope.ts) their share is every
 * runner's, and the file is named "every-runner" to say so.
 * App passwords only with a `site`, only where a bot reads the emailed code, and only for
 * the mailboxes behind the runner's own profiles there -- CrispHeinz's Alpine has to read
 * Topps's codes. Never site-less: that is every mailbox on file. See `mayExport` for why
 * this is a deliberate widening rather than a slice. Checked here rather than trusted from
 * the page, because this route is where the secrets are.
 *
 * LOGIN-ONLY RETAILERS have accounts and no profiles, so `format=accounts` reads the
 * accounts directly and `format=aycd` is refused rather than answered with `[]`. No bot
 * split applies: a login does not belong to one bot instance. See usesProfiles. Costco was
 * one until 2026-11-09 and exports profiles like Target now; none is login-only today.
 *
 * Their accounts file gains a third field, `email:password:cvv`, where a security code is
 * stored -- as Costco's were, since it prompted for one on an already-saved card. This
 * route is the ONLY way that code comes back out: a CVV is deliberately not revealable on
 * a page, so the file an operator downloads mid-order is the audited door it leaves by.
 * See reveal.ts.
 *
 * A login with no profile behind it, on a retailer that takes them, is in NO file here --
 * every Costco login saved before Costco took profiles. The profile formats are built from
 * profiles and the accounts list from the ones selected, so there is no address or card to
 * write for it and nothing for its runner to load. The profiles page lists who still has to
 * finish one.
 *
 * BOT SPLIT: a retailer can have a soft cap on how many of a member's profiles the main
 * bot runs (Pokémon Center). `bot=main` yields the first N active profiles per member, `bot=backup` the
 * rest, `bot=all` ignores the cap. Splitting here rather than by hand afterwards is the
 * point -- a mis-split file puts a member's profile on two bots at once.
 *
 * MEMBERSHIP SPLIT: a retailer with a paid membership its drops need (Mattel's Red Line
 * Club) runs the accounts that have it and the ones that don't as separate sets, so
 * `membership=with` / `membership=without` split its file in two, by what the member said
 * on the profile form. Split here for the same reason as the bot split. Refused on a
 * retailer with no membership to split by.
 *
 * SIGN-UPS: on a retailer whose members sign up for what's being run (Topps Products), any of
 * the three files can hold only who did -- `signup=any` for anything posted, or one posted
 * SKU's id for that one. The same rule counts them on the pages, so a file holds exactly the
 * number shown beside its button. Absent, everyone's, as everywhere. Refused where there are no
 * sign-ups to go by, and for a SKU that isn't posted any more: a file of everyone under a name
 * saying "signed up" is the failure this route exists to avoid.
 *
 * PROFILE FORMAT: the same profiles, in whichever file the retailer's bot loads. AYCD's JSON
 * everywhere, and what no `format` means; Hidden AIO's CSV (`format=hidden`) where sites.ts
 * names a Hidden group to file the rows under, which is Costco alone; Makebot's CSV
 * (`format=makebot`) where Makebot runs the retailer, which is Topps alone. Asked for anywhere
 * else, each is refused rather than answered with AYCD's file under a .csv name. Every scope
 * above applies to all of them. See profile-format.ts.
 *
 * MAILBOX LINES: the app passwords come as a CSV, or -- on Makebot's retailer -- as the lines
 * Makebot takes them in (`lines=makebot`). That file is loaded onto one bot like a profile file
 * is, so it is ONE RUNNER'S SHARE even for a full admin, whose CSV of a retailer is everyone's.
 *
 * ONE LINE PER LOGIN: profiles can share a login on Topps (profilesPerAccount in sites.ts), and
 * the accounts list names it once.
 *
 * SEPARATOR: the accounts list is the same file for every bot except for what splits the
 * email from the password, and the team's bots don't agree on that -- so `sep` picks it.
 * Absent, it is `email:password`, the file every accounts link got before there was a
 * choice. See account-format.ts.
 *
 * Inactive profiles are never exported: a disabled profile is one the member asked not
 * to run.
 */
export const dynamic = "force-dynamic";

/** Ceiling on `?member=` repeats. See the check in GET for why it refuses rather than trims. */
const MAX_MEMBERS = 200;

export async function GET(request: Request) {
  // Throws NEXT_NOT_FOUND for anyone who isn't an admin of some kind.
  const viewer = await requireAnyAdmin();

  const url = new URL(request.url);
  const siteKey = url.searchParams.get("site") ?? "";

  // Before anything else is parsed, let alone read: outside a runner's retailers, for
  // anyone's share but their own, or for app passwords where nothing reads a code, this
  // route does not exist for them.
  const requestedRunner = url.searchParams.get("runner");
  if (
    !mayExport(viewer, {
      site: siteKey,
      format: url.searchParams.get("format") ?? "aycd",
      runner: requestedRunner,
    })
  ) {
    return new Response("Not found", { status: 404 });
  }
  // Whose profiles go in the file. Undefined for a full admin's explicit runner=all, and for
  // a runner on a retailer they are covering: every runner's there, which is what COVERS
  // grants -- the runners covering it split the members between their bots themselves.
  const { scope, runner } = vaultScopeFor(viewer, requestedRunner);
  const wholeRetailer = coversSite(scope.wholeSites ?? [], siteKey);
  const assigneeId = wholeRetailer ? undefined : scope.assigneeId;

  // REPEATABLE: `&member=a&member=b` exports both in one file. Deduped, because the picker
  // can send the same id twice and `in: [x, x]` would be a silent no-op to debug.
  const memberIds = [
    ...new Set(
      url.searchParams
        .getAll("member")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
  const bot = (url.searchParams.get("bot") ?? "all") as BotScope;
  const format = url.searchParams.get("format") ?? "aycd";
  // Null means both halves -- the retailer's whole file, as on any other retailer.
  const membershipSplit = url.searchParams.get("membership");
  // Null means `email:password`. See the separator note at the top.
  const separator = url.searchParams.get("sep");
  // Null means everyone, signed up or not. See the sign-ups note at the top.
  const signup = url.searchParams.get("signup");
  // Null means the CSV. See the mailbox lines note at the top.
  const mailboxLines = url.searchParams.get("lines");

  if (!["main", "backup", "all"].includes(bot))
    return new Response("Bad bot scope", { status: 400 });
  // A file of profiles (AYCD's, Hidden's or Makebot's), or one of the two credential lists.
  const profileFormat = isProfileFormat(format) ? format : null;
  if (!profileFormat && format !== "accounts" && format !== "imap")
    return new Response("Bad format", { status: 400 });
  if (membershipSplit !== null && membershipSplit !== "with" && membershipSplit !== "without")
    return new Response("Bad membership split", { status: 400 });
  if (separator !== null && !isAccountFormat(separator))
    return new Response("Bad separator", { status: 400 });
  // Refused rather than ignored, like a membership split on a retailer without one: the
  // AYCD file is JSON and the Hidden and IMAP ones CSVs, so a separator asked for there would
  // be quietly not applied, and the file loaded as if it had been.
  if (separator !== null && format !== "accounts") {
    return new Response("A separator applies only to the accounts list (format=accounts).", {
      status: 400,
    });
  }
  const accountFormat = separator ?? DEFAULT_ACCOUNT_FORMAT;
  if (mailboxLines !== null && !isMailboxFormat(mailboxLines))
    return new Response("Bad line format", { status: 400 });
  if (mailboxLines !== null && format !== "imap") {
    return new Response("A line format applies only to the app passwords (format=imap).", {
      status: 400,
    });
  }
  const mailboxFormat = mailboxLines ?? DEFAULT_MAILBOX_FORMAT;
  // Refused where Makebot doesn't run, like its profile CSV below -- and with no retailer at
  // all, where the file is every mailbox on record rather than anybody's bot's.
  if (!siteMailboxFormats(siteKey).includes(mailboxFormat)) {
    return new Response(
      `${siteKey ? siteStyle(siteKey).label : "Every retailer's"} app passwords don't export as ${MAILBOX_FORMATS[mailboxFormat]}.`,
      { status: 400 },
    );
  }
  // Refused rather than ignored: a file named "rlc" that held every profile would be
  // loaded as the RLC set. See the membership split at the top.
  const membership = siteMembership(siteKey);
  if (membershipSplit !== null && !membership) {
    return new Response(`${siteStyle(siteKey).label} has no membership to split by.`, {
      status: 400,
    });
  }
  // Every format but `imap` is a list OF PROFILES on one retailer, so it cannot mean
  // anything without a site. App passwords can, and that is the form the UI uses.
  if (!siteKey && format !== "imap") return new Response("Missing site", { status: 400 });
  // A profile file in a shape this retailer's bot doesn't load: Hidden's CSV anywhere but
  // Costco. Refused rather than swapped for AYCD's file, which would fail at import, mid-setup,
  // under a name saying it was the other one.
  if (profileFormat && !siteProfileFormats(siteKey).includes(profileFormat)) {
    return new Response(
      `${siteStyle(siteKey).label} profiles don't export as ${profileFormatLabel(profileFormat)}.`,
      { status: 400 },
    );
  }

  if (signup !== null && !skuListFor(siteKey)?.filesBySignup) {
    return new Response(
      siteKey
        ? `${siteStyle(siteKey).label} exports aren't narrowed by SKU sign-ups.`
        : "Sign-ups belong to a retailer — add its site.",
      { status: 400 },
    );
  }

  // Site-less app passwords: the credentials are the subject, so this path never touches
  // the profile table or the per-retailer bot cap at all.
  const everyMailbox = format === "imap" && !siteKey;

  // Refused rather than answered with an empty file. On a guest-checkout retailer there are
  // no logins and no emailed codes, so both of these used to produce a valid-looking export
  // with nothing in it -- which reads as "this member has no credentials saved" rather than
  // "this retailer has none to save". The UI hides the buttons; this is the half that holds
  // for a hand-typed URL.
  if (format === "accounts" && !siteUsesAccounts(siteKey)) {
    return new Response(
      `${siteStyle(siteKey).label} checks out as a guest — there are no logins.`,
      {
        status: 400,
      },
    );
  }
  // The same failure one step later: Mattel has logins, but we keep only their emails, so an
  // `email:password` list would come out empty. The profile export carries the emails.
  if (format === "accounts" && !siteStoresPassword(siteKey)) {
    return new Response(
      `We don't keep ${siteStyle(siteKey).label} passwords — the profile export carries each account's email.`,
      { status: 400 },
    );
  }
  // Two reasons a retailer can be flagged that way -- guest checkout emails no code at
  // all, and a login we sign into by hand needs no stored password to read one -- so the
  // message says what holds for both rather than picking one and being wrong on the other.
  if (format === "imap" && siteKey && siteStyle(siteKey).usesEmailCodes === false) {
    return new Response(
      `Nothing reads mail for ${siteStyle(siteKey).label} — no app password applies.`,
      { status: 400 },
    );
  }
  // A login-only retailer holds accounts and no profiles, so its AYCD file would come out
  // as `[]` -- which reads as "nobody has saved anything" rather than "this retailer
  // stores no cards". `accounts` and `imap` both still work here: on such a retailer the
  // login IS the record, and the order is placed by hand from the member's own account.
  const loginOnly = Boolean(siteKey) && !siteUsesProfiles(siteKey);
  if (loginOnly && profileFormat) {
    return new Response(
      `${siteStyle(siteKey).label} stores a login only — there are no checkout profiles to export.`,
      { status: 400 },
    );
  }
  // A hand-typed `bot=backup` here would otherwise hand back every login under a filename
  // saying "backup", which is the export failure that costs the most to find: a file whose
  // name says one thing and whose contents say another.
  if (loginOnly && bot !== "all") {
    return new Response(
      `${siteStyle(siteKey).label} logins aren't split between bots — drop the bot parameter.`,
      { status: 400 },
    );
  }
  // A bound rather than a guess: this is a GET, and past a few hundred ids the URL itself
  // starts getting truncated by something in the middle. Refuse loudly instead of
  // exporting a silently short list, which for an export is the dangerous failure.
  if (memberIds.length > MAX_MEMBERS) {
    return new Response(`Too many members (max ${MAX_MEMBERS}). Export the whole site instead.`, {
      status: 400,
    });
  }

  // One runner's share -- see the note at the top. A full admin's app-password CSV is the
  // exception: it belongs to no runner, and narrowing it would drop the mailboxes of every
  // member whose profiles sit with somebody else. A RUNNER's is never the exception -- their
  // file is the mailboxes behind their own profiles, and nothing else. See mayExport. Nor is
  // Makebot's: that one is loaded onto a bot, so it's the share that bot runs.
  const everyonesMailboxes = format === "imap" && mailboxFormat === "csv" && viewer.isAdmin;
  const runnerFilter = assigneeId && !everyonesMailboxes ? { assigneeId } : {};
  // One half of the retailer's accounts, when a split was asked for. Only on profiles: no
  // login-only retailer has a membership to split by.
  const membershipFilter =
    membershipSplit === null ? {} : { hasMembership: membershipSplit === "with" };

  // Wrapped so the empty case can be typed as the same row array rather than `never[]`,
  // which nothing downstream could push into.
  const loadProfiles = () =>
    prisma.vaultProfile.findMany({
      where: {
        siteKey,
        active: true,
        // Nor one a runner has flagged with an error, until its owner fixes it: the bot would
        // only fail it again. See lib/vault/profile-errors.ts.
        ...NO_OPEN_ERROR,
        ...(memberIds.length > 0 ? { discordUserId: { in: memberIds } } : {}),
        account: { ...runnerFilter, ...membershipFilter },
      },
      include: { account: { select: { email: true, passwordEnc: true } } },
    });
  type ProfileRow = Awaited<ReturnType<typeof loadProfiles>>[number];

  const rows: ProfileRow[] = everyMailbox || loginOnly ? [] : await loadProfiles();

  // The whole record on a login-only retailer, straight off the accounts: there is no
  // profile to reach them through and no bot cap to split them by, because nothing about
  // a login belongs to one bot instance.
  //
  // Inactive logins are left out, for the same reason an inactive profile is: a member who
  // switched one off has asked us not to use it.
  const logins = loginOnly
    ? await prisma.vaultAccount.findMany({
        where: {
          siteKey,
          active: true,
          ...(memberIds.length > 0 ? { discordUserId: { in: memberIds } } : {}),
          ...runnerFilter,
        },
        orderBy: { email: "asc" },
        // `cardCvvEnc` is read HERE and nowhere else. This route is the only door a stored
        // secret leaves by -- a CVV is deliberately not revealable on a page (see
        // reveal.ts: an app password is revocable in a click, a card code is not), so the
        // audited export is how the operator gets it at order time.
        select: { email: true, passwordEnc: true, cardCvvEnc: true, discordUserId: true },
      })
    : [];

  const loginsByMember = new Map<string, typeof logins>();
  for (const login of logins) {
    loginsByMember.set(login.discordUserId, [
      ...(loginsByMember.get(login.discordUserId) ?? []),
      login,
    ]);
  }

  // Apply the soft cap PER MEMBER, in the same name order the UI shows -- by the one rule
  // the Valor export shares. See bot-split.ts.
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const cap = siteStyle(siteKey).profileSoftCap;
  const byMember = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byMember.get(row.discordUserId) ?? [];
    list.push(row);
    byMember.set(row.discordUserId, list);
  }

  const inShare: typeof rows = [];
  for (const list of byMember.values()) inShare.push(...profilesForBot(list, cap, bot));
  inShare.sort((a, b) => collator.compare(a.name, b.name));

  // Then who signed up, by the rule the pages count them with (skusByProfile). After the bot
  // split, so which bot a profile is on never depends on what else is posted.
  let selected = inShare;
  let signupLabel: string | null = null;
  if (signup !== null) {
    const { skus, catalog } = await getSkusForProfiles(siteKey, inShare);
    const product = signup === "any" ? null : catalog.find((p) => p.id === signup);
    if (product === undefined) {
      return new Response("That SKU isn't posted any more. Reload the page.", { status: 400 });
    }
    selected = inShare.filter((row) => {
      const wanted = skus.get(row.id) ?? [];
      return product ? wanted.includes(product.sku) : wanted.length > 0;
    });
    // The product by name, kept to what a file name can hold.
    const named = product?.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 48)
      .replace(/^-+|-+$/g, "");
    signupLabel = named || "signed-up";
  }

  // Mailboxes, not profiles. Ten accounts forwarding into one inbox need that inbox's
  // app password once, so each account email resolves through the forwarding map and the
  // DISTINCT destinations are what gets exported. Resolved here, above the audit row, so
  // the recorded count is the number of credentials actually handed over -- this reads
  // no ciphertext, so nothing is decrypted before the export is recorded.
  const mailboxes = new Set<string>();
  // Per member as well as overall, so a multi-member export can record what each person's
  // share of it actually was rather than attributing the whole file to all of them.
  const mailboxesByMember = new Map<string, Set<string>>();
  if (everyMailbox) {
    // Straight off the credentials: with no retailer in the request there is no profile
    // list to resolve through, and a mailbox with no active profile behind it is still a
    // live app password the bot needs.
    const credentials = await prisma.emailCredential.findMany({
      where: memberIds.length > 0 ? { discordUserId: { in: memberIds } } : {},
      select: { email: true, discordUserId: true },
    });
    for (const credential of credentials) {
      const box = credential.email.toLowerCase();
      mailboxes.add(box);
      const mine = mailboxesByMember.get(credential.discordUserId) ?? new Set<string>();
      mine.add(box);
      mailboxesByMember.set(credential.discordUserId, mine);
    }
  } else if (format === "imap") {
    const coverage = await loadMailboxCoverage();
    // The addresses in scope, from whichever table holds them on this retailer. A
    // login-only site has no profiles to resolve through, and its logins are exactly as
    // likely to need a code read out of an inbox -- the operator signs in by hand.
    const addresses = loginOnly
      ? logins.map((login) => ({ email: login.email, discordUserId: login.discordUserId }))
      : selected.map((row) => ({ email: row.account.email, discordUserId: row.discordUserId }));

    for (const { email, discordUserId } of addresses) {
      const box = mailboxFor(coverage, email);
      if (!box) continue;
      mailboxes.add(box.toLowerCase());
      const mine = mailboxesByMember.get(discordUserId) ?? new Set<string>();
      mine.add(box.toLowerCase());
      mailboxesByMember.set(discordUserId, mine);
    }
  }

  const selectedByMember = new Map<string, typeof selected>();
  for (const row of selected) {
    const list = selectedByMember.get(row.discordUserId) ?? [];
    list.push(row);
    selectedByMember.set(row.discordUserId, list);
  }

  // The logins behind these profiles: fewer than the profiles where some share one.
  const loginsOf = (profiles: typeof selected) =>
    new Set(profiles.map((profile) => profile.accountId)).size;

  // `accounts` is passed separately from `profiles` because on a login-only retailer the
  // two disagree: there are no profiles, and counting the file's credentials as 0 would
  // leave `vault_exports` claiming an empty export of the one thing that did leave.
  const countsFor = (profiles: typeof selected, accounts: number, boxes: number) => ({
    profileCount: profileFormat ? profiles.length : 0,
    accountCount: profileFormat ? 0 : format === "imap" ? boxes : accounts,
  });

  // Audited BEFORE the secrets are decrypted, so a crash mid-export still leaves the
  // record that an export was attempted.
  //
  // ONE ROW PER MEMBER when several were selected. `target_discord_id` holds a single id,
  // and the point of this table is answering "whose credentials left, and when" -- a lone
  // row with a null target and a total count cannot answer it for any of them. A
  // single-member export keeps the exact shape it always had, so nothing downstream that
  // reads scope='member' changes.
  //
  // Members with no active profiles here get no row: nothing of theirs was in the file.
  //
  // `vault_exports.site_key` is NOT NULL, so a site-less app-password export records the
  // literal "all" -- no retailer is called that, and the alternative would be a migration
  // to make the column nullable for a value that reads worse than the word does.
  const auditSite = everyMailbox ? "all" : siteKey;
  // On the site-less path the members are whoever holds a credential, not whoever has a
  // profile -- `selectedByMember` is empty there, and using it would write no audit row at
  // all for an export of everybody's passwords.
  // On a login-only retailer the members in the file are whoever holds a login, for the
  // same reason: `selectedByMember` is built from profiles and is empty there.
  const auditMembers: [string, ProfileRow[]][] = everyMailbox
    ? [...mailboxesByMember.keys()].map((id) => [id, []])
    : loginOnly
      ? [...loginsByMember.keys()].map((id) => [id, []])
      : [...selectedByMember.entries()];

  if (memberIds.length > 1) {
    await prisma.vaultExport.createMany({
      data: auditMembers.map(([discordUserId, profiles]) => ({
        actorDiscordId: viewer.discordUserId,
        siteKey: auditSite,
        format,
        scope: "members",
        targetDiscordId: discordUserId,
        ...countsFor(
          profiles,
          loginOnly ? (loginsByMember.get(discordUserId)?.length ?? 0) : loginsOf(profiles),
          mailboxesByMember.get(discordUserId)?.size ?? 0,
        ),
      })),
    });
  } else {
    await prisma.vaultExport.create({
      data: {
        actorDiscordId: viewer.discordUserId,
        siteKey: auditSite,
        format,
        scope: memberIds.length === 1 ? "member" : everyMailbox ? "all" : "site",
        targetDiscordId: memberIds[0] ?? null,
        ...countsFor(selected, loginOnly ? logins.length : loginsOf(selected), mailboxes.size),
      },
    });
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const scopeLabel =
    memberIds.length === 1 ? "member" : memberIds.length > 1 ? `${memberIds.length}-members` : null;
  // Named whenever the file is not the viewer's own share, so a download of someone else's
  // profiles can't be mistaken for the one to load onto your own bot. A covering runner's
  // whole-retailer file is everyone's, and says so.
  const runnerLabel =
    (format === "imap" && mailboxFormat === "csv") ||
    (runner === viewer.discordUserId && !wholeRetailer)
      ? null
      : runner === EVERYONE || wholeRetailer
        ? "every-runner"
        : `runner-${runner}`;
  // "rlc" / "no-rlc": the two Mattel files get loaded separately, so their names must say
  // which half each one is.
  const membershipLabel =
    membershipSplit === null || !membership
      ? null
      : `${membershipSplit === "with" ? "" : "no-"}${membership.short.toLowerCase()}`;
  const suffix = [
    siteKey || (everyMailbox ? "all" : null),
    bot === "all" ? null : bot,
    membershipLabel,
    // Which sign-ups, so a file of one SKU's can't be loaded as the whole drop's.
    signupLabel,
    runnerLabel,
    scopeLabel,
    stamp,
  ]
    .filter(Boolean)
    .join("-");

  if (format === "imap") {
    // The bot split is deliberately ignored here: a mailbox can cover profiles on both
    // bots, and splitting it would hand the backup a file with holes in it.
    const credentials = await prisma.emailCredential.findMany({
      where: { email: { in: [...mailboxes] } },
      orderBy: { email: "asc" },
    });

    if (mailboxFormat === "makebot") {
      const body = toMakebotMailboxes(
        credentials.flatMap((credential) => {
          const provider = providerForEmail(credential.email);
          const host = credential.imapHost ?? provider?.imapHost;
          // No server, no line Makebot could use.
          if (!host) return [];
          return {
            host,
            port: credential.imapPort ?? provider?.imapPort ?? 993,
            email: credential.email,
            password: decrypt(credential.appPasswordEnc, {
              entity: "email_credential",
              field: "app_password",
            }),
          };
        }),
      );
      return fileResponse(body, `okie-imap-makebot-${suffix}.txt`, "text/plain; charset=utf-8");
    }

    // Same column order as the Shikari export this data was imported from, so the file
    // drops straight back in without conversion.
    const lines = ["imap_server,port,username,password"];
    for (const credential of credentials) {
      const password = decrypt(credential.appPasswordEnc, {
        entity: "email_credential",
        field: "app_password",
      });
      lines.push(
        [
          credential.imapHost ?? "",
          String(credential.imapPort ?? 993),
          credential.email,
          // Gmail app passwords carry spaces; quote so a naive CSV reader keeps them.
          `"${password.replaceAll('"', '""')}"`,
        ].join(","),
      );
    }

    return fileResponse(
      `${lines.join("\n")}\n`,
      `okie-imap-${suffix}.csv`,
      "text/csv; charset=utf-8",
    );
  }

  if (format === "accounts") {
    // One shape from either table: a login-only retailer's accounts stand alone, and
    // everywhere else they hang off the profile that was selected and split by bot -- once
    // each, where profiles share one. Only the login-only side can carry a security code, so
    // the profile side pins it null rather than reaching for a column its rows do not select.
    const accounts = loginOnly
      ? logins
      : [...new Map(selected.map((row) => [row.accountId, row.account])).values()].map(
          ({ email, passwordEnc }) => ({ email, passwordEnc, cardCvvEnc: null }),
        );

    // Accounts with no password are skipped rather than emitted with a blank one: on a
    // guest-checkout retailer there is no login to hand a bot, and "email:" with nothing
    // after it reads as a credential that failed to decrypt.
    const body = toAccountList(
      accounts
        .filter((account) => account.passwordEnc)
        .map((account) => ({
          email: account.email,
          password: decrypt(account.passwordEnc!, {
            entity: "vault_account",
            field: "password",
          }),
          // Absent on most rows, and omitted from the line entirely when it is -- see
          // toAccountList. A login saved before the code was asked for has none.
          cvv: account.cardCvvEnc
            ? decrypt(account.cardCvvEnc, { entity: "vault_account", field: "card_cvv" })
            : null,
        })),
      accountFormat,
    );
    // Any other separator is named in the file, so a `;` list downloaded beside the `:` one
    // for the same share can't be loaded in its place. The default keeps the name it has
    // always had.
    const shape = accountFormat === DEFAULT_ACCOUNT_FORMAT ? "" : `-${accountFormat}`;
    return fileResponse(body, `okie-accounts${shape}-${suffix}.txt`, "text/plain; charset=utf-8");
  }

  if (profileFormat === "hidden") {
    // Unreachable without one -- the format was refused above -- but a file whose rows name no
    // group would land somewhere in Hidden nobody looks, so it is checked rather than asserted.
    const group = siteHiddenGroup(siteKey);
    if (!group) throw new Error(`No Hidden profile group for ${siteKey}`);
    return fileResponse(
      hiddenFile(selected, group),
      `okie-profiles-hidden-${suffix}.csv`,
      "text/csv; charset=utf-8",
    );
  }

  if (profileFormat === "makebot") {
    return fileResponse(
      makebotFile(selected),
      `okie-profiles-makebot-${suffix}.csv`,
      "text/csv; charset=utf-8",
    );
  }

  return fileResponse(aycdFile(selected), `okie-profiles-${suffix}.json`, "application/json");
}
