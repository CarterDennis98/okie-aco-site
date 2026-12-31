"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/db/client";
import { clearFailures } from "@/db/queries/failures";
import { clearProfileErrors } from "@/db/queries/profile-errors";
import { defaultAssignee } from "@/db/queries/runners";
import { getMemberProfile, type VaultProfileDetail } from "@/db/queries/vault";
import { VaultAction, VaultEntity } from "@/generated/prisma/enums";
import { requireMember } from "@/lib/auth/guard";
import { carryEditsAfterSave } from "@/lib/marketplace/claim-refresh";
import {
  isKnownSite,
  siteMembership,
  siteProfilesPerAccount,
  siteStoresCardCvv,
  siteStoresPassword,
  siteStyle,
  siteTakesRaffleLogins,
  siteUsesProfiles,
} from "@/lib/sites";
import { PASTE_LIMIT, splitAccountLine } from "@/lib/vault/account-format";
import {
  changedFields,
  recordBulkChange,
  recordChange,
  type ChangeRecord,
} from "@/lib/vault/audit";
import { detectBrand, isPlausibleCvv, last4, normalizePan } from "@/lib/vault/card";
import { moveCard, sealCard } from "@/lib/vault/card-secrets";
import { encrypt } from "@/lib/vault/crypto";
import { domainOf, unsupportedMessage } from "@/lib/vault/email-providers";
import { planForwards, type ForwardSkip } from "@/lib/vault/forwarding";
import { resolveMailProvider } from "@/lib/vault/email-mx";
import { revealCredential, type RevealResult } from "@/lib/vault/reveal";
import { testCredential, type ImapTestOutcome } from "@/lib/vault/imap-test";
import {
  dropEmptyLogins,
  handover,
  hasRoom,
  holdLogins,
  loginChanged,
  moveWaitingEdits,
} from "@/lib/vault/login-store";
import {
  bool,
  nextProfileName,
  profileBaseFor,
  profileFieldsFromForm,
  profileIdentity,
  renumberedNames,
  text,
  validateProfileForm,
} from "@/lib/vault/profile-input";
import { promoteRaffleLogin } from "@/lib/vault/raffle-logins";
import { loginFull } from "@/lib/vault/shared-login";

/**
 * Every write to the vault.
 *
 * Rules that hold for all of them:
 *
 *   - `requireMember()` is called INSIDE each action. A Server Action is an
 *     individually-addressable POST endpoint; being rendered on a guarded page protects
 *     it exactly as much as nothing.
 *   - The owner id comes from the guard's return value, never from the form. Every
 *     lookup by id carries both predicates, so a member cannot touch another's row even
 *     by editing the hidden input.
 *   - Secrets are WRITE-ONLY. A blank secret field means "leave unchanged"; it can never
 *     mean "clear it", because nothing can read the value back to confirm the intent.
 *   - Nothing is logged. Not the values, not the form payload, not on error.
 *   - Every new login or profile is assigned a runner as it is created (defaultAssignee),
 *     and every change is stamped with whoever holds the row, so it reaches that runner's
 *     queue -- deletions included, which leave nothing behind to look the runner up on.
 */

export type ActionResult = { ok: true } | { ok: false; error: string };

/** A profile's card, as written: the clear columns and the two write-only envelopes. */
type CardColumns = {
  cardBrand: string;
  cardLast4: string;
  cardNumberEnc: string;
  cardCvvEnc: string;
};

// Not a full RFC 5322 grammar on purpose: this rejects typos, and the address is proved
// real by whether a verification code ever arrives.
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Full detail for the edit form, fetched on demand.
 *
 * An action rather than a prop: the list page would otherwise have to ship every
 * address and flag for every profile to the browser just to open one form. Guarded and
 * ownership-scoped like every other entry point -- it returns null for a profile that
 * isn't theirs, never a 403 that would confirm the id exists.
 */
export async function loadProfileForEdit(profileId: string): Promise<VaultProfileDetail | null> {
  const viewer = await requireMember();
  return getMemberProfile(viewer.discordUserId, profileId);
}

/**
 * Show the member their own app password.
 *
 * The one read-back in the member surface. Scoped by BOTH the address and the owner id
 * from the guard, so a member cannot reveal a password on someone else's mailbox by
 * editing the form. Every call lands in `vault_reveals`.
 */
export async function revealOwnAppPassword(form: FormData): Promise<RevealResult> {
  const viewer = await requireMember();
  const email = String(form.get("email") ?? "")
    .trim()
    .toLowerCase();
  if (!email) return { ok: false, error: "Missing address." };

  // Matches the mailbox itself OR any address forwarding into it, so revealing from a
  // forwarded account row returns the password that actually opens the inbox.
  const credential = await prisma.emailCredential.findFirst({
    where: {
      discordUserId: viewer.discordUserId,
      OR: [{ email }, { aliases: { some: { email } } }],
    },
    select: { id: true, email: true, appPasswordEnc: true, discordUserId: true },
  });
  return revealCredential(credential, viewer.discordUserId);
}

/**
 * Check one of your own app passwords against the mail server.
 *
 * Scoped by owner in the query, so an id belonging to somebody else reads as missing --
 * same shape as the reveal above. The cooldown and the column writes live in imap-test.ts,
 * because the operator's sweep must behave identically.
 */
export async function testOwnEmailCredential(form: FormData): Promise<ImapTestOutcome> {
  const viewer = await requireMember();
  const email = String(form.get("email") ?? "")
    .trim()
    .toLowerCase();
  if (!email) return { ok: false, verdict: false, label: "Missing", message: "Missing address." };

  const credential = await prisma.emailCredential.findFirst({
    where: { discordUserId: viewer.discordUserId, email },
    select: {
      id: true,
      email: true,
      appPasswordEnc: true,
      imapHost: true,
      imapPort: true,
      lastCheckedAt: true,
    },
  });

  const outcome = await testCredential(credential);
  // Only when something was actually recorded: a throttled press changed nothing, and
  // re-rendering the page for it would make the button feel like it did something.
  if (!outcome.throttled) revalidatePath("/dashboard/profiles");
  return outcome;
}

// ---------------------------------------------------------------------------

