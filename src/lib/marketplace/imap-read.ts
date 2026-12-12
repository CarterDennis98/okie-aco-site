import "server-only";

import { checkDialable, dialImap, type AddressLookup } from "@/lib/vault/imap-dial-guard";

/**
 * Reads a seller's retailer mail, read-only: the order emails behind Marketplace tracking.
 *
 * WHAT IT DOES: TLS connect, LOGIN, EXAMINE INBOX (read-only: nothing is marked read, moved or
 * deleted), one SEARCH for mail since a date FROM the retailers, a FETCH of those messages'
 * From/To/Subject/Date/Message-ID headers, and a FETCH of the whole message for only the ones
 * the caller picks from those headers -- capped in count and size. Then the same in the spam
 * folder, where retailer mail often lands: a LIST of the folders' names to find it (the one the
 * server marks \Junk, else one called Spam, Junk or Bulk), then EXAMINE, SEARCH and the two
 * FETCHes there. Then LOGOUT. It never asks the server for any other mail, and BODY.PEEK means
 * even the ones it reads stay unread.
 *
 * WHERE IT GOT TO: a seller's inbox can take thousands of retailer emails a day -- every
 * account's sales mail, every order their bots place -- so each read starts where the last one
 * stopped (`resume`: each folder's UIDVALIDITY and the last UID dealt with) and works forward,
 * oldest first. A message is dealt with once its headers ruled it out or its body was
 * downloaded; whatever the caps leave for later holds the mark back, so nothing is skipped.
 *
 * The spam folder comes second and never fails a read: when there's none, or it won't open, or
 * the server drops out while it's read, the inbox's mail comes back as usual and the spam
 * folder's mark stays where the last read left it.
 *
 * HAND-ROLLED, for the reason vault/imap-check.ts gives: an IMAP library would be the first
 * non-framework dependency in a path holding a decrypted password. This is that check's reader
 * grown just enough to receive literals -- the `{1234}` byte counts a FETCH answers with --
 * which is why it reads bytes rather than text.
 *
 * Only through the same dial guard as the login check, and only to the addresses it vetted: a
 * provider we list, or a seller's own mail server (mailbox-actions.ts), which must resolve to
 * the public internet on port 993 and show a valid certificate. The socket is injected, so
 * imap-read.test.ts replays a server without a network.
 */

export type ByteSocket = {
  write(data: string): void;
  destroy(): void;
  on(event: "data", listener: (chunk: Buffer) => void): void;
  on(event: "error", listener: (error: Error) => void): void;
  on(event: "close", listener: () => void): void;
};

/** `addresses` are the ones the dial guard vetted, null for a listed provider (see imap-dial-guard.ts). */
export type ByteConnect = (host: string, port: number, addresses: string[] | null) => Promise<ByteSocket>;

export type MailHeaders = { uid: number; block: Buffer };
/** Where a message was found. */
export type MailFolder = "inbox" | "spam";
export type FetchedMessage = { uid: number; raw: Buffer; folder: MailFolder };

export type MailReadFailure = "auth" | "mailbox" | "network";

/**
 * A server saying "not now" rather than "wrong password": Gmail's "[ALERT] Too many simultaneous
 * connections" and "Account exceeded command or bandwidth limits", RFC 5530's [UNAVAILABLE] and
 * [LIMIT], "Temporary authentication failure", "try again later". However the read failed --
 * at the login, in a folder, or in the greeting's BYE -- a mailbox that says this is left alone
 * for hours rather than counted as refusing its password.
 */
const SLOW_DOWN =
  /\[(?:UNAVAILABLE|LIMIT|INUSE|THROTTLED|OVERQUOTA)\]|too many|try (?:again )?later|temporar|throttl|rate.?limit|bandwidth|exceeded|slow down/i;

export function askedToWait(detail: string | null | undefined): boolean {
  return SLOW_DOWN.test(detail ?? "");
}

/** How long a mailbox that asked us to slow down is left alone. */
export const WAIT_AFTER_SLOW_DOWN_MS = 6 * 3_600_000;

