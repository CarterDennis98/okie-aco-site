import { BANDAI_PRICES, type GenPrices, type GenSource } from "@/lib/services/pricing";

/**
 * Reading what's typed into a generation request, and into the team's results.
 *
 * Pure: the form counts a pasted list as it's typed with the same rules the action enforces.
 */

export const MAX_NOTE_LENGTH = 500;
const MAX_EMAIL_LENGTH = 254;
/** Something a real password never needs and a pasted essay always exceeds. */
const MAX_PASSWORD_LENGTH = 128;

/** Plain enough to catch a typo, not an RFC parser: an address, an @, a dotted domain. */
const EMAIL_RE = /^[^\s@:;,<>"]+@[^\s@:;,<>"]+\.[^\s@:;,<>"]+$/;

export function isEmail(value: string): boolean {
  return value.length <= MAX_EMAIL_LENGTH && EMAIL_RE.test(value);
}

export type EmailList = {
  /** Lowercased, in the order given, each once. */
  emails: string[];
  /** Entries that aren't an address, as typed (first 20). */
  invalid: string[];
  /** How many repeats were dropped. */
  duplicates: number;
};

/**
 * A pasted list of addresses: one per line, or separated by commas, semicolons or spaces --
 * however a spreadsheet column or a generator's output happens to come out.
 */
export function parseEmailList(text: string): EmailList {
  const seen = new Set<string>();
  const emails: string[] = [];
  const invalid: string[] = [];
  let duplicates = 0;
  for (const raw of String(text ?? "").split(/[\s,;]+/)) {
    const entry = raw.trim().replace(/^<|>$/g, "");
    if (!entry) continue;
    const email = entry.toLowerCase();
    if (!isEmail(email)) {
      if (invalid.length < 20) invalid.push(entry);
      continue;
    }
    if (seen.has(email)) {
      duplicates += 1;
      continue;
    }
    seen.add(email);
    emails.push(email);
  }
  return { emails, invalid, duplicates };
}

export type GenRequestFields = {
  source: GenSource;
  /** How many HMEs, as typed. Read only when the team makes them. */
  count: string;
  /** The member's own list. Read only for OWN. */
  ownEmails: string;
  target: boolean;
  pkc: boolean;
  note: string;
};

export type GenRequestInput = {
  source: GenSource;
  emailCount: number;
  ownEmails: string[] | null;
  target: boolean;
  pkc: boolean;
  note: string | null;
};

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseGenRequest(
  fields: GenRequestFields,
  prices: Pick<GenPrices, "maxEmails">,
): Checked<GenRequestInput> {
  const note = String(fields.note ?? "").trim().slice(0, MAX_NOTE_LENGTH) || null;
  const max = prices.maxEmails;

  if (fields.source === "HME") {
    const typed = String(fields.count ?? "").trim();
    if (!/^\d+$/.test(typed)) return { ok: false, error: "How many HMEs? Enter a whole number." };
    const count = Number(typed);
    if (count < 1) return { ok: false, error: "Ask for at least one HME." };
    if (count > max) return { ok: false, error: `One request can make at most ${max} HMEs.` };
    return {
      ok: true,
      value: {
        source: "HME",
        emailCount: count,
        ownEmails: null,
        target: Boolean(fields.target),
        pkc: Boolean(fields.pkc),
        note,
      },
    };
  }

  if (fields.source !== "OWN") return { ok: false, error: "Pick where the emails come from." };
  if (!fields.target && !fields.pkc) {
    return {
      ok: false,
      error: "With your own emails, pick Target accounts, Pokémon Center sign-ups, or both.",
    };
  }
  const list = parseEmailList(fields.ownEmails);
  if (list.invalid.length > 0) {
    const shown = list.invalid.slice(0, 3).join(", ");
    return {
      ok: false,
      error: `${list.invalid.length === 1 ? "This isn't" : "These aren't"} an email address: ${shown}${list.invalid.length > 3 ? "…" : ""}`,
    };
  }
  if (list.emails.length === 0) return { ok: false, error: "Paste your emails, one per line." };
  if (list.emails.length > max) {
    return {
      ok: false,
      error: `That's ${list.emails.length} emails; one request takes at most ${max}. Split it in two.`,
    };
  }
  return {
    ok: true,
    value: {
      source: "OWN",
      emailCount: list.emails.length,
      ownEmails: list.emails,
      target: Boolean(fields.target),
      pkc: Boolean(fields.pkc),
      note,
    },
  };
}

export type BandaiRequestInput = { count: number; note: string | null };

/**
 * A Premium Bandai request: how many accounts, and a note. That's all the member gives --
 * peacemaker brings the email accounts they're made on.
 */
export function parseBandaiRequest(fields: { count: string; note: string }): Checked<BandaiRequestInput> {
  const note = String(fields.note ?? "").trim().slice(0, MAX_NOTE_LENGTH) || null;
  const typed = String(fields.count ?? "").trim();
  if (!/^\d+$/.test(typed)) return { ok: false, error: "How many accounts? Enter a whole number." };
  const count = Number(typed);
  if (count < 1) return { ok: false, error: "Ask for at least one account." };
  if (count > BANDAI_PRICES.maxAccounts) {
    return { ok: false, error: `One request can make at most ${BANDAI_PRICES.maxAccounts} accounts. Split it in two.` };
  }
  return { ok: true, value: { count, note } };
}

export type AccountLine = { email: string; password: string };

export type AccountList = {
  accounts: AccountLine[];
  /** Lines that aren't `email:password`, numbered from 1 (first 20). */
  invalid: { line: number; text: string }[];
  duplicates: number;
};

/**
 * The Target logins a team member pastes: `email:password` per line, the format the bots take.
 * The password is everything after the first colon, so one containing a colon survives; a
 * `:::` separator (account-format.ts) is read too. A repeated email keeps its first line.
 */
export function parseAccountLines(text: string): AccountList {
  const accounts: AccountLine[] = [];
  const invalid: AccountList["invalid"] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  const lines = String(text ?? "").split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    const at = line.indexOf(":");
    const email = at === -1 ? "" : line.slice(0, at).trim().toLowerCase();
    let password = at === -1 ? "" : line.slice(at + 1);
    if (password.startsWith("::")) password = password.slice(2);
    password = password.trim();
    if (!isEmail(email) || !password || password.length > MAX_PASSWORD_LENGTH) {
      // Never echo a whole line back: it may hold a password. The email part is enough to find it.
      if (invalid.length < 20) invalid.push({ line: index + 1, text: email || line.slice(0, 24) });
      return;
    }
    if (seen.has(email)) {
      duplicates += 1;
      return;
    }
    seen.add(email);
    accounts.push({ email, password });
  });
  return { accounts, invalid, duplicates };
}

/** Back to text, one `email:password` per line. */
export function accountsText(accounts: readonly AccountLine[]): string {
  return accounts.map((a) => `${a.email}:${a.password}`).join("\n");
}

/** Two lists as one, the saved first; a later line for the same email replaces the earlier. */
export function mergeAccounts(saved: readonly AccountLine[], added: readonly AccountLine[]): AccountLine[] {
  const byEmail = new Map<string, AccountLine>();
  for (const account of [...saved, ...added]) byEmail.set(account.email, account);
  return [...byEmail.values()];
}