export async function saveProfile(form: FormData): Promise<ActionResult> {
  const viewer = await requireMember();

  const profileId = text(form, "profileId");
  const siteKey = text(form, "siteKey");
  if (!isKnownSite(siteKey)) return { ok: false, error: "Unknown retailer." };
  // A login-only retailer has no card and no address to store, so a `vault_profile` row
  // here would be a row of invented placeholders. `saveLogin` is the write path for
  // those; this refusal is what holds when the form is bypassed. See usesProfiles.
  if (!siteUsesProfiles(siteKey)) {
    return { ok: false, error: `${siteStyle(siteKey).label} stores a login only.` };
  }

  const pan = normalizePan(text(form, "cardNumber"));
  const cvv = text(form, "cardCvv");
  // A card from the member's address book, used only when no number was typed: a typed card
  // always wins, so a picker left set under a typed number can't swap the card out from
  // under it.
  const savedCardId = pan ? "" : text(form, "savedCardId");

  // siteKey is passed only after the check above: the phone and billing rules are per-retailer,
  // and an unknown key would silently mean "no rule".
  const problem = validateProfileForm(form, !profileId, siteKey, {
    savedCard: Boolean(savedCardId),
  });
  if (problem) return { ok: false, error: problem };

  const email = text(form, "email").toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, error: "Enter a valid account email." };

  // Both predicates, like every lookup by id: another member's card reads as missing.
  const savedCard = savedCardId
    ? await prisma.savedCard.findFirst({
        where: { id: savedCardId, discordUserId: viewer.discordUserId },
        select: {
          cardBrand: true,
          cardLast4: true,
          cardExpMonth: true,
          cardExpYear: true,
          cardNumberEnc: true,
          cardCvvEnc: true,
        },
      })
    : null;
  if (savedCardId && !savedCard) {
    return {
      ok: false,
      error: "That card isn't in your address book anymore. Pick another, or type the card in.",
    };
  }

  const fields = profileFieldsFromForm(form, siteKey);
  // The saved card's own expiry, whatever the form says: it belongs with that number.
  if (savedCard) {
    fields.cardExpMonth = savedCard.cardExpMonth;
    fields.cardExpYear = savedCard.cardExpYear;
  }

  // Guest-checkout retailers have no login, and on Mattel only the login's email is needed
  // -- so on both a password is not just optional, it is meaningless, and anything
  // submitted for one is discarded rather than stored as a credential nothing reads.
  // `passwordEnc` stays null. See storesPassword in sites.ts.
  const storesPassword = siteStoresPassword(siteKey);
  const password = storesPassword ? text(form, "accountPassword") : "";

  // Read only where the retailer has a membership to ask about; everywhere else an account
  // has none, whatever a crafted POST says. See membership in sites.ts.
  const membership = siteMembership(siteKey);
  const hasMembership = membership ? bool(form, "hasMembership") : false;

  // How many profiles one login may carry here: one, except where several cards run on one
  // account. See lib/vault/shared-login.ts.
  const perLogin = siteProfilesPerAccount(siteKey);

  // An existing profile, once it's saved: Marketplace claims copied from it take the edit too --
  // and so do those copied from the profiles a changed login is shared with.
  let edited: string | null = null;
  let editedWithIt: string[] = [];

  try {
    // Secrets are only ever written when supplied. Absent means unchanged. A saved card is
    // re-sealed for this profile's columns, here on the server -- see card-secrets.ts.
    const cardSecrets: CardColumns | null = pan
      ? {
          cardBrand: detectBrand(pan),
          cardLast4: last4(pan),
          ...sealCard(pan, cvv, "vault_profile"),
        }
      : savedCard
        ? {
            cardBrand: savedCard.cardBrand,
            cardLast4: savedCard.cardLast4,
            ...moveCard(savedCard, "saved_card", "vault_profile"),
          }
        : null;
    const passwordEnc = password
      ? encrypt(password, { entity: "vault_account", field: "password" })
      : null;

    if (!profileId) {
      // --- create -----------------------------------------------------------
      // The login it signs in with. One of theirs already on file with no profile behind it
      // is FINISHED rather than duplicated: this address and card are added to it, and it
      // keeps its password and its runner. That is every Costco login saved before Costco
      // took full profiles. "Finish" names one by id; typing its email into "Add profile"
      // finds the same row.
      //
      // Where a login may carry several profiles, one of theirs with profiles on it already is
      // JOINED the same way: this is the next card on that account.
      //
      // This used to be an upsert with an empty `update`, which found such a login too --
      // and then silently kept its old password over the one just typed, and its membership
      // over the answer on this form.
      const loginId = text(form, "loginId");
      const login = loginId
        ? // Both predicates, as everywhere: someone else's id reads as missing.
          await prisma.vaultAccount.findFirst({
            where: { id: loginId, discordUserId: viewer.discordUserId, siteKey },
            select: LOGIN_FOR_PROFILE,
          })
        : await prisma.vaultAccount.findUnique({
            where: { siteKey_email: { siteKey, email } },
            select: LOGIN_FOR_PROFILE,
          });

      if (loginId && !login) return { ok: false, error: "Login not found." };
      if (login && login.discordUserId !== viewer.discordUserId) {
        return { ok: false, error: "That account email is already in use." };
      }
      if (login && login.profiles.length >= perLogin) {
        return { ok: false, error: loginFull(siteKey, namesOf(login)) };
      }
      // "Finish" is for a login with nothing on it. This one was finished since the page was
      // opened, and the email beside it on that form is still free to change -- which would
      // rename the login under the profile it now has.
      if (loginId && login && login.profiles.length > 0) {
        return { ok: false, error: "That login already has a profile on it. Reload the page." };
      }
      // A login being finished under a NEW email: checked before the write, for the reason
      // the edit branch gives -- the unique index would refuse it anyway, as a generic error
      // that names neither the address nor the profile already holding it.
      if (login && email !== login.email) {
        const taken = await prisma.vaultAccount.findUnique({
          where: { siteKey_email: { siteKey, email } },
          select: LOGIN_FOR_PROFILE,
        });
        if (taken) {
          return {
            ok: false,
            error:
              taken.discordUserId === viewer.discordUserId && taken.profiles.length >= perLogin
                ? loginFull(siteKey, namesOf(taken))
                : "That account email is already in use.",
          };
        }
      }

      // Required unless there is one to reuse, and checked BEFORE anything is written. This
      // once sat after the account was created, so a create with no password left an orphan
      // vault_account holding an encrypted empty string.
      if (storesPassword && !password && !(login && (await hasPassword(login.id)))) {
        return { ok: false, error: "Enter the retailer account password." };
      }

      // Which runner's bot it goes on, decided before the row exists. A login being finished
      // keeps whoever already holds it.
      const assigneeId =
        login?.assigneeId ?? (await defaultAssignee(siteKey, viewer.discordUserId));

      // The name is GENERATED, never taken from the form. Members don't get to pick or
      // change it: the name is what ties a checkout back to a profile, and a free-text
      // rename would let history point at the wrong card and address.
      const siblings = await prisma.vaultProfile.findMany({
        where: { siteKey },
        select: { name: true, discordUserId: true },
      });
      const mine = siblings
        .filter((s) => s.discordUserId === viewer.discordUserId)
        .map((s) => s.name);
      const base = profileBaseFor(mine, viewer.username);
      const name = nextProfileName(
        base,
        // All names on the site, because (site, name) is unique across members.
        siblings.map((s) => s.name),
      );

      // One transaction, so a profile that fails to save -- a name taken in the meantime --
      // leaves the login it was finishing exactly as it was.
      const added = await prisma.$transaction(async (tx) => {
        if (login) {
          await holdLogins(tx, [login.id]);
          // Filled by another tab since it was read above.
          if (!(await hasRoom(tx, siteKey, login.id))) return null;
        }
        const account = login
          ? await tx.vaultAccount.update({
              where: { id: login.id },
              data: {
                ...(email !== login.email ? { email } : {}),
                ...(passwordEnc ? { passwordEnc } : {}),
                hasMembership,
                // The security code a login-only Costco account carried goes with it: the
                // card on this profile has its own, and a second copy that nothing reads any
                // more is a stored CVV with no reason to exist. See storesCardCvv.
                cardCvvEnc: null,
              },
              select: { id: true },
            })
          : await tx.vaultAccount.create({
              data: {
                siteKey,
                email,
                discordUserId: viewer.discordUserId,
                passwordEnc,
                hasMembership,
                assigneeId,
              },
              select: { id: true },
            });

        const created = await tx.vaultProfile.create({
          data: {
            ...fields,
            // Always present on a create: validateProfileForm demands a typed card unless a
            // saved one was picked, and a picked one that's gone was refused above.
            ...cardSecrets!,
            siteKey,
            discordUserId: viewer.discordUserId,
            accountId: account.id,
            name,
            // The SAME normalizer the checkout pipeline uses, not a lookalike regex --
            // a key that differs by one character never joins to the member's checkouts.
            ...profileIdentity(name),
            updatedBy: viewer.discordUserId,
          },
          select: { id: true, name: true },
        });
        // A raffle-only login with this email is finished into this profile like any other, and
        // stops being raffle-only: its raffles are entered with the profile from here on.
        if (login) await promoteRaffleLogin(tx, account.id, created.id);

        // A password typed here is the account's, so it is new for every profile already on it.
        const others = passwordEnc
          ? await loginChanged(tx, {
              id: account.id,
              except: [created.id],
              at: new Date(),
              by: viewer.discordUserId,
            })
          : [];
        return { created, others };
      });
      if (!added) return { ok: false, error: loginFull(siteKey, login ? namesOf(login) : []) };
      const { created, others } = added;

      await recordSave(
        {
          actorDiscordId: viewer.discordUserId,
          ownerDiscordId: viewer.discordUserId,
          entity: VaultEntity.VAULT_PROFILE,
          entityId: created.id,
          action: VaultAction.CREATE,
          siteKey,
          assigneeId,
          // A finished login says so: its runner already holds the email and password, and
          // what they are loading is the address and card that turned it into a profile.
          label:
            login && login.profiles.length === 0
              ? `${created.name} (finished ${login.email})`
              : created.name,
        },
        viewer.displayName,
        { others, login: ["account password"] },
      );
    } else {
      // --- update -----------------------------------------------------------
      const existing = await prisma.vaultProfile.findFirst({
        where: { id: profileId, discordUserId: viewer.discordUserId },
        select: {
          id: true,
          name: true,
          accountId: true,
          account: {
            select: {
              email: true,
              assigneeId: true,
              hasMembership: true,
              _count: { select: { profiles: true } },
            },
          },
          ...ALL_PLAIN,
        },
      });
      if (!existing) return { ok: false, error: "Profile not found." };
      const emailChanged = email !== existing.account.email;

      // One login per email on a retailer, so an email that's already on file is checked BEFORE
      // the write. The (siteKey, email) unique index already makes a second one impossible, but
      // reaching it throws a constraint error that surfaces as the generic "couldn't save that"
      // -- which does not tell the member the address is the problem, or which profile already
      // holds it.
      //
      // Where several profiles may share a login, the email of another of THEIRS isn't a problem
      // at all: the profile moves onto it. That is how five spellings of one Gmail address, from
      // when every Topps profile needed its own, become the one account they always were.
      const taken = emailChanged
        ? await prisma.vaultAccount.findUnique({
            where: { siteKey_email: { siteKey, email } },
            select: LOGIN_FOR_PROFILE,
          })
        : null;
      if (taken) {
        const mine = taken.discordUserId === viewer.discordUserId;
        if (mine && taken.profiles.length >= perLogin) {
          return { ok: false, error: loginFull(siteKey, namesOf(taken)) };
        }
        if (!mine || perLogin === 1) {
          return { ok: false, error: "That account email is already in use." };
        }
        // Asked to rename the login for everyone on it, to an email another of theirs has. Only a
        // page drawn before that one was added asks for it, and moving this profile alone would be
        // half of what was asked.
        if (bool(form, "emailForAll")) {
          return {
            ok: false,
            error: `You already have a ${siteStyle(siteKey).label} login for that email. Reload the page.`,
          };
        }
      }

      // A new email on a login this profile shares. An edit reaches the profile it was made on and
      // no other, so by default the profile leaves for an account of its own; renaming the account
      // for everyone on it is asked for by name (`emailForAll`). A login it has to itself is
      // simply renamed, as ever.
      const leaves =
        emailChanged &&
        !taken &&
        existing.account._count.profiles > 1 &&
        !bool(form, "emailForAll");
      if (storesPassword && !password && (leaves || (taken && !(await hasPassword(taken.id))))) {
        return { ok: false, error: "Enter the password for that account." };
      }
      // Where it ends up: on their other login, with whoever runs that one, or still on this one.
      const assigneeId = taken?.assigneeId ?? existing.account.assigneeId;

      // Named in the change the runner sees, because it moves the profile from one of the
      // retailer's two exports to the other -- see membership in sites.ts.
      const membershipChanged = hasMembership !== existing.account.hasMembership;

      const changed = changedFields(existing as Record<string, unknown>, fields);
      if (pan || savedCard) changed.push("card");
      if (password) changed.push("account password");
      if (emailChanged) changed.push("account email");
      if (membership && membershipChanged) changed.push(`${membership.short} membership`);

      // A real change is the member acting on whatever failed: its failed checkouts stop
      // counting from here, and the flag on it goes (lib/vault/failure-flags.ts) -- and so does
      // a profile error a runner put on it, which lets it back into the exports
      // (lib/vault/profile-errors.ts). Saving it unchanged clears nothing -- that is the case
      // three failures in a row are red for, and an error left as it was stays an error.
      const changedAt = changed.length ? new Date() : null;

      // What changes on the login itself, and so on every profile it carries. A login made for
      // this profile alone is written whole instead.
      const onLogin = {
        ...(emailChanged && !taken ? { email } : {}),
        ...(passwordEnc ? { passwordEnc } : {}),
        ...(membershipChanged ? { hasMembership } : {}),
      };

      const others = await prisma.$transaction(async (tx) => {
        await holdLogins(tx, [existing.accountId, ...(taken ? [taken.id] : [])]);
        // Filled by another tab since it was read above.
        if (taken && !(await hasRoom(tx, siteKey, taken.id))) return null;

        const accountId = leaves
          ? (
              await tx.vaultAccount.create({
                data: {
                  siteKey,
                  email,
                  discordUserId: viewer.discordUserId,
                  passwordEnc,
                  hasMembership,
                  assigneeId,
                },
                select: { id: true },
              })
            ).id
          : (taken?.id ?? existing.accountId);

        // `fields` carries no name, so the existing one -- and its key -- are untouched.
        // Renaming is not offered at all; see the create branch for why.
        await tx.vaultProfile.update({
          // Still on the login it was read on: moved off it by another tab, this save would go on
          // to rename a login it no longer has anything to do with.
          where: { id: existing.id, accountId: existing.accountId },
          data: {
            ...fields,
            ...(cardSecrets ?? {}),
            accountId,
            updatedBy: viewer.discordUserId,
            ...(changedAt ? { failuresClearedAt: changedAt } : {}),
          },
        });
        if (changedAt) {
          await clearFailures([existing.id], changedAt, tx);
          await clearProfileErrors([existing.id], changedAt, viewer.discordUserId, tx);
        }
        if (assigneeId !== existing.account.assigneeId) {
          await moveWaitingEdits({ loginIds: [], profileIds: [existing.id] }, assigneeId, tx);
        }

        // The login it left, if it was the last one on it: a dot-trick spelling of the account it
        // has just joined has no reason to stay in the accounts file.
        if (accountId !== existing.accountId) await dropEmptyLogins(tx, [existing.accountId]);

        if (leaves || Object.keys(onLogin).length === 0) return [];
        await tx.vaultAccount.update({ where: { id: accountId }, data: onLogin });
        return loginChanged(tx, {
          id: accountId,
          except: [existing.id],
          at: changedAt ?? new Date(),
          by: viewer.discordUserId,
        });
      });
      if (!others) return { ok: false, error: loginFull(siteKey, taken ? namesOf(taken) : []) };

      if (changed.length) {
        await recordSave(
          {
            actorDiscordId: viewer.discordUserId,
            ownerDiscordId: viewer.discordUserId,
            entity: VaultEntity.VAULT_PROFILE,
            entityId: existing.id,
            action: VaultAction.UPDATE,
            siteKey,
            assigneeId,
            label: existing.name,
            fields: changed,
          },
          viewer.displayName,
          {
            others,
            login: [
              ...("email" in onLogin ? ["account email"] : []),
              ...("passwordEnc" in onLogin ? ["account password"] : []),
            ],
            from: existing.account.assigneeId,
          },
        );
      }
      edited = existing.id;
      editedWithIt = others.map((profile) => profile.id);
    }
  } catch (error) {
    // Never surface the raw error: it can echo the submitted row back to the browser.
    console.error("vault: saveProfile failed", error instanceof Error ? error.message : "unknown");
    return { ok: false, error: "Couldn't save that. Check the profile name and email are unique." };
  }

  // After the save, and outside it: a claim that can't take the edit never undoes it. Claims
  // compare what they hold, so a save that changed nothing they copy changes no claim.
  if (edited) {
    await carryEditsAfterSave(viewer, [{ profileId: edited }], {
      cardReplaced: Boolean(pan || savedCard),
    });
    // Apart from it, because these took the login's new email and no new card.
    await carryEditsAfterSave(
      viewer,
      editedWithIt.map((profileId) => ({ profileId })),
    );
  }

  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

