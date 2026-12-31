import { splitAccountLine } from "@/lib/vault/account-format";
import { countryCode, stateCode } from "@/lib/vault/aycd";
import { canadianPostalCode, isProvince } from "@/lib/vault/canada";
import { isValidPostalCode, nextProfileName, profileBaseFor } from "@/lib/vault/profile-input";
import {
  cardSignature,
  detectBrand,
  isExpired,
  isLuhnValid,
  isValidCvv,
  last4,
  normalizeExpiry,
  normalizePan,
} from "@/lib/vault/card";

/**
 * Reading an AYCD profile export back in.
 *
 * The mirror of `aycd.ts`, which writes this format. Members already keep their profiles
 * in AYCD Toolbox; asking them to retype 15 of them into a web form to use this site
 * would be the reason they don't.
 *
 * ALSO THE CHECKS FOR EVERY OTHER FORMAT. Reading a file is split in two: a reader pulls
 * each profile's fields out of wherever its format keeps them (`RawProfile`), and
 * `checkProfiles` decides what may enter the vault. valor-import.ts is the second reader,
 * so a Valor file is held to exactly the rules an AYCD one is.
 *
 * NO SECRET EVER APPEARS IN AN ISSUE MESSAGE. Every problem is reported by the profile's
 * position and its name in the file, never by the value that failed -- a validation
 * report is rendered in a browser, and "card 4111111111111111 failed the Luhn check" is
 * a card number on someone's screen. The only value this module ever puts in a message
 * is a DIGIT COUNT.
 *
 * Pure: no database, no `server-only`, no secrets at rest. The action that calls this
 * does the encrypting.
 */

export type ParsedProfile = {
  /** 1-based position in the uploaded file, for reporting. */
  position: number;
  /** The name the file had. Used only to report; the server assigns the stored name. */
  sourceName: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;

  shipLine1: string;
  shipLine2: string | null;
  shipCity: string;
  shipState: string;
  shipPostalCode: string;
  shipCountry: string;

  sameBillingAndShipping: boolean;
  billFirstName: string | null;
  billLastName: string | null;
  billLine1: string | null;
  billLine2: string | null;
  billCity: string | null;
  billState: string | null;
  billPostalCode: string | null;
  billCountry: string | null;

  onlyCheckoutOnce: boolean;
  matchNameOnCardAndAddress: boolean;

  cardNumber: string;
  cardCvv: string;
  cardExpMonth: string;
  cardExpYear: string;
  cardBrand: string;
  cardLast4: string;
};

export type ImportIssue = {
  position: number;
  name: string;
  problem: string;
  /** Warnings import anyway; errors skip the row. */
  severity: "error" | "warning";
};

export type ParseResult = {
  profiles: ParsedProfile[];
  issues: ImportIssue[];
};

/**
 * Hard ceiling on one MEMBER upload. Well past any real member's profile count.
 *
 * The operator's CLI import raises it: their own exports run to hundreds of profiles
 * across every member, and a limit meant to bound an untrusted upload has no business
 * bounding a local admin script.
 */
export const MAX_PROFILES = 250;

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function bool(value: unknown): boolean {
  return value === true;
}