/** Everything up to `lastUid` has been dealt with, while the folder's UIDVALIDITY stays the same. */
export type MailReadMark = { uidValidity: number; lastUid: number };
/**
 * Where the reads have got to, folder by folder, by each folder's name on the server: "INBOX",
 * and the spam folder's -- "[Gmail]/Spam", "Junk", "Bulk". Stored the way parseReadMarks reads.
 */
export type MailReadMarks = Record<string, MailReadMark>;

export type MailReadResult =
  | {
      ok: true;
      messages: FetchedMessage[];
      /** Headers looked at, in both folders. */
      found: number;
      marks: MailReadMarks | null;
      /** The spam folder read after the inbox, by its name on the server; null when there's none or it couldn't be listed. */
      spamFolder: string | null;
      /** Why the spam folder couldn't be read this time, when it couldn't. The inbox's mail is here all the same. */
      spamTrouble: string | null;
    }
  | { ok: false; kind: MailReadFailure; detail: string };

export type MailReadOptions = {
  host: string;
  port: number;
  user: string;
  password: string;
  since: Date;
  /** Substrings of the sender, any of which makes a message worth looking at. */
  senders: string[];
  /** From one folder's headers alone, the UIDs worth downloading whole -- most wanted first. */
  choose: (headers: MailHeaders[]) => number[] | Promise<number[]>;
  /** Where the last read of this mailbox got to, folder by folder: only mail after it is looked at. */
  resume?: MailReadMarks | null;
  connect?: ByteConnect;
  resolve?: AddressLookup;
  timeoutMs?: number;
  /** In each folder, the oldest this many matches after the mark are looked at; the rest wait for the next read. */
  maxHeaders?: number;
  /**
   * Look at the NEWEST `maxHeaders` matches instead, for a read that keeps no mark and wants
   * the latest mail first (Fetch orders). Such a read returns no marks.
   */
  newest?: boolean;
  /** In each folder, the first this many the caller chose are downloaded; the rest wait for the next read. */
  maxMessages?: number;
  maxBytesPerMessage?: number;
};

const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_MAX_HEADERS = 2000;
/** UIDs per FETCH command, so no command line grows past what servers take (8 KB is safe). */
const UIDS_PER_FETCH = 400;
const DEFAULT_MAX_MESSAGES = 60;
const DEFAULT_MAX_BYTES = 300_000;
/** The whole conversation, both folders; a server sending more is cut off. */
const MAX_SESSION_BYTES = 30_000_000;
const MAX_LINE = 100_000;
const MAX_DETAIL = 200;

/** What a spam folder is called on a server that doesn't mark it \Junk: cPanel's "INBOX.spam", Dovecot's "Junk", Yahoo's "Bulk". */
const SPAM_NAMES = /^(?:spam|junk|bulk|bulk mail|junk e-?mail|junk mail)$/i;
/** And where it sits: at the top, or just under INBOX or Gmail's "[Gmail]". A seller's own "Old/Spam" isn't it. */
const SPAM_PARENTS = /^(?:inbox|\[gmail\]|\[google mail\])$/i;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** IMAP's date: 3-Dec-2026, by UTC day. */
export function imapDate(date: Date): string {
  return `${date.getUTCDate()}-${MONTHS[date.getUTCMonth()]}-${date.getUTCFullYear()}`;
}