/**
 * What `saveProfile` reads of a login it might put the profile on. No ciphertext: whether one has
 * a password is asked of the database separately, by hasPassword.
 */
const LOGIN_FOR_PROFILE = {
  id: true,
  email: true,
  discordUserId: true,
  assigneeId: true,
  profiles: { select: { name: true }, orderBy: { name: "asc" } },
} as const;

const namesOf = (login: { profiles: { name: string }[] }) => login.profiles.map((p) => p.name);

/** Whether a login has a password on file: a NULL filter, so the ciphertext stays put. */
async function hasPassword(loginId: string): Promise<boolean> {
  const count = await prisma.vaultAccount.count({
    where: { id: loginId, passwordEnc: { not: null } },
  });
  return count > 0;
}

/**
 * Record one profile's save, with whatever it changed beyond that profile, and notify once.
 *
 * `others` are the profiles sharing a login this save changed: each is a change of its own, since
 * the bot has to load each again, and `login` says which of the login's columns they were. `from`
 * is the runner the profile was with -- a profile moved onto a login another runner holds goes to
 * their bot, and is recorded the way a full admin's move is (assign-actions.ts), so the old runner
 * is told to take it off.
 */
async function recordSave(
  change: ChangeRecord,
  actorName: string,
  {
    others,
    login,
    from,
  }: { others: { id: string; name: string }[]; login: string[]; from?: string },
): Promise<void> {
  const to = change.assigneeId;
  const move = from && to && from !== to ? handover(change, from, to) : [];
  if (others.length === 0 && move.length === 0) return recordChange(change, actorName);

  const shared = others.map((profile) => ({
    ...change,
    entityId: profile.id,
    action: VaultAction.UPDATE,
    label: profile.name,
    fields: login,
  }));
  const did = [
    `${change.action === VaultAction.CREATE ? "added" : "updated"} ${change.siteKey} profile \`${change.label}\``,
    ...(shared.length > 0
      ? [`changed the login it shares with ${shared.length} other${shared.length === 1 ? "" : "s"}`]
      : []),
    ...(move.length > 0 ? ["moved it to a login another runner holds"] : []),
  ];
  await recordBulkChange(
    [change, ...shared, ...move],
    actorName,
    did.join(" and "),
    // Each name once, and one instant for the lot, which is how the queue reads a move.
    { listed: [change, ...shared], at: new Date() },
  );
}

/** The plain columns compared for the audit diff. Secrets are excluded by construction. */
const ALL_PLAIN = {
  firstName: true,
  lastName: true,
  phone: true,
  shipLine1: true,
  shipLine2: true,
  shipCity: true,
  shipState: true,
  shipPostalCode: true,
  shipCountry: true,
  sameBillingAndShipping: true,
  billFirstName: true,
  billLastName: true,
  billLine1: true,
  billLine2: true,
  billCity: true,
  billState: true,
  billPostalCode: true,
  billCountry: true,
  cardExpMonth: true,
  cardExpYear: true,
  matchNameOnCardAndAddress: true,
  onlyCheckoutOnce: true,
} as const;

