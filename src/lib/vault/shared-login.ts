import { siteProfilesPerAccount, siteStyle } from "@/lib/sites";

/**
 * Several profiles on one login: which ones share it, and when it has no room for another.
 *
 * A login carries one profile everywhere but Topps, where a member runs up to five on one
 * account -- the same email and address, a different card each. See profilesPerAccount in
 * sites.ts for why.
 *
 * THE LOGIN IS ALL THEY SHARE, so it is the one thing that changes for all of them at once: a new
 * password is the account's password, whichever profile it was typed on. The name, phone, address
 * and card are each profile's own, even where they were copied from another to begin with.
 *
 * Pure, so the form can say these things before a save and the actions can refuse with them. The
 * writes are in login-store.ts.
 */

/**
 * Where an email puts a profile among the member's others on the retailer:
 *
 *   alone    On a login with nobody else on it: a new one, or the one it already has to itself.
 *   shared   On the login it has now, which others are on too.
 *   joining  On another of their logins, which has room.
 *   full     On another of their logins, which hasn't.
 *   leaving  Off a login others are on, to an email none of theirs has. Either this profile gets
 *            a login of its own or the one they share gets a new email, and only the member knows
 *            which they mean.
 */
export type LoginStanding = {
  is: "alone" | "shared" | "joining" | "full" | "leaving";
  /** The others on that login, by name. For `leaving`, on the one it's leaving. */
  with: string[];
};

/**
 * Where `email` would put a profile, for the form to say before the save and ask for what it needs.
 * saveProfile decides for itself, from the rows. `others` leaves out the profile being edited, and
 * `now` is the email that one has already.
 */
export function loginStanding(
  siteKey: string,
  others: readonly { name: string; email: string }[],
  email: string,
  now?: string,
): LoginStanding {
  const limit = siteProfilesPerAccount(siteKey);
  if (limit === 1 || !email.trim()) return { is: "alone", with: [] };

  const on = (address: string) => profilesOnLogin(others, address).map((profile) => profile.name);
  const there = on(email);
  const stays = now !== undefined && email.trim().toLowerCase() === now.toLowerCase();
  if (there.length > 0) {
    return { is: stays ? "shared" : there.length < limit ? "joining" : "full", with: there };
  }
  const left = now === undefined || stays ? [] : on(now);
  return { is: left.length > 0 ? "leaving" : "alone", with: left };
}

/**
 * The profiles that sign in with this email. Give it one retailer's: an email is one login there,
 * and the same email on another retailer is a different account.
 */
export function profilesOnLogin<T extends { email: string }>(
  profiles: readonly T[],
  email: string,
): T[] {
  const wanted = email.trim().toLowerCase();
  return wanted ? profiles.filter((profile) => profile.email.toLowerCase() === wanted) : [];
}

/**
 * Why a login takes no more profiles, for whoever just tried to add one. `names` are the ones on
 * it already: where it takes only one, that profile is named, so the member can go straight to it.
 */
export function loginFull(siteKey: string, names: readonly string[]): string {
  const limit = siteProfilesPerAccount(siteKey);
  return limit === 1
    ? `${names[0]} already uses that email on this retailer. Each profile needs its own.`
    : `That ${siteStyle(siteKey).label} account already has ${limit} profiles on it, the most it can take. Use another account for this one.`;
}