function quoted(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Server text, safe to store and show: control bytes collapsed, capped. */
function tidy(line: string): string {
  const clean = line
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > MAX_DETAIL ? `${clean.slice(0, MAX_DETAIL - 1)}…` : clean;
}

function markText(text: unknown): MailReadMark | null {
  const found = typeof text === "string" ? /^(\d+):(\d+)$/.exec(text) : null;
  return found ? { uidValidity: Number(found[1]), lastUid: Number(found[2]) } : null;
}

/**
 * A mailbox's marks as stored (seller_mailboxes.read_through): {"INBOX":"<UIDVALIDITY>:<UID>", …},
 * a folder to a mark. Before 12 December 2026 only the inbox was read, and its mark stood alone,
 * bare: "<UIDVALIDITY>:<UID>". Anything else reads as no marks -- a read from the start.
 */
export function parseReadMarks(value: string | null): MailReadMarks | null {
  if (!value) return null;
  const bare = markText(value);
  if (bare) return { INBOX: bare };
  let stored: unknown;
  try {
    stored = JSON.parse(value);
  } catch {
    return null;
  }
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return null;
  const marks = Object.entries(stored).flatMap(([folder, text]) => {
    const mark = markText(text);
    return mark ? [[folder, mark] as const] : [];
  });
  // fromEntries makes each folder an own key, whatever a server called it -- "__proto__" included.
  return marks.length ? Object.fromEntries(marks) : null;
}

export function formatReadMarks(marks: MailReadMarks | null): string | null {
  const entries = Object.entries(marks ?? {});
  if (entries.length === 0) return null;
  return JSON.stringify(Object.fromEntries(entries.map(([folder, mark]) => [folder, `${mark.uidValidity}:${mark.lastUid}`])));
}

/** One folder's mark: an own key only, so a folder named "constructor" finds nothing it shouldn't. */
function markFor(marks: MailReadMarks | null | undefined, folder: string): MailReadMark | null {
  return marks && Object.hasOwn(marks, folder) ? marks[folder] : null;
}

type Response = { text: string; literals: Buffer[] };

function byteReader(socket: ByteSocket, deadline: number) {
  let head = Buffer.alloc(0);
  let queued: Buffer[] = [];
  let queuedBytes = 0;
  let total = 0;
  let failure: Error | null = null;
  let notify: (() => void) | null = null;

  socket.on("data", (chunk) => {
    total += chunk.length;
    if (total > MAX_SESSION_BYTES) {
      failure ??= new Error("The mail server sent more than expected.");
      socket.destroy();
    } else {
      queued.push(chunk);
      queuedBytes += chunk.length;
    }
    notify?.();
  });
  socket.on("error", (error) => {
    failure ??= error;
    notify?.();
  });
  socket.on("close", () => {
    failure ??= new Error("The mail server closed the connection.");
    notify?.();
  });

  function flatten() {
    if (queued.length === 0) return;
    head = Buffer.concat([head, ...queued]);
    queued = [];
    queuedBytes = 0;
  }

  async function wait(): Promise<void> {
    if (failure) throw failure;
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("The mail server didn't respond in time.");
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, remaining);
      timer.unref?.();
      notify = () => {
        clearTimeout(timer);
        notify = null;
        resolve();
      };
    });
  }

  async function line(): Promise<string> {
    for (;;) {
      flatten();
      const end = head.indexOf("\r\n");
      if (end !== -1) {
        const text = head.subarray(0, end).toString("latin1");
        head = head.subarray(end + 2);
        return text;
      }
      if (head.length > MAX_LINE) throw new Error("The mail server sent a line too long to read.");
      await wait();
    }
  }

  async function bytes(count: number): Promise<Buffer> {
    for (;;) {
      if (head.length + queuedBytes >= count) {
        flatten();
        const out = Buffer.from(head.subarray(0, count));
        head = head.subarray(count);
        return out;
      }
      await wait();
    }
  }

  /** One whole response: its text, with each literal it carried cut out and kept in order. */
  async function response(): Promise<Response> {
    let text = "";
    const literals: Buffer[] = [];
    for (;;) {
      const next = await line();
      const literal = /\{(\d+)\}$/.exec(next);
      if (!literal) return { text: text + next, literals };
      text += `${next.slice(0, literal.index)}{}`;
      literals.push(await bytes(Number(literal[1])));
    }
  }

  return { line, response };
}