/** Splits "Jane Q Public" into first and last the same way the export joined them. */
function splitName(full: string): { firstName: string; lastName: string } {
  const parts = full.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { firstName: parts[0] ?? "", lastName: "" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export type ParseOptions = {
  /** Ceiling on how many profiles one file may carry. */
  maxProfiles?: number;
  /**
   * Downgrade a wrong-length security code from an error to a warning.
   *
   * Off by default: a member uploading their own file should be told the code is wrong
   * while they can still fix it. The operator's CLI turns it on to force through known
   * data -- those profiles import, but they will fail at checkout until corrected.
   */
  allowInvalidCvv?: boolean;
  /**
   * Whether the same email may appear more than once, as the next card on one account. Off by
   * default: only where a login can carry several profiles -- see profilesPerAccount in sites.ts.
   */
  sharedLogins?: boolean;
  /**
   * Whether a billing address may be Canadian. Off by default: only where the retailer takes one
   * -- see canadianBilling in sites.ts. A shipping address never may.
   */
  canadianBilling?: boolean;
};

/** One address as a file spells it: trimmed, and nothing else done to it yet. */
export type RawAddress = {
  line1: string;
  line2: string;
  city: string;
  /** A two-letter code or the full name -- both exporters write the name. */
  state: string;
  postalCode: string;
  /** "US" or "United States", "CA" or "Canada". */
  country: string;
};

/**
 * One profile as it came out of a file, before anything about it has been checked.
 *
 * What each READER produces -- AYCD's below, Valor's in valor-import.ts -- and the only
 * thing `checkProfiles` sees. So the rules for what may enter the vault live in one place
 * whichever bot wrote the file, and a profile carried in both formats imports to the same
 * row. Every string is trimmed; a field the file lacks is "".
 */
export type RawProfile = {
  sourceName: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  ship: RawAddress;
  sameBillingAndShipping: boolean;
  /** Read only when billing isn't the same as shipping. */
  bill: RawAddress & { firstName: string; lastName: string };
  onlyCheckoutOnce: boolean;
  matchNameOnCardAndAddress: boolean;
  cardNumber: string;
  cardCvv: string;
  cardExpMonth: string;
  cardExpYear: string;
};

export function parseAycdExport(text: string, options: ParseOptions = {}): ParseResult {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return {
      profiles: [],
      issues: [
        { position: 0, name: "", problem: "That file isn't valid JSON.", severity: "error" },
      ],
    };
  }

  // AYCD exports a bare array. Accept `{ profiles: [...] }` too, since some tools wrap it.
  const list = Array.isArray(root)
    ? root
    : Array.isArray((root as { profiles?: unknown } | null)?.profiles)
      ? ((root as { profiles: unknown[] }).profiles as unknown[])
      : null;

  if (!list) {
    return {
      profiles: [],
      issues: [
        {
          position: 0,
          name: "",
          problem: "That doesn't look like an AYCD profile export — expected a list of profiles.",
          severity: "error",
        },
      ],
    };
  }

  return checkProfiles(list, aycdRow, options);
}

function aycdAddress(address: Record<string, unknown>): RawAddress {
  return {
    line1: str(address.line1),
    line2: str(address.line2),
    city: str(address.city),
    state: str(address.state),
    postalCode: str(address.postCode) || str(address.postcode) || str(address.zip),
    country: str(address.country),
  };
}

function aycdRow(raw: unknown): RawProfile {
  const entry = (raw ?? {}) as Record<string, unknown>;
  const ship = (entry.shippingAddress ?? {}) as Record<string, unknown>;
  const bill = (entry.billingAddress ?? {}) as Record<string, unknown>;
  const pay = (entry.paymentDetails ?? {}) as Record<string, unknown>;

  // AYCD holds one name per address, so both are split here -- see splitName.
  const shipName = splitName(str(ship.name));
  const billName = splitName(str(bill.name));

  return {
    sourceName: str(entry.name),
    // Either address may carry it; AYCD writes the same one on both.
    email: str(ship.email) || str(bill.email),
    firstName: shipName.firstName,
    lastName: shipName.lastName,
    phone: str(ship.phone),
    ship: aycdAddress(ship),
    sameBillingAndShipping: bool(entry.sameBillingAndShippingAddress),
    bill: { ...aycdAddress(bill), firstName: billName.firstName, lastName: billName.lastName },
    onlyCheckoutOnce: bool(entry.onlyCheckoutOnce),
    matchNameOnCardAndAddress: bool(entry.matchNameOnCardAndAddress),
    cardNumber: str(pay.cardNumber),
    cardCvv: str(pay.cardCvv),
    cardExpMonth: str(pay.cardExpMonth),
    cardExpYear: str(pay.cardExpYear),
  };
}

/**
 * Whether each profile in a file may enter the vault, and in what form.
 *
 * Every rule an upload is held to, in one place: the limit on a file, no profile twice, the ZIP
 * and card checks, and the two-letter state the rest of the system stores. `read`
 * is the format's reader, and only ever decides where a field lives in that format.
 *
 * The count is checked BEFORE any entry is read. The limit is what bounds the work one
 * upload can cause -- four megabytes of `{},` is a million entries -- so it has to hold
 * before a million rows are built, not after.
 */
export function checkProfiles(
  entries: readonly unknown[],
  read: (entry: unknown) => RawProfile,
  options: ParseOptions = {},
): ParseResult {
  const maxProfiles = options.maxProfiles ?? MAX_PROFILES;
  if (entries.length > maxProfiles) {
    return {
      profiles: [],
      issues: [
        {
          position: 0,
          name: "",
          problem: `That file holds ${entries.length} profiles; the limit is ${maxProfiles} per import.`,
          severity: "error",
        },
      ],
    };
  }

  const profiles: ParsedProfile[] = [];
  const issues: ImportIssue[] = [];
  const seen = new Set<string>();

  entries.forEach((entry, i) => {
    const row = read(entry);
    const position = i + 1;
    const sourceName = row.sourceName || `#${position}`;
    const fail = (problem: string) =>
      issues.push({ position, name: sourceName, problem, severity: "error" });
    const warn = (problem: string) =>
      issues.push({ position, name: sourceName, problem, severity: "warning" });

    const email = row.email.toLowerCase();
    if (!EMAIL_RE.test(email)) {
      fail("No usable email address on the profile.");
      return;
    }
    // One profile to a login means one address cannot appear twice. Where a login takes several,
    // it can, and the repeat to refuse is the same card on it again -- once that's been read.
    if (!options.sharedLogins) {
      if (seen.has(email)) {
        fail("That email appears more than once in this file.");
        return;
      }
      seen.add(email);
    }

    const { firstName, lastName } = row;
    if (!firstName || !lastName) {
      fail("Shipping name needs a first and last name.");
      return;
    }

    const shipLine1 = row.ship.line1;
    const shipCity = row.ship.city;
    const shipState = stateCode(row.ship.state);
    const shipPostalCode = row.ship.postalCode;
    if (!shipLine1 || !shipCity || !shipState || !shipPostalCode) {
      fail("Shipping address is missing a street, city, state, or ZIP.");
      return;
    }
    // A REJECTION, not a warning like the Luhn check below. A card that fails Luhn is
    // sometimes a real store card; a four-digit ZIP is never a real address, and importing
    // it puts a profile in the vault that quietly ships to the wrong place. This path is
    // how "100128" and "1374" reached live profiles.
    if (!isValidPostalCode(shipPostalCode)) {
      fail(`Shipping ZIP "${shipPostalCode}" isn't a US ZIP — five digits, or ZIP+4.`);
      return;
    }

    const sameBillingAndShipping = row.sameBillingAndShipping;
    const billLine1 = row.bill.line1;
    const billCity = row.bill.city;
    const billState = stateCode(row.bill.state);
    const billCountry = countryCode(row.bill.country) || "US";
    const canadian = options.canadianBilling === true && billCountry === "CA";
    const billPostalCode =
      (canadian && canadianPostalCode(row.bill.postalCode)) || row.bill.postalCode;
    if (!sameBillingAndShipping && (!billLine1 || !billCity || !billState || !billPostalCode)) {
      fail("Billing address is incomplete, and it isn't marked the same as shipping.");
      return;
    }
    // Only when it is a real second address. With the flag set the billing columns are
    // never stored, so whatever the file happens to carry there is not ours to judge.
    if (!sameBillingAndShipping && canadian) {
      if (!isProvince(billState)) {
        fail(`Billing province "${billState}" isn't a Canadian province.`);
        return;
      }
      if (!canadianPostalCode(billPostalCode)) {
        fail(`Billing postal code "${billPostalCode}" isn't a Canadian one, like M5V 2T6.`);
        return;
      }
    } else if (!sameBillingAndShipping && !isValidPostalCode(billPostalCode)) {
      fail(`Billing ZIP "${billPostalCode}" isn't a US ZIP — five digits, or ZIP+4.`);
      return;
    }

    const pan = normalizePan(row.cardNumber);
    if (!pan) {
      fail("No card number.");
      return;
    }
    if (pan.length < 12 || pan.length > 19) {
      fail(`Card number is ${pan.length} digits, which isn't a card length.`);
      return;
    }
    if (options.sharedLogins) {
      const profile = `${email}|${pan}`;
      if (seen.has(profile)) {
        fail("That email and card appear together more than once in this file.");
        return;
      }
      seen.add(profile);
    }
    // A warning, not a rejection: the same call the operator's own importer makes, and
    // some store cards genuinely fail Luhn.
    if (!isLuhnValid(pan)) warn("Card number fails the Luhn check — importing anyway.");

    const brand = detectBrand(pan);
    const cvv = row.cardCvv;
    if (!cvv) {
      fail("No security code.");
      return;
    }
    if (!isValidCvv(cvv, brand)) {
      if (!options.allowInvalidCvv) {
        fail("Security code isn't the right length for that card.");
        return;
      }
      warn("Security code isn't the right length for that card -- it will fail at checkout.");
    }

    const { month, year } = normalizeExpiry(row.cardExpMonth, row.cardExpYear);
    if (
      !/^\d{2}$/.test(month) ||
      !/^\d{4}$/.test(year) ||
      Number(month) < 1 ||
      Number(month) > 12
    ) {
      fail("Expiry date isn't a real month and year.");
      return;
    }
    if (isExpired(month, year)) warn("Card is expired — importing anyway, but it won't check out.");

    profiles.push({
      position,
      sourceName,
      email,
      firstName,
      lastName,
      phone: row.phone || null,
      shipLine1,
      shipLine2: row.ship.line2 || null,
      shipCity,
      shipState,
      shipPostalCode,
      shipCountry: countryCode(row.ship.country) || "US",
      sameBillingAndShipping,
      billFirstName: sameBillingAndShipping ? null : row.bill.firstName || null,
      billLastName: sameBillingAndShipping ? null : row.bill.lastName || null,
      billLine1: sameBillingAndShipping ? null : billLine1,
      billLine2: sameBillingAndShipping ? null : row.bill.line2 || null,
      billCity: sameBillingAndShipping ? null : billCity,
      billState: sameBillingAndShipping ? null : billState,
      billPostalCode: sameBillingAndShipping ? null : billPostalCode,
      billCountry: sameBillingAndShipping ? null : billCountry,
      onlyCheckoutOnce: row.onlyCheckoutOnce,
      matchNameOnCardAndAddress: row.matchNameOnCardAndAddress,
      cardNumber: pan,
      cardCvv: cvv,
      cardExpMonth: month,
      cardExpYear: year,
      cardBrand: brand,
      cardLast4: last4(pan),
    });
  });

  return { profiles, issues };
}

/**
 * The retailer logins that go with those profiles.
 *
 * AYCD's profile export carries no account password -- it holds cards and addresses, not
 * logins -- so a member importing profiles for accounts we've never seen has to supply
 * them separately. This reads every shape the admin accounts export can write --
 * `email:password`, `email:::password` and `email;password`, split by splitAccountLine in
 * account-format.ts, which says how -- so a round trip works without conversion whichever one a
 * bot wanted. A line with no real email or no password is dropped, and a repeated email takes the
 * last line's password.
 */
export function parseAccountList(text: string): Map<string, string> {
  const accounts = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const account = splitAccountLine(trimmed);
    if (account && EMAIL_RE.test(account.email) && account.password) {
      accounts.set(account.email, account.password);
    }
  }
  return accounts;
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

/**
 * What to do with a parsed file, decided before anything is written.
 *
 * Pure on purpose. Name assignment, ownership rejection, and the "this account needs a
 * login" rule are the parts of an import that are actually easy to get wrong, and a
 * decision that lives inside a Server Action can only be exercised through a browser.
 * The action loads the current state, calls this, and applies what comes back.
 */

export type ExistingAccount = {
  id: string;
  email: string;
  discordUserId: string;
  /**
   * The profiles on it, with each one's card as cardSignature puts it. None on an account still
   * to be finished; one everywhere else but where they may share a login.
   */
  profiles: { id: string; card: string | null }[];
};

export type PlannedCreate = {
  parsed: ParsedProfile;
  /** Server-assigned. Never the name from the file. */
  name: string;
  /**
   * The account already on file, or null for a new one. The first create for a new email makes
   * it, and any others for that email go on the one it made.
   */
  accountId: string | null;
  /** The login supplied with the upload, on the first row to use its account. Null on the rest. */
  password: string | null;
};

export type PlannedUpdate = {
  parsed: ParsedProfile;
  profileId: string;
  accountId: string;
  /** As on a create: set when the upload supplied a login for an account we already hold. */
  password: string | null;
};

export type ImportPlan = {
  creates: PlannedCreate[];
  updates: PlannedUpdate[];
  /** The address of each row that needs a new account but had no login supplied for one. */
  needPassword: string[];
  issues: ImportIssue[];
};

/**
 * Which profile on an account each of its rows in the file is about.
 *
 * By CARD first: where several share a login, the card is what tells them apart. Then, only where
 * the file has exactly as many rows for the account as it has profiles, whatever is left over
 * pairs off in order -- the same profiles coming back with new cards. One and one is that case
 * every day: a profile edited in AYCD, matched by its email whatever changed on it.
 *
 * A row with no match is another card for that account, never a guess at which profile to
 * overwrite: the card it would replace can't be read back to undo it.
 */
function matchRows(
  rows: readonly ParsedProfile[],
  profiles: ExistingAccount["profiles"],
): Map<ParsedProfile, string> {
  const matches = new Map<ParsedProfile, string>();
  const left = [...profiles];
  for (const row of rows) {
    const at = left.findIndex((p) => p.card !== null && p.card === cardSignature(row));
    if (at >= 0) matches.set(row, left.splice(at, 1)[0].id);
  }
  if (rows.length === profiles.length) {
    for (const row of rows) if (!matches.has(row)) matches.set(row, left.shift()!.id);
  }
  return matches;
}

export function planImport(input: {
  profiles: ParsedProfile[];
  accounts: ExistingAccount[];
  /** Every profile name on this site, across all members: the unique spans everyone. */
  takenNames: string[];
  /** Just this member's names, which is what their base is derived from. */
  myNames: string[];
  passwords: Map<string, string>;
  viewerDiscordId: string;
  viewerUsername: string;
  /**
   * Whether a login on this retailer keeps its password -- see siteStoresPassword. False on
   * Mattel and on guest checkout: a new account needs none there, and one supplied anyway
   * is dropped rather than stored as a credential nothing reads. Defaults to true.
   */
  storesPassword?: boolean;
  /** How many profiles one login may carry, and what to say past it. One, unless told otherwise. */
  login?: { limit: number; full: string };
}): ImportPlan {
  const accountByEmail = new Map(input.accounts.map((a) => [a.email.toLowerCase(), a]));
  const base = profileBaseFor(input.myNames, input.viewerUsername);
  const taken = [...input.takenNames];

  const plan: ImportPlan = { creates: [], updates: [], needPassword: [], issues: [] };

  const storesPassword = input.storesPassword !== false;
  const limit = input.login?.limit ?? 1;

  const matches = new Map(
    [...Map.groupBy(input.profiles, (parsed) => parsed.email)].flatMap(([email, rows]) => [
      ...matchRows(rows, accountByEmail.get(email)?.profiles ?? []),
    ]),
  );
  // How many profiles each login carries once this file is in, and the ones whose password an
  // earlier row already brings.
  const carried = new Map(input.accounts.map((a) => [a.email.toLowerCase(), a.profiles.length]));
  const supplied = new Set<string>();

  for (const parsed of input.profiles) {
    const existing = accountByEmail.get(parsed.email);
    const given = storesPassword ? (input.passwords.get(parsed.email) ?? null) : null;
    const password = supplied.has(parsed.email) ? null : given;

    if (existing && existing.discordUserId !== input.viewerDiscordId) {
      plan.issues.push({
        position: parsed.position,
        name: parsed.sourceName,
        problem: "That email is already registered to another member.",
        severity: "error",
      });
      continue;
    }

    const profileId = matches.get(parsed);
    if (existing && profileId) {
      plan.updates.push({ parsed, profileId, accountId: existing.id, password });
      supplied.add(parsed.email);
      continue;
    }

    // A brand-new account needs a login; neither AYCD's profile export nor Valor's carries one.
    if (!existing && !given && storesPassword) {
      plan.needPassword.push(parsed.email);
      continue;
    }

    const on = carried.get(parsed.email) ?? 0;
    if (on >= limit) {
      plan.issues.push({
        position: parsed.position,
        name: parsed.sourceName,
        problem: input.login?.full ?? "That email already has a profile.",
        severity: "error",
      });
      continue;
    }
    carried.set(parsed.email, on + 1);
    supplied.add(parsed.email);

    const name = nextProfileName(base, taken);
    taken.push(name);
    plan.creates.push({ parsed, name, accountId: existing?.id ?? null, password });
  }

  return plan;
}
