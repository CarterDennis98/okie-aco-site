import { plural } from "@/lib/format";
import { NEEDS_FIXING, profilesHref } from "@/lib/vault/profile-tabs";

/**
 * What a member has to fix for their profiles to check out and their orders to be tracked, as
 * the dashboard lists it: worst first, each with the part of the Profiles page that fixes it.
 * Pure.
 */

export type Fix = { text: string; href: string };

const PROFILES = profilesHref({ site: NEEDS_FIXING });
const PASSWORDS = profilesHref({ tab: "app-passwords" });

type Profile = { cardExpired: boolean; failures: unknown; error: unknown };

type Tracking = {
  on: boolean;
  /** Mailboxes whose app password stopped working. */
  refused: readonly string[];
  /** Per retailer, order emails with no app password. */
  uncovered: readonly { label: string; emails: readonly string[] }[];
};

export function memberFixes({
  profiles,
  needingAppPassword,
  tracking,
}: {
  profiles: readonly Profile[];
  /** Emails a retailer sends sign-in codes to, with no app password to read them with. */
  needingAppPassword: readonly string[];
  tracking: Tracking;
}): Fix[] {
  const fixes: Fix[] = [];
  const say = (n: number, one: string, many: string, href: string) => {
    if (n > 0) fixes.push({ text: `${n} ${plural(n, one, many)}`, href });
  };

  // First: these are already out of the bot, not just at risk.
  say(
    profiles.filter((p) => p.error).length,
    "profile has an error",
    "profiles have errors",
    PROFILES,
  );
  say(
    profiles.filter((p) => p.failures).length,
    "profile has failed checkouts",
    "profiles have failed checkouts",
    PROFILES,
  );
  say(
    profiles.filter((p) => p.cardExpired).length,
    "card has expired",
    "cards have expired",
    PROFILES,
  );
  say(
    needingAppPassword.length,
    "email needs an app password",
    "emails need an app password",
    PASSWORDS,
  );

  if (!tracking.on) return fixes;
  for (const email of tracking.refused) {
    fixes.push({ text: `The app password for ${email} stopped working`, href: PASSWORDS });
  }
  // Only the ones not already counted above: a Pokémon Center email needs no app password to
  // check out, just to have its orders tracked.
  const counted = new Set(needingAppPassword);
  for (const { label, emails } of tracking.uncovered) {
    const left = emails.filter((email) => !counted.has(email));
    if (left.length === 0) continue;
    fixes.push({
      text:
        left.length === 1
          ? `${left[0]} needs an app password to track its ${label} orders`
          : `${left.length} ${label} emails need an app password to track their orders`,
      href: PASSWORDS,
    });
  }
  return fixes;
}