/** The literal (or quoted string) a FETCH response carried for its one body section. */
function fetchedBody(response: Response): Buffer | null {
  if (response.literals.length) return response.literals[0];
  const quotedBody = /BODY\[[^\]]*\](?:<\d+>)? "((?:[^"\\]|\\.)*)"/.exec(response.text);
  return quotedBody ? Buffer.from(quotedBody[1].replace(/\\(.)/g, "$1"), "latin1") : null;
}

function fetchedUid(response: Response): number | null {
  const uid = /^\* \d+ FETCH \(.*?\bUID (\d+)/.exec(response.text);
  return uid ? Number(uid[1]) : null;
}

/** A folder as LIST names it. */
type ListedFolder = { name: string; delimiter: string | null; attributes: string[] };

/** One `* LIST (\Attributes) "/" name` answer -- the name quoted, bare, or sent as a literal. Null for anything else. */
function listedFolder(response: Response): ListedFolder | null {
  const line = /^\* LIST \(([^)]*)\) (NIL|"(?:[^"\\]|\\.)*") (.*)$/i.exec(response.text);
  if (!line) return null;
  const rest = line[3];
  const name = rest.startsWith("{}")
    ? (response.literals[0]?.toString("latin1") ?? null)
    : rest.startsWith('"')
      ? (/^"((?:[^"\\]|\\.)*)"/.exec(rest)?.[1].replace(/\\(.)/g, "$1") ?? null)
      : (/^[^\s()]+/.exec(rest)?.[0] ?? null);
  if (!name) return null;
  return {
    name,
    delimiter: /^nil$/i.test(line[2]) ? null : line[2].slice(1, -1).replace(/\\(.)/g, "$1"),
    attributes: line[1].toLowerCase().split(/\s+/).filter(Boolean),
  };
}

/**
 * The spam folder: the one the server marks \Junk (RFC 6154; old Gmail said \Spam), else one
 * named like it where a spam folder sits. Null when there's none -- or none this reader could
 * name back to the server, which takes printable ASCII in a quoted string and nothing else.
 */
function spamFolderOf(folders: ListedFolder[]): string | null {
  const usable = folders.filter(
    (folder) =>
      /^[\x20-\x7e]+$/.test(folder.name) &&
      folder.name.toUpperCase() !== "INBOX" &&
      !folder.attributes.includes("\\noselect") &&
      !folder.attributes.includes("\\nonexistent"),
  );
  const marked = usable.find((folder) => folder.attributes.includes("\\junk") || folder.attributes.includes("\\spam"));
  if (marked) return marked.name;
  const named = usable
    .map((folder) => ({ name: folder.name, parts: folder.delimiter ? folder.name.split(folder.delimiter) : [folder.name] }))
    .filter(({ parts }) => SPAM_NAMES.test(parts[parts.length - 1]) && (parts.length === 1 || (parts.length === 2 && SPAM_PARENTS.test(parts[0]))))
    .sort((a, b) => a.parts.length - b.parts.length);
  return named[0]?.name ?? null;
}

/** 3,4,5,9 -> "3:5,9": a UID set, runs written as ranges. */
export function uidSet(uids: number[]): string {
  const sorted = [...new Set(uids)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j > i ? `${sorted[i]}:${sorted[j]}` : String(sorted[i]));
    i = j;
  }
  return parts.join(",");
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** OR FROM "a" (OR FROM "b" FROM "c") -- IMAP's OR takes two keys. */
function fromAny(senders: string[]): string {
  const keys = senders.map((s) => `FROM ${quoted(s)}`);
  return keys.reduceRight((acc, key) => (acc ? `OR ${key} ${acc}` : key), "");
}

/** One folder's read: what it downloaded and where it got to -- or why the server wouldn't. */
type FolderRead =
  | { ok: true; messages: FetchedMessage[]; found: number; mark: MailReadMark | null }
  | { ok: false; detail: string };

