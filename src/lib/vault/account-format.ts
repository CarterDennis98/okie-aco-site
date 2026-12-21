/**
 * The line shapes the accounts export can write: one login per line, email first, then the
 * password, split by whatever the bot loading the file expects.
 *
 *   colon          email:password      what every accounts file was before there was a choice
 *   triple-colon   email:::password
 *   semicolon      email;password
 *
 * The team runs different bots, and they don't agree on the separator. Everything else about
 * the file is the same, so the shape is a choice made at download time rather than another
 * export format.
 *
 * Shared by the export route, which writes these lines (toAccountList), the logins import,
 * which reads all of them back (parseAccountList), the raffle-only paste box, which reads them
 * from what a member pastes (addRaffleLogins), and the profiles page, which offers the choice and
 * the box. Pure, so a client component can import it.
 */
export const ACCOUNT_FORMATS = {
  colon: ":",
  "triple-colon": ":::",
  semicolon: ";",
} as const satisfies Record<string, string>;

export type AccountFormat = keyof typeof ACCOUNT_FORMATS;

/** In the order the picker lists them. */
export const ACCOUNT_FORMAT_KEYS = Object.keys(ACCOUNT_FORMATS) as AccountFormat[];

/** What a URL with no `sep` gets: the file every bot was loaded with before the choice. */
export const DEFAULT_ACCOUNT_FORMAT: AccountFormat = "colon";

export function isAccountFormat(value: unknown): value is AccountFormat {
  return typeof value === "string" && Object.hasOwn(ACCOUNT_FORMATS, value);
}

/** "email:::password" -- the line itself, which is how a bot's own docs describe it. */
export function accountFormatLabel(format: AccountFormat): string {
  return `email${ACCOUNT_FORMATS[format]}password`;
}

/**
 * One line of an accounts list split into its email and password, whichever shape above it is
 * in; null when it has no separator, or nothing before one.
 *
 * The email ends at the FIRST ":" or ";", neither of which a real address holds, and the
 * password is everything after that separator: passwords containing colons and semicolons are
 * common, and splitting on every one would silently truncate them. ":::" there is one separator
 * -- reading it as ":" would give every password of an `email:::password` file "::" stuck to the
 * front. That leaves one line ambiguous, an `email:password` whose password itself starts with
 * "::", and it is read as the `email:::password` a bot's file actually holds.
 *
 * The email comes back lowercased. Whether it is a real address, and whether there is a
 * password, is the caller's to judge: the logins import drops such a line, the paste box says
 * what's wrong with it.
 */
export function splitAccountLine(line: string): { email: string; password: string } | null {
  const trimmed = line.trim();
  const split = trimmed.search(/[:;]/);
  if (split <= 0) return null;
  const separator = trimmed.startsWith(":::", split) ? ":::" : trimmed[split];
  return {
    email: trimmed.slice(0, split).trim().toLowerCase(),
    password: trimmed.slice(split + separator.length),
  };
}

/**
 * The most lines the raffle-only paste box takes in one go: room for a member's whole list of
 * accounts, and still far inside the 1 MB a Server Action accepts -- a thousand ordinary lines are
 * well under 100 KB. More is pasted again.
 */
export const PASTE_LIMIT = 1000;