export async function setProfileActive(form: FormData): Promise<ActionResult> {
  const viewer = await requireMember();
  const profileId = text(form, "profileId");
  const active = bool(form, "active");

  const profile = await prisma.vaultProfile.findFirst({
    where: { id: profileId, discordUserId: viewer.discordUserId },
    select: {
      id: true,
      name: true,
      siteKey: true,
      active: true,
      account: { select: { assigneeId: true } },
    },
  });
  if (!profile) return { ok: false, error: "Profile not found." };
  if (profile.active === active) return { ok: true };

  await prisma.vaultProfile.update({ where: { id: profile.id }, data: { active } });

  await recordChange(
    {
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: viewer.discordUserId,
      entity: VaultEntity.VAULT_PROFILE,
      entityId: profile.id,
      action: active ? VaultAction.ACTIVATE : VaultAction.DEACTIVATE,
      siteKey: profile.siteKey,
      assigneeId: profile.account.assigneeId,
      label: profile.name,
    },
    viewer.displayName,
  );

  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

/**
 * Enable or disable several profiles at once.
 *
 * Same ownership rule as everywhere else: ids come from the form, but the query carries
 * both predicates, so adding someone else's id to the POST selects nothing rather than
 * touching their row.
 *
 * Profiles ALREADY in the requested state are skipped, not rewritten. Bulk-disabling a
 * selection that happens to include three disabled rows should not stamp three audit
 * entries claiming a change that didn't happen -- the count returned is the number that
 * actually moved, which is also what the UI reports back.
 *
 * One notification for one action, matching `deleteProfiles`: a member switching off
 * twenty profiles is one decision, and twenty webhook lines would train the operator to
 * ignore the channel.
 */
export async function setProfilesActive(
  form: FormData,
): Promise<ActionResult & { changed?: number }> {
  const viewer = await requireMember();
  const ids = form.getAll("profileId").map(String).filter(Boolean);
  const active = bool(form, "active");
  if (ids.length === 0) return { ok: false, error: "Nothing selected." };

  const profiles = await prisma.vaultProfile.findMany({
    where: { id: { in: ids }, discordUserId: viewer.discordUserId, active: !active },
    select: { id: true, name: true, siteKey: true, account: { select: { assigneeId: true } } },
  });
  // Not an error: the selection was valid, there was just nothing left to do. The UI
  // phrases `changed: 0` rather than showing a failure for a no-op.
  if (profiles.length === 0) return { ok: true, changed: 0 };

  await prisma.vaultProfile.updateMany({
    where: { id: { in: profiles.map((p) => p.id) } },
    data: { active },
  });

  await recordBulkChange(
    profiles.map((profile) => ({
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: viewer.discordUserId,
      entity: VaultEntity.VAULT_PROFILE,
      entityId: profile.id,
      action: active ? VaultAction.ACTIVATE : VaultAction.DEACTIVATE,
      siteKey: profile.siteKey,
      assigneeId: profile.account.assigneeId,
      label: profile.name,
    })),
    viewer.displayName,
    `${active ? "enabled" : "disabled"} ${profiles.length} profile${
      profiles.length === 1 ? "" : "s"
    }`,
  );

  revalidatePath("/dashboard/profiles");
  return { ok: true, changed: profiles.length };
}

/**
 * Remove several profiles at once.
 *
 * Ownership comes from the guard and the
 * query carries both predicates, so a member cannot delete another's row by adding an id
 * to the form. Ids that aren't theirs are silently absent from the result rather than
 * erroring -- the count that comes back says how many actually went.
 *
 * One notification for one action. Fifty separate webhook lines for a member tidying up
 * would train the operator to ignore the channel.
 */
export async function deleteProfiles(form: FormData): Promise<ActionResult & { removed?: number }> {
  const viewer = await requireMember();
  const ids = form.getAll("profileId").map(String).filter(Boolean);
  if (ids.length === 0) return { ok: false, error: "Nothing selected." };

  const profiles = await prisma.vaultProfile.findMany({
    where: { id: { in: ids }, discordUserId: viewer.discordUserId },
    // The runner is read BEFORE the rows go: afterwards there is nothing left to read it
    // from, and a deletion is the change their bot most needs to hear about.
    select: {
      id: true,
      name: true,
      siteKey: true,
      accountId: true,
      account: { select: { assigneeId: true } },
    },
  });
  if (profiles.length === 0) return { ok: false, error: "Not found." };

  // Their logins go with them, unless another profile still signs in with one: a login left
  // behind by its last profile is one nobody can see or reach.
  const loginIds = [...new Set(profiles.map((p) => p.accountId))];
  await prisma.$transaction(async (tx) => {
    await holdLogins(tx, loginIds);
    await tx.vaultProfile.deleteMany({ where: { id: { in: profiles.map((p) => p.id) } } });
    await dropEmptyLogins(tx, loginIds);
  });

  await recordBulkChange(
    profiles.map((profile) => ({
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: viewer.discordUserId,
      entity: VaultEntity.VAULT_PROFILE,
      entityId: profile.id,
      action: VaultAction.DELETE,
      siteKey: profile.siteKey,
      assigneeId: profile.account.assigneeId,
      label: profile.name,
    })),
    viewer.displayName,
    `removed ${profiles.length} profile${profiles.length === 1 ? "" : "s"}`,
  );

  revalidatePath("/dashboard/profiles");
  return { ok: true, removed: profiles.length };
}

/**
 * Put one retailer's profiles in the order the member dragged them into, renumbering their
 * names to match.
 *
 * Names are how order is stored: every list sorts by name, and the main bot runs the first
 * few (bot-split.ts). So this changes names and only names, and the numbering comes from
 * renumberedNames. The page's preview came from the same function, and calling it again
 * here means a name another member took in the meantime is stepped over, not collided with.
 *
 * `order` must be EXACTLY the member's profiles on the retailer. A profile added or removed
 * in another tab since the list was drawn would otherwise be left out of the numbering, or
 * numbered blind, so a mismatch is refused and the member reloads. Same ownership rule as
 * everywhere else: the ids are checked against their own rows, never trusted.
 *
 * Only the profiles whose names actually change are written and recorded. Each is an
 * UPDATE of its name in the runner's queue, because the bot is still running the old names
 * until the new export is loaded. One notification for the whole drag, like the other bulk
 * actions here.
 */
export async function reorderProfiles(input: {
  siteKey: string;
  order: string[];
}): Promise<ActionResult & { renamed?: number }> {
  const viewer = await requireMember();

  const siteKey = String(input?.siteKey ?? "");
  if (!isKnownSite(siteKey)) return { ok: false, error: "Unknown retailer." };
  if (!siteUsesProfiles(siteKey)) {
    return { ok: false, error: `${siteStyle(siteKey).label} stores a login only.` };
  }
  const order = Array.isArray(input?.order) ? input.order.map(String) : [];

  const [mine, others] = await Promise.all([
    prisma.vaultProfile.findMany({
      where: { siteKey, discordUserId: viewer.discordUserId },
      select: { id: true, name: true, account: { select: { assigneeId: true } } },
    }),
    prisma.vaultProfile.findMany({
      where: { siteKey, discordUserId: { not: viewer.discordUserId } },
      select: { name: true },
    }),
  ]);

  const byId = new Map(mine.map((profile) => [profile.id, profile]));
  if (
    order.length !== mine.length ||
    new Set(order).size !== order.length ||
    order.some((id) => !byId.has(id))
  ) {
    return {
      ok: false,
      error: "Your profiles changed since this list was opened. Reload the page and try again.",
    };
  }

  const names = renumberedNames(
    mine.map((profile) => profile.name),
    others.map((profile) => profile.name),
    viewer.username,
  );
  const renames = order
    .map((id, position) => ({ profile: byId.get(id)!, name: names[position] }))
    .filter(({ profile, name }) => profile.name !== name);
  if (renames.length === 0) return { ok: true, renamed: 0 };

  try {
    // Two passes in one transaction. Swapping "carter - 2" and "carter - 3" in a single
    // pass would hit (site, name) uniqueness halfway through, so every renamed row first
    // takes a placeholder no real name can equal, then its new name.
    await prisma.$transaction([
      ...renames.map(({ profile }) =>
        prisma.vaultProfile.update({
          where: { id: profile.id },
          data: { name: `~renumbering~${profile.id}` },
        }),
      ),
      ...renames.map(({ profile, name }) =>
        prisma.vaultProfile.update({
          where: { id: profile.id },
          // The key and index move with the name, from the same normalizer the checkout
          // pipeline uses -- see saveProfile.
          data: { name, ...profileIdentity(name), updatedBy: viewer.discordUserId },
        }),
      ),
    ]);
  } catch (error) {
    // Most likely a name another member took between the read above and this write.
    console.error(
      "vault: reorderProfiles failed",
      error instanceof Error ? error.message : "unknown",
    );
    return { ok: false, error: "Couldn't save that order. Reload the page and try again." };
  }

  // Open Marketplace claims named after a renumbered profile take its new name -- a label only,
  // since nothing they check out with changed.
  await carryEditsAfterSave(
    viewer,
    renames.map(({ profile }) => ({ profileId: profile.id })),
  );

  await recordBulkChange(
    renames.map(({ profile, name }) => ({
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: viewer.discordUserId,
      entity: VaultEntity.VAULT_PROFILE,
      entityId: profile.id,
      action: VaultAction.UPDATE,
      siteKey,
      assigneeId: profile.account.assigneeId,
      // Both names: the bot still has the old one, and that is what the runner looks for.
      label: `${profile.name} → ${name}`,
      fields: ["name"],
    })),
    viewer.displayName,
    `renumbered ${renames.length} profile${renames.length === 1 ? "" : "s"} by reordering`,
  );

  revalidatePath("/dashboard/profiles");
  return { ok: true, renamed: renames.length };
}

// ---------------------------------------------------------------------------
// Retailer logins, on the sites where a login is all we hold -- and raffle-only logins on a
// retailer with raffles
// ---------------------------------------------------------------------------

/** The stored row a login form is editing. Never carries the password ciphertext. */
type ExistingLogin = { id: string; email: string; active: boolean; assigneeId: string };

/**
 * The retailer and the row the form names, or a message saying why it can't apply.
 *
 * Shared by all three login actions so the "is this a login-only retailer" rule is
 * decided once. Every one of them is an individually-addressable POST, so each has to
 * check it -- and checking it three different ways is how they would drift.
 *
 * Returns the row itself rather than just its id, so the callers work from what is
 * actually stored: whether the email changed, and whether the toggle would be a no-op,
 * are both questions about the row they just loaded.
 *
 * `unfinished` lets one action through on a retailer that takes profiles: removing a login
 * there that has no profile behind it -- a Costco login from before Costco took full
 * profiles, which its owner may rather delete than finish. Nothing else is: adding or
 * editing one there would write half a profile, and a toggle would park a row no bot runs.
 *
 * Except a RAFFLE-ONLY login, which the form says it is (`raffleOnly`): on a retailer with
 * raffles a login with no profile is all one of those ever is, so all three actions take it --
 * and only a login that is one, so this can't edit or park one waiting to be finished. See
 * VaultAccount.raffleOnly.
 */
async function loginTarget(
  form: FormData,
  discordUserId: string,
  { unfinished = false }: { unfinished?: boolean } = {},
): Promise<
  | { ok: true; siteKey: string; login: ExistingLogin | null; raffleOnly: boolean }
  | { ok: false; error: string }
> {
  const siteKey = text(form, "siteKey");
  if (!isKnownSite(siteKey)) return { ok: false, error: "Unknown retailer." };
  const loginId = text(form, "loginId");
  const takesProfiles = siteUsesProfiles(siteKey);
  const raffleOnly = bool(form, "raffleOnly");
  if (raffleOnly && !siteTakesRaffleLogins(siteKey)) {
    return { ok: false, error: `${siteStyle(siteKey).label} has no raffles to enter.` };
  }
  // The mirror of the refusal in `saveProfile`: a retailer we hold full profiles for has
  // a card and an address that a login-only form would leave behind, so an account saved
  // through here would be half a profile with no way to finish it.
  if (takesProfiles && !raffleOnly && !(unfinished && loginId)) {
    return { ok: false, error: `${siteStyle(siteKey).label} needs a full checkout profile.` };
  }

  if (!loginId) return { ok: true, siteKey, login: null, raffleOnly };

  // Both predicates, as everywhere else: an id belonging to somebody else reads as
  // missing rather than as a refusal that would confirm it exists. Where the retailer takes
  // profiles, only a login with none behind it -- the one with a profile goes with that
  // profile, through deleteProfiles -- and a raffle-only one when the form says so.
  const login = await prisma.vaultAccount.findFirst({
    where: {
      id: loginId,
      discordUserId,
      siteKey,
      ...(takesProfiles ? { profiles: { none: {} } } : {}),
      ...(raffleOnly ? { raffleOnly: true } : {}),
    },
    select: { id: true, email: true, active: true, assigneeId: true, raffleOnly: true },
  });
  if (!login) return { ok: false, error: "Login not found." };
  // The login's own flag from here on, not the form's: it is what the change is labelled with.
  return { ok: true, siteKey, login, raffleOnly: login.raffleOnly };
}

/**
 * How a login is named in the runner's queue and the change notice: its email, and for a
 * raffle-only one, that it is -- so whoever loads it knows it goes in raffle groups only.
 */
const loginLabel = (email: string, raffleOnly: boolean) =>
  raffleOnly ? `${email} (raffle only)` : email;

/** Why a member with no full profile on the retailer can't add a raffle-only one. */
const needsFullProfile = (siteKey: string) => {
  const label = siteStyle(siteKey).label;
  return `Add a full ${label} profile first: a raffle-only profile's win is checked out with the address and card from one of your full ${label} profiles.`;
};

/**
 * Why an email can't be saved as a login here, in the words the member is told: it is somebody
 * else's, which tells them nothing about whose, or it is one of their own -- a login, a
 * raffle-only profile, or a full profile's login. Shared by saveLogin and addRaffleLogins, so a
 * pasted line is refused just as a typed one is.
 */
const emailTaken = (
  taken: { discordUserId: string; raffleOnly: boolean; profiles: unknown[] },
  viewerId: string,
  raffleOnly: boolean,
  siteKey: string,
) => {
  const label = siteStyle(siteKey).label;
  if (taken.discordUserId !== viewerId) return "That account email is already in use.";
  // One Target account is one entry: a profile on it is entered in raffles already.
  if (raffleOnly && taken.profiles.length > 0) {
    return `That email is already on one of your ${label} profiles, which is entered in raffles as it is.`;
  }
  return taken.raffleOnly
    ? "You already have that email as a raffle-only profile."
    : `You already have a ${label} login for that email.`;
};

/**
 * Add or update one retailer login.
 *
 * The whole record on a login-only retailer: an email, a password, and on a retailer that
 * asks for it at checkout the card's security code. No card number, no expiry and no
 * address -- those live in the member's own account at the retailer, which is where the
 * order is placed from. See `usesProfiles` and `storesCardCvv` in sites.ts.
 *
 * And a raffle-only login's, on a retailer with raffles: an email and a password, entered in
 * raffles and nothing else. See VaultAccount.raffleOnly.
 *
 * Both secrets are WRITE-ONLY like every other -- blank on an edit means "leave it
 * alone", and can never mean "clear it", because nothing can read the stored value back
 * to confirm that was the intent. Clearing a CVV that a retailer needs would also be a
 * silent way to break every future order on that login.
 */
export async function saveLogin(form: FormData): Promise<ActionResult> {
  const viewer = await requireMember();

  const target = await loginTarget(form, viewer.discordUserId);
  if (!target.ok) return target;
  const { siteKey, login, raffleOnly } = target;

  // A raffle-only login's win is checked out with the address and card of one of the
  // member's FULL profiles on the retailer, so adding one takes a full profile on file --
  // switched on or not: it is the saved details that get used. Editing one already added
  // doesn't, nor does removing their last full profile, which the profiles page warns of.
  if (raffleOnly && !login) {
    const full = await prisma.vaultProfile.count({
      where: { discordUserId: viewer.discordUserId, siteKey },
    });
    if (full === 0) return { ok: false, error: needsFullProfile(siteKey) };
  }

  const email = text(form, "email").toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, error: "Enter a valid account email." };

  const password = text(form, "accountPassword");
  if (!login && !password) {
    return { ok: false, error: `Enter the password for that ${siteStyle(siteKey).label} account.` };
  }

  // Only where the retailer actually asks for one. Anything submitted for a retailer that
  // doesn't is DISCARDED rather than stored -- the same rule guest checkout gets for a
  // password it cannot use, and it keeps a code out of a row nothing would ever read it
  // from.
  const wantsCvv = siteStoresCardCvv(siteKey);
  const cvv = wantsCvv ? text(form, "cardCvv") : "";
  if (cvv && !isPlausibleCvv(cvv)) {
    return { ok: false, error: "The security code is 3 digits — 4 on American Express." };
  }
  // Required to create, like the password: a login that cannot answer the CVV prompt fails
  // mid-order, by hand, at the one moment nobody can fix it. On an EDIT a blank field means
  // "keep the stored one", so a member changing their password is not made to retype it.
  if (!login && wantsCvv && !cvv) {
    return {
      ok: false,
      error: `${siteStyle(siteKey).label} asks for the card's security code at checkout — add it to save.`,
    };
  }

  try {
    // Checked BEFORE the write, though `(site_key, email)` is unique in the database
    // anyway: reaching the constraint throws, and the generic "couldn't save that" it
    // surfaces as does not tell the member that the address is the problem.
    //
    // Their OWN row is not a collision -- an edit that leaves the email alone has to save.
    const taken = await prisma.vaultAccount.findUnique({
      where: { siteKey_email: { siteKey, email } },
      select: {
        id: true,
        discordUserId: true,
        raffleOnly: true,
        profiles: { select: { id: true }, take: 1 },
      },
    });
    if (taken && taken.id !== login?.id) {
      return { ok: false, error: emailTaken(taken, viewer.discordUserId, raffleOnly, siteKey) };
    }

    if (!login) {
      const created = await prisma.vaultAccount.create({
        data: {
          siteKey,
          email,
          discordUserId: viewer.discordUserId,
          passwordEnc: encrypt(password, { entity: "vault_account", field: "password" }),
          // Bound to this entity and field by the AAD, so a ciphertext moved between
          // columns or tables fails to decrypt rather than quietly returning a value.
          cardCvvEnc: cvv ? encrypt(cvv, { entity: "vault_account", field: "card_cvv" }) : null,
          raffleOnly,
          assigneeId: await defaultAssignee(siteKey, viewer.discordUserId),
        },
        select: { id: true, assigneeId: true },
      });

      await recordChange(
        {
          actorDiscordId: viewer.discordUserId,
          ownerDiscordId: viewer.discordUserId,
          entity: VaultEntity.VAULT_ACCOUNT,
          entityId: created.id,
          action: VaultAction.CREATE,
          siteKey,
          assigneeId: created.assigneeId,
          label: loginLabel(email, raffleOnly),
        },
        viewer.displayName,
      );
    } else {
      const changed = [
        ...(login.email !== email ? ["account email"] : []),
        ...(password ? ["account password"] : []),
        ...(cvv ? ["card CVV"] : []),
      ];

      await prisma.vaultAccount.update({
        where: { id: login.id },
        data: {
          email,
          ...(password
            ? { passwordEnc: encrypt(password, { entity: "vault_account", field: "password" }) }
            : {}),
          // Absent means unchanged, never cleared -- see the note on this function.
          ...(cvv
            ? { cardCvvEnc: encrypt(cvv, { entity: "vault_account", field: "card_cvv" }) }
            : {}),
        },
      });

      // Nothing to record when the member reopened the form and saved it unchanged: an
      // audit row claiming an edit that didn't happen puts the login back in the
      // operator's queue and tells them to reload a password that never moved.
      if (changed.length) {
        await recordChange(
          {
            actorDiscordId: viewer.discordUserId,
            ownerDiscordId: viewer.discordUserId,
            entity: VaultEntity.VAULT_ACCOUNT,
            entityId: login.id,
            action: VaultAction.UPDATE,
            siteKey,
            assigneeId: login.assigneeId,
            label: loginLabel(email, raffleOnly),
            fields: changed,
          },
          viewer.displayName,
        );
      }
    }
  } catch (error) {
    // Never the raw error: it can echo the submitted row back to the browser.
    console.error("vault: saveLogin failed", error instanceof Error ? error.message : "unknown");
    return { ok: false, error: "Couldn't save that. Check the email isn't already in use." };
  }

  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

/** A pasted line that wasn't added, and why: by its number and email, never its password. */
export type PastedLineSkip = {
  /** Counted from 1, blank lines included, as the member's box numbers them. */
  line: number;
  /** The address read from the line; null when it held none, rather than echo what it did. */
  email: string | null;
  problem: string;
};

export type RaffleLoginPasteResult =
  { ok: true; added: number; skipped: PastedLineSkip[] } | { ok: false; error: string };

/**
 * Add several raffle-only profiles at once, pasted one `email:password` per line --
 * `email:::password` and `email;password` too, split as the logins import splits them
 * (splitAccountLine).
 *
 * Each line is held to what adding one by hand is (saveLogin): a retailer that takes them, a full
 * profile on file before any, a real address, a password, and an email not already saved here --
 * the member's own full and raffle-only profiles included -- refused in the same words. A line
 * that fails is skipped and reported by its number and email; the rest are added. A repeat of an
 * earlier line is skipped too, so the password kept is the first one given. A refusal of the
 * whole paste -- no full profile, nothing in it, more than PASTE_LIMIT lines -- adds none.
 *
 * Nothing pasted is sent back. A line holding no real address reports its email as null rather
 * than as what it did hold, which on a line pasted the wrong way round is the password.
 *
 * One notice for the paste and a row per account in the trail, as the profile import does: a ping
 * per account would bury the channel for one gesture.
 *
 * The box is read as sent, not trimmed like a field: a blank line at the top still counts, or
 * every number reported back would be off by it.
 */
export async function addRaffleLogins(form: FormData): Promise<RaffleLoginPasteResult> {
  const viewer = await requireMember();

  const siteKey = text(form, "siteKey");
  if (!isKnownSite(siteKey)) return { ok: false, error: "Unknown retailer." };
  const label = siteStyle(siteKey).label;
  if (!siteTakesRaffleLogins(siteKey)) {
    return { ok: false, error: `${label} has no raffles to enter.` };
  }
  // A pasted line has nowhere to put the card security code saveLogin wants for a new login where
  // the retailer asks for one. No retailer that takes raffle-only logins does.
  if (siteStoresCardCvv(siteKey)) {
    return {
      ok: false,
      error: `${label} asks for a security code with each login, so add them one at a time.`,
    };
  }

  const full = await prisma.vaultProfile.count({
    where: { discordUserId: viewer.discordUserId, siteKey },
  });
  if (full === 0) return { ok: false, error: needsFullProfile(siteKey) };

  const lines = String(form.get("accounts") ?? "").split(/\r?\n/);
  const isEntry = (line: string) => {
    const trimmed = line.trim();
    return trimmed !== "" && !trimmed.startsWith("#");
  };
  const entries = lines.filter(isEntry).length;
  if (entries === 0) {
    return { ok: false, error: "Paste at least one account: one email:password per line." };
  }
  if (entries > PASTE_LIMIT) {
    const commas = (n: number) => n.toLocaleString("en-US");
    return {
      ok: false,
      error: `That's ${commas(entries)} lines. Paste up to ${commas(PASTE_LIMIT)} at a time.`,
    };
  }

  const skipped: PastedLineSkip[] = [];
  const wanted = new Map<string, { line: number; password: string }>();
  lines.forEach((raw, index) => {
    if (!isEntry(raw)) return;
    const line = index + 1;
    const account = splitAccountLine(raw);
    if (!account) {
      skipped.push({ line, email: null, problem: "Not an email:password line." });
    } else if (!EMAIL_RE.test(account.email)) {
      skipped.push({ line, email: null, problem: "No valid email before the separator." });
    } else if (!account.password) {
      skipped.push({ line, email: account.email, problem: "No password after the email." });
    } else if (wanted.has(account.email)) {
      skipped.push({ line, email: account.email, problem: "Already further up the list." });
    } else {
      wanted.set(account.email, { line, password: account.password });
    }
  });

  // Saved here already, by anyone: one query for the lot, then each refused in saveLogin's words.
  if (wanted.size > 0) {
    const taken = await prisma.vaultAccount.findMany({
      where: { siteKey, email: { in: [...wanted.keys()] } },
      select: {
        email: true,
        discordUserId: true,
        raffleOnly: true,
        profiles: { select: { id: true }, take: 1 },
      },
    });
    for (const row of taken) {
      const entry = wanted.get(row.email);
      if (!entry) continue;
      skipped.push({
        line: entry.line,
        email: row.email,
        problem: emailTaken(row, viewer.discordUserId, true, siteKey),
      });
      wanted.delete(row.email);
    }
  }

  let added: { id: string; email: string; assigneeId: string }[] = [];
  if (wanted.size > 0) {
    try {
      const assigneeId = await defaultAssignee(siteKey, viewer.discordUserId);
      added = await prisma.vaultAccount.createManyAndReturn({
        data: [...wanted].map(([email, { password }]) => ({
          siteKey,
          email,
          discordUserId: viewer.discordUserId,
          passwordEnc: encrypt(password, { entity: "vault_account", field: "password" }),
          raffleOnly: true,
          assigneeId,
        })),
        // One saved since the check above -- in another tab, by anyone -- is left out rather
        // than failing the rest, and reported below.
        skipDuplicates: true,
        select: { id: true, email: true, assigneeId: true },
      });
    } catch (error) {
      // Not even the message: a failed write's can quote the rows it was handed. One statement,
      // so nothing was written.
      const code = error instanceof Error ? ((error as { code?: string }).code ?? error.name) : "";
      console.error("vault: addRaffleLogins failed", code || "unknown");
      return { ok: false, error: "Couldn't add those, and nothing was saved. Try again." };
    }
    const made = new Set(added.map((row) => row.email));
    for (const [email, { line }] of wanted) {
      if (!made.has(email)) {
        skipped.push({ line, email, problem: "That account email is already in use." });
      }
    }
  }

  if (added.length > 0) {
    await recordBulkChange(
      added.map((row) => ({
        actorDiscordId: viewer.discordUserId,
        ownerDiscordId: viewer.discordUserId,
        entity: VaultEntity.VAULT_ACCOUNT,
        entityId: row.id,
        action: VaultAction.CREATE,
        siteKey,
        assigneeId: row.assigneeId,
        label: loginLabel(row.email, true),
      })),
      viewer.displayName,
      `added ${added.length} ${siteKey} raffle-only account${added.length === 1 ? "" : "s"}`,
    );
    revalidatePath("/dashboard/profiles");
  }

  return { ok: true, added: added.length, skipped: skipped.sort((a, b) => a.line - b.line) };
}

/** Park a login without deleting it, so the credentials survive a break from a retailer. */
export async function setLoginActive(form: FormData): Promise<ActionResult> {
  const viewer = await requireMember();

  const target = await loginTarget(form, viewer.discordUserId);
  if (!target.ok) return target;
  const login = target.login;
  if (!login) return { ok: false, error: "Login not found." };

  const active = bool(form, "active");
  // Already there: not an error, and not worth an audit row claiming a change either.
  if (login.active === active) return { ok: true };

  await prisma.vaultAccount.update({ where: { id: login.id }, data: { active } });

  await recordChange(
    {
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: viewer.discordUserId,
      entity: VaultEntity.VAULT_ACCOUNT,
      entityId: login.id,
      action: active ? VaultAction.ACTIVATE : VaultAction.DEACTIVATE,
      siteKey: target.siteKey,
      assigneeId: login.assigneeId,
      label: loginLabel(login.email, target.raffleOnly),
    },
    viewer.displayName,
  );

  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

/**
 * Remove one login for good.
 *
 * One at a time, from the login's own panel, which asks first. Raffle-only ones can go several
 * at once too: see deleteRaffleLogins.
 *
 * Also how a login waiting to be finished is dropped instead, on a retailer that takes
 * profiles -- see `unfinished` on loginTarget -- and how a raffle-only login is removed. Its
 * raffle entries by name go with it (RaffleEntryAccount cascades), and the next Shikari export
 * takes its entry tasks out.
 */
export async function deleteLogin(form: FormData): Promise<ActionResult> {
  const viewer = await requireMember();

  const target = await loginTarget(form, viewer.discordUserId, { unfinished: true });
  if (!target.ok) return target;
  const login = target.login;
  if (!login) return { ok: false, error: "Login not found." };

  await prisma.vaultAccount.delete({ where: { id: login.id } });

  await recordChange(
    {
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: viewer.discordUserId,
      entity: VaultEntity.VAULT_ACCOUNT,
      entityId: login.id,
      action: VaultAction.DELETE,
      siteKey: target.siteKey,
      assigneeId: login.assigneeId,
      label: loginLabel(login.email, target.raffleOnly),
    },
    viewer.displayName,
  );

  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

/**
 * The member's own raffle-only logins among the ids a form names. Both predicates and the flag,
 * as everywhere: someone else's id, or a login a profile signs in with, selects nothing.
 */
async function raffleLoginsIn(form: FormData, discordUserId: string, active?: boolean) {
  const ids = form.getAll("loginId").map(String).filter(Boolean);
  return prisma.vaultAccount.findMany({
    where: {
      id: { in: ids },
      discordUserId,
      raffleOnly: true,
      profiles: { none: {} },
      ...(active === undefined ? {} : { active }),
    },
    select: { id: true, email: true, siteKey: true, assigneeId: true },
  });
}

type RaffleLogins = Awaited<ReturnType<typeof raffleLoginsIn>>;

/** One notification for one press, however many it changed -- see setProfilesActive. */
function recordRaffleLogins(
  viewer: { discordUserId: string; displayName: string },
  logins: RaffleLogins,
  action: VaultAction,
  did: string,
) {
  return recordBulkChange(
    logins.map((login) => ({
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: viewer.discordUserId,
      entity: VaultEntity.VAULT_ACCOUNT,
      entityId: login.id,
      action,
      siteKey: login.siteKey,
      assigneeId: login.assigneeId,
      label: loginLabel(login.email, true),
    })),
    viewer.displayName,
    `${did} ${logins.length} raffle-only account${logins.length === 1 ? "" : "s"}`,
  );
}

/** Switch several raffle-only logins on or off at once. Ones already there are left alone. */
export async function setRaffleLoginsActive(form: FormData): Promise<ActionResult> {
  const viewer = await requireMember();
  const active = bool(form, "active");
  const logins = await raffleLoginsIn(form, viewer.discordUserId, !active);
  if (logins.length === 0) return { ok: true };

  await prisma.vaultAccount.updateMany({
    where: { id: { in: logins.map((login) => login.id) } },
    data: { active },
  });
  await recordRaffleLogins(
    viewer,
    logins,
    active ? VaultAction.ACTIVATE : VaultAction.DEACTIVATE,
    active ? "enabled" : "disabled",
  );

  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

/** Remove several raffle-only logins at once, their raffle entries with them -- see deleteLogin. */
export async function deleteRaffleLogins(form: FormData): Promise<ActionResult> {
  const viewer = await requireMember();
  const logins = await raffleLoginsIn(form, viewer.discordUserId);
  if (logins.length === 0) return { ok: false, error: "Not found." };

  await prisma.vaultAccount.deleteMany({ where: { id: { in: logins.map((login) => login.id) } } });
  await recordRaffleLogins(viewer, logins, VaultAction.DELETE, "removed");

  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// App passwords
// ---------------------------------------------------------------------------

export async function saveEmailCredential(form: FormData): Promise<ActionResult> {
  const viewer = await requireMember();

  const email = text(form, "email").toLowerCase();
  const appPassword = text(form, "appPassword");
  if (!EMAIL_RE.test(email)) return { ok: false, error: "Enter a valid email address." };
  if (!appPassword) return { ok: false, error: "Enter the app password." };

  // WHO SERVES THE MAIL, not what the domain is called. A custom domain on Workspace or
  // Microsoft 365 takes an app password from its provider and reads over that provider's
  // IMAP host, so refusing it for not being @gmail.com turned away addresses that work
  // perfectly. The provider list stays closed -- an app password on an untested host is a
  // credential that silently never works, discovered mid-drop. See email-mx.ts.
  const { provider: imap, mailHost, lookupFailed } = await resolveMailProvider(email);
  if (lookupFailed) {
    // Distinguished from a rejection on purpose: DNS being briefly unreachable is not a
    // verdict about their address, and telling them it is sends them to change settings
    // that were never wrong.
    return {
      ok: false,
      error: `Couldn't check who handles mail for ${domainOf(email)} just now. Try again in a moment.`,
    };
  }
  if (!imap) return { ok: false, error: unsupportedMessage(email, mailHost) };

  const existing = await prisma.emailCredential.findUnique({
    where: { email },
    select: { id: true, discordUserId: true, imapHost: true },
  });
  if (existing && existing.discordUserId !== viewer.discordUserId) {
    // Deliberately the same wording as a success would not be -- but it must not
    // confirm that the address is registered to somebody else either.
    return { ok: false, error: "That address can't be added." };
  }

  const appPasswordEnc = encrypt(appPassword, {
    entity: "email_credential",
    field: "app_password",
  });

  const row = await prisma.emailCredential.upsert({
    where: { email },
    create: {
      email,
      discordUserId: viewer.discordUserId,
      appPasswordEnc,
      imapHost: imap.imapHost,
      imapPort: imap.imapPort,
    },
    // A new password invalidates whatever the last verification said. The host is
    // re-derived too: it is a fact about who serves the domain today, and a domain that
    // has moved from Workspace to Microsoft 365 would otherwise keep reading over the
    // wrong IMAP host until somebody noticed by hand.
    update: {
      appPasswordEnc,
      imapHost: imap.imapHost,
      imapPort: imap.imapPort,
      verifiedAt: null,
      lastError: null,
      // Cleared with the rest: the cooldown guards a mailbox against repeated failed
      // logins, and a password that just changed is the one case where retrying
      // immediately is the RIGHT thing. Someone who just fixed a typo should not be told
      // to wait a minute before finding out whether it worked.
      lastCheckedAt: null,
      // Order tracking (lib/orders/tracking.ts) holds off a refused password until a new one is
      // saved -- this is that. Another server's UIDs mean nothing here: a moved mailbox is read
      // afresh, and quietly, as a first read is.
      ordersRefusedAt: null,
      ordersWaitUntil: null,
      ...(existing && existing.imapHost !== imap.imapHost ? { ordersReadThrough: null } : {}),
    },
    select: { id: true },
  });

  // An address with its own password no longer forwards anywhere -- the two claims are
  // mutually exclusive, and leaving the alias behind would make coverage depend on the
  // order the two tables happen to be read in.
  await prisma.emailAlias.deleteMany({ where: { email, discordUserId: viewer.discordUserId } });

  await recordChange(
    {
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: viewer.discordUserId,
      entity: VaultEntity.EMAIL_CREDENTIAL,
      entityId: row.id,
      action: existing ? VaultAction.UPDATE : VaultAction.CREATE,
      // A mailbox serves every retailer its owner uses, so it belongs to no one runner.
      assigneeId: null,
      label: email,
      fields: ["app password"],
    },
    viewer.displayName,
  );

  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

/**
 * Mark an address as forwarding into a mailbox that already has an app password.
 *
 * Ten Target accounts on ten addresses that all land in one Gmail need one app password,
 * not ten. Rather than asking for the same password ten times -- which would mean ten
 * ciphertexts to rotate when the member revokes it -- the address points at the mailbox.
 *
 * Three rules, all enforced here rather than trusted from the form:
 *   - The destination credential must be the member's own.
 *   - An address that holds its own app password cannot also forward; that would be two
 *     answers to "where does this code arrive".
 *   - An address cannot forward to itself.
 */
export async function saveEmailAlias(form: FormData): Promise<ActionResult> {
  const viewer = await requireMember();
  const email = text(form, "email").toLowerCase();
  const credentialId = text(form, "credentialId");

  if (!email || !EMAIL_RE.test(email)) return { ok: false, error: "Enter a valid email address." };
  if (!credentialId) return { ok: false, error: "Pick the inbox it forwards to." };

  const credential = await prisma.emailCredential.findFirst({
    where: { id: credentialId, discordUserId: viewer.discordUserId },
    select: { id: true, email: true },
  });
  if (!credential) return { ok: false, error: "Not found." };

  if (credential.email.toLowerCase() === email) {
    return { ok: false, error: "That address already has its own app password." };
  }

  const ownPassword = await prisma.emailCredential.findFirst({
    where: { email, discordUserId: viewer.discordUserId },
    select: { id: true },
  });
  if (ownPassword) {
    return {
      ok: false,
      error: "That address has its own app password. Remove it first if it forwards instead.",
    };
  }

  // Unique on email globally, so a re-point is an update rather than a second row.
  const existing = await prisma.emailAlias.findUnique({
    where: { email },
    select: { id: true, discordUserId: true },
  });
  if (existing && existing.discordUserId !== viewer.discordUserId) {
    return { ok: false, error: "That address is already claimed." };
  }

  const row = await prisma.emailAlias.upsert({
    where: { email },
    create: { discordUserId: viewer.discordUserId, email, credentialId: credential.id },
    update: { credentialId: credential.id },
    select: { id: true },
  });

  await recordChange(
    {
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: viewer.discordUserId,
      entity: VaultEntity.EMAIL_ALIAS,
      entityId: row.id,
      action: existing ? VaultAction.UPDATE : VaultAction.CREATE,
      // A mailbox serves every retailer its owner uses, so it belongs to no one runner.
      assigneeId: null,
      label: `${email} -> ${credential.email}`,
      fields: ["forwards to"],
    },
    viewer.displayName,
  );

  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

/** The most addresses one bulk forward takes: past any member's count, and a bound on one POST. */
const MAX_FORWARDS = 1000;

export type ForwardManyResult =
  | { ok: true; forwarded: number; to: string; skipped: ForwardSkip[] }
  | { ok: false; error: string };

/**
 * Point many addresses at one inbox at once: saveEmailAlias for a whole selection.
 *
 * A member who adds 200 profiles on addresses that all land in one Gmail had to pick that
 * Gmail 200 times. The rules are the single action's, per address, decided in planForwards,
 * which also only takes addresses on the member's own logins.
 *
 * An address that can't be forwarded is skipped and named, never fatal: one stale row in a
 * selection of 200 shouldn't cost the other 199. One notification for the lot, like every
 * other bulk change, with every row stamped at the same instant.
 */
export async function forwardEmailAddresses(form: FormData): Promise<ForwardManyResult> {
  const viewer = await requireMember();
  const credentialId = text(form, "credentialId");
  const emails = [
    ...new Set(
      form
        .getAll("email")
        .map((value) => String(value).trim().toLowerCase())
        .filter(Boolean),
    ),
  ];

  if (emails.length === 0) return { ok: false, error: "Tick the addresses to forward." };
  if (!credentialId) return { ok: false, error: "Pick the inbox they forward to." };
  if (emails.length > MAX_FORWARDS) {
    return {
      ok: false,
      error: `That's ${emails.length} addresses. Forward up to ${MAX_FORWARDS} at a time.`,
    };
  }

  const inbox = await prisma.emailCredential.findFirst({
    where: { id: credentialId, discordUserId: viewer.discordUserId },
    select: { id: true, email: true },
  });
  if (!inbox) return { ok: false, error: "Not found." };

  const [logins, passwords, aliases] = await Promise.all([
    prisma.vaultAccount.findMany({
      where: { discordUserId: viewer.discordUserId },
      select: { email: true },
    }),
    prisma.emailCredential.findMany({
      where: { discordUserId: viewer.discordUserId },
      select: { email: true },
    }),
    // Every member's, not just theirs: a forwarded address is unique across members.
    prisma.emailAlias.findMany({
      where: { email: { in: emails } },
      select: { id: true, email: true, discordUserId: true, credentialId: true },
    }),
  ]);

  const plan = planForwards({
    emails,
    inbox,
    viewerId: viewer.discordUserId,
    logins: logins.map((login) => login.email),
    ownPasswords: passwords.map((password) => password.email),
    aliases,
  });

  const created = await prisma.$transaction(async (tx) => {
    const rows =
      plan.create.length === 0
        ? []
        : await tx.emailAlias.createManyAndReturn({
            data: plan.create.map((email) => ({
              discordUserId: viewer.discordUserId,
              email,
              credentialId: inbox.id,
            })),
            // Claimed by somebody else since the read above: theirs stays theirs.
            skipDuplicates: true,
            select: { id: true, email: true },
          });
    if (plan.repoint.length > 0) {
      await tx.emailAlias.updateMany({
        where: {
          id: { in: plan.repoint.map((alias) => alias.id) },
          discordUserId: viewer.discordUserId,
        },
        data: { credentialId: inbox.id },
      });
    }
    return rows;
  });

  const made = new Set(created.map((row) => row.email));
  const skipped = [
    ...plan.skipped,
    ...plan.create
      .filter((email) => !made.has(email))
      .map((email) => ({ email, why: "is already claimed" })),
  ];

  const changed = [
    ...created.map((row) => ({ ...row, action: VaultAction.CREATE })),
    ...plan.repoint.map((row) => ({ ...row, action: VaultAction.UPDATE })),
  ];
  const changes = changed.map((row) => ({
    actorDiscordId: viewer.discordUserId,
    ownerDiscordId: viewer.discordUserId,
    entity: VaultEntity.EMAIL_ALIAS,
    entityId: row.id,
    action: row.action,
    // A mailbox serves every retailer its owner uses, so it belongs to no one runner.
    assigneeId: null,
    label: `${row.email} -> ${inbox.email}`,
    fields: ["forwards to"],
  }));
  const n = changes.length;
  if (n > 0) {
    await recordBulkChange(
      changes,
      viewer.displayName,
      `forwarded ${n} address${n === 1 ? "" : "es"} to \`${inbox.email}\``,
      // The notice names the inbox once, so its list needs only the addresses.
      {
        listed: changes.map((change, i) => ({ ...change, label: changed[i].email })),
        at: new Date(),
      },
    );
  }

  revalidatePath("/dashboard/profiles");
  return { ok: true, forwarded: n, to: inbox.email, skipped };
}

export async function deleteEmailAlias(form: FormData): Promise<ActionResult> {
  const viewer = await requireMember();
  const id = text(form, "aliasId");

  const existing = await prisma.emailAlias.findFirst({
    where: { id, discordUserId: viewer.discordUserId },
    select: { id: true, email: true, credential: { select: { email: true } } },
  });
  if (!existing) return { ok: false, error: "Not found." };

  await prisma.emailAlias.delete({ where: { id: existing.id } });

  await recordChange(
    {
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: viewer.discordUserId,
      entity: VaultEntity.EMAIL_ALIAS,
      entityId: existing.id,
      action: VaultAction.DELETE,
      // A mailbox serves every retailer its owner uses, so it belongs to no one runner.
      assigneeId: null,
      label: `${existing.email} -> ${existing.credential.email}`,
    },
    viewer.displayName,
  );

  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

export async function deleteEmailCredential(form: FormData): Promise<ActionResult> {
  const viewer = await requireMember();
  const id = text(form, "credentialId");

  const existing = await prisma.emailCredential.findFirst({
    where: { id, discordUserId: viewer.discordUserId },
    select: { id: true, email: true },
  });
  if (!existing) return { ok: false, error: "Not found." };

  await prisma.emailCredential.delete({ where: { id: existing.id } });

  await recordChange(
    {
      actorDiscordId: viewer.discordUserId,
      ownerDiscordId: viewer.discordUserId,
      entity: VaultEntity.EMAIL_CREDENTIAL,
      entityId: existing.id,
      action: VaultAction.DELETE,
      // A mailbox serves every retailer its owner uses, so it belongs to no one runner.
      assigneeId: null,
      label: existing.email,
    },
    viewer.displayName,
  );

  revalidatePath("/dashboard/profiles");
  return { ok: true };
}