/** Run it. Never throws -- every outcome is a result to store. */
export async function readRetailerMail(options: MailReadOptions): Promise<MailReadResult> {
  const { host, port, user, password } = options;
  if (options.senders.length === 0) {
    return { ok: true, messages: [], found: 0, marks: options.resume ?? null, spamFolder: null, spamTrouble: null };
  }
  const dialable = await checkDialable(host, port, options.resolve);
  if (!dialable.ok) return { ok: false, kind: "network", detail: dialable.reason };

  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const connect: ByteConnect =
    options.connect ?? ((name, to, addresses) => dialImap(name, to, addresses, deadline - Date.now()));
  let socket: ByteSocket;
  try {
    socket = await connect(host, port, dialable.addresses);
  } catch (error) {
    return { ok: false, kind: "network", detail: tidy((error as Error).message) };
  }

  try {
    const reader = byteReader(socket, deadline);
    let tag = 0;
    const command = async (text: string, untagged?: (response: Response) => void) => {
      const id = `r${++tag}`;
      socket.write(`${id} ${text}\r\n`);
      for (;;) {
        const response = await reader.response();
        if (response.text.startsWith(`${id} `)) {
          const [, status = "", ...rest] = response.text.split(" ");
          return { status: status.toUpperCase(), text: tidy(rest.join(" ")) };
        }
        // We never send a literal, so the server has no reason to ask for one.
        if (response.text.startsWith("+")) throw new Error("The mail server asked for something unexpected.");
        untagged?.(response);
      }
    };

    const greeting = await reader.line();
    if (greeting.startsWith("* BYE")) return { ok: false, kind: "network", detail: tidy(greeting) };

    const login = await command(`LOGIN ${quoted(user)} ${quoted(password)}`);
    if (login.status !== "OK") {
      return { ok: false, kind: "auth", detail: login.text || "The mail server refused the login." };
    }

    /** One folder, read as the top of this file says. A refusal comes back as one; a dead connection throws. */
    const readFolder = async (name: string, folder: MailFolder): Promise<FolderRead> => {
      const what = folder === "inbox" ? "the inbox" : "the spam folder";
      const resume = markFor(options.resume, name);
      // Cast, so TypeScript doesn't take these for null after the callback that sets them.
      let uidValidity = null as number | null;
      let uidNext = null as number | null;
      const examine = await command(`EXAMINE ${folder === "inbox" ? "INBOX" : quoted(name)}`, (response) => {
        const validity = /\[UIDVALIDITY (\d+)\]/i.exec(response.text);
        if (validity) uidValidity = Number(validity[1]);
        const next = /\[UIDNEXT (\d+)\]/i.exec(response.text);
        if (next) uidNext = Number(next[1]);
      });
      if (examine.status !== "OK") return { ok: false, detail: examine.text || `Signed in, but ${what} wouldn't open.` };

      // Picking up after the last read -- unless the folder was rebuilt, which renumbers it.
      const after = resume && uidValidity !== null && resume.uidValidity === uidValidity ? resume.lastUid : 0;
      const uids: number[] = [];
      const search = await command(
        `UID SEARCH ${after ? `UID ${after + 1}:* ` : ""}SINCE ${imapDate(options.since)} ${fromAny(options.senders)}`,
        (response) => {
          if (!response.text.startsWith("* SEARCH")) return;
          for (const token of response.text.slice("* SEARCH".length).trim().split(/\s+/)) {
            if (/^\d+$/.test(token)) uids.push(Number(token));
          }
        },
      );
      if (search.status !== "OK") return { ok: false, detail: search.text || `The mail server wouldn't search ${what}.` };
      // "n:*" answers with the last message even when it's below n, so the mark is checked here too.
      const all = [...new Set(uids)].filter((uid) => uid > after).sort((a, b) => a - b);
      const maxHeaders = options.maxHeaders ?? DEFAULT_MAX_HEADERS;
      const looked = options.newest ? all.slice(-maxHeaders) : all.slice(0, maxHeaders);

      const headers: MailHeaders[] = [];
      for (const batch of chunks(looked, UIDS_PER_FETCH)) {
        const fetched = await command(
          `UID FETCH ${uidSet(batch)} (UID BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID)])`,
          (response) => {
            const uid = fetchedUid(response);
            const block = fetchedBody(response);
            if (uid !== null && block) headers.push({ uid, block });
          },
        );
        if (fetched.status !== "OK") return { ok: false, detail: fetched.text || "The mail server wouldn't send the emails." };
      }

      const wanted = new Set(looked);
      const chosen = [...new Set(await options.choose(headers))].filter((uid) => wanted.has(uid));
      const taking = chosen.slice(0, options.maxMessages ?? DEFAULT_MAX_MESSAGES);

      const messages: FetchedMessage[] = [];
      if (taking.length) {
        const size = options.maxBytesPerMessage ?? DEFAULT_MAX_BYTES;
        const fetched = await command(`UID FETCH ${uidSet(taking)} (UID BODY.PEEK[]<0.${size}>)`, (response) => {
          const uid = fetchedUid(response);
          const raw = fetchedBody(response);
          if (uid !== null && raw) messages.push({ uid, raw, folder });
        });
        if (fetched.status !== "OK") return { ok: false, detail: fetched.text || "The mail server wouldn't send the emails." };
        messages.sort((a, b) => a.uid - b.uid);
      }

      // Dealt with: everything looked at, up to the first message chosen but not downloaded.
      const downloaded = new Set(messages.map((m) => m.uid));
      const waiting = chosen.filter((uid) => !downloaded.has(uid));
      let lastUid: number;
      if (waiting.length) lastUid = Math.min(...waiting) - 1;
      else if (looked.length < all.length) lastUid = looked[looked.length - 1];
      else lastUid = Math.max(looked[looked.length - 1] ?? 0, uidNext !== null ? uidNext - 1 : 0);
      // Newest-first skips older mail on purpose, so it can't say everything before a UID was seen.
      const mark = uidValidity !== null && !options.newest ? { uidValidity, lastUid: Math.max(after, lastUid) } : null;
      return { ok: true, messages, found: looked.length, mark };
    };

    const inbox = await readFolder("INBOX", "inbox");
    if (!inbox.ok) return { ok: false, kind: "mailbox", detail: inbox.detail };
    const messages = [...inbox.messages];
    let found = inbox.found;

    // The spam folder's mark stays where the last read left it until this read knows better.
    let spamMarks: [string, MailReadMark][] = Object.entries(options.resume ?? {}).filter(([name]) => name !== "INBOX");
    let spamFolder: string | null = null;
    let spamTrouble: string | null = null;
    try {
      const listed: ListedFolder[] = [];
      const list = await command('LIST "" "*"', (response) => {
        const one = listedFolder(response);
        if (one) listed.push(one);
      });
      if (list.status !== "OK") {
        spamTrouble = list.text || "The mail server wouldn't list its folders.";
      } else {
        spamFolder = spamFolderOf(listed);
        // A folder that's gone, or isn't the spam folder any more, has no mark worth keeping.
        spamMarks = spamMarks.filter(([name]) => name === spamFolder);
        if (spamFolder) {
          const spam = await readFolder(spamFolder, "spam");
          if (spam.ok) {
            messages.push(...spam.messages);
            found += spam.found;
            spamMarks = spam.mark ? [[spamFolder, spam.mark]] : [];
          } else {
            spamTrouble = spam.detail;
          }
        }
      }
    } catch (error) {
      spamTrouble = tidy((error as Error).message);
    }

    try {
      await command("LOGOUT");
    } catch {
      /* the mail is already read */
    }
    const marks: [string, MailReadMark][] = [...(inbox.mark ? [["INBOX", inbox.mark] as [string, MailReadMark]] : []), ...spamMarks];
    return {
      ok: true,
      messages,
      found,
      marks: options.newest || marks.length === 0 ? null : Object.fromEntries(marks),
      spamFolder,
      spamTrouble,
    };
  } catch (error) {
    return { ok: false, kind: "network", detail: tidy((error as Error).message) };
  } finally {
    socket.destroy();
  }
}
