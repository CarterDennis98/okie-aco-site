/**
 * Just enough MIME to read an order email: folded and RFC 2047-encoded headers, nested
 * multipart bodies, base64 and quoted-printable, charsets, and HTML down to text and links.
 *
 * HAND-ROLLED, like the IMAP reader beside it (imap-read.ts) and the login check before that
 * (vault/imap-check.ts): a mail library would be the first dependency in a path that holds a
 * decrypted mailbox password. What's needed here is narrow -- the words and links of a
 * retailer's order email -- and every miss is harmless: a part it can't read is skipped, and a
 * claim nobody could match is still updated by its seller by hand.
 *
 * Pure and forgiving: it never throws on bad input, and it caps how deep and how many parts it
 * will look at, because the input comes from a third party.
 */

export type ParsedMail = {
  /** With its angle brackets, as the header has it. */
  messageId: string | null;
  date: Date | null;
  subject: string;
  /** The From header, decoded: `Target <orders@oe.target.com>`. */
  from: string;
  fromAddress: string | null;
  /** Lowercased addresses it was sent to: To, Cc, and the headers forwarding leaves behind. */
  recipients: string[];
  /** Every text part, HTML ones reduced to text, plain parts first. */
  text: string;
  /** The links in its HTML parts, decoded, in order. */
  links: string[];
};

type Headers = Map<string, string[]>;

const MAX_DEPTH = 6;
const MAX_PARTS = 40;
const MAX_TEXT = 200_000;
const MAX_LINKS = 300;

/** Raw bytes as a string of code points 0-255, so cutting by character is cutting by byte. */
function binary(raw: Uint8Array | string): string {
  return typeof raw === "string" ? raw : Buffer.from(raw).toString("latin1");
}

function splitMessage(raw: string): { head: string; body: string } {
  const crlf = raw.indexOf("\r\n\r\n");
  const lf = raw.indexOf("\n\n");
  if (crlf !== -1 && (lf === -1 || crlf < lf)) return { head: raw.slice(0, crlf), body: raw.slice(crlf + 4) };
  if (lf !== -1) return { head: raw.slice(0, lf), body: raw.slice(lf + 2) };
  return { head: raw, body: "" };
}

/** Header name (lowercased) to its values, unfolded, still encoded. */
export function parseHeaders(head: string): Headers {
  const headers: Headers = new Map();
  const add = (line: string) => {
    const colon = line.indexOf(":");
    if (colon <= 0) return;
    const name = line.slice(0, colon).trim().toLowerCase();
    headers.set(name, [...(headers.get(name) ?? []), line.slice(colon + 1).trim()]);
  };
  let current: string | null = null;
  for (const line of head.split(/\r?\n/)) {
    if (current !== null && /^[ \t]/.test(line)) {
      current += ` ${line.trim()}`;
      continue;
    }
    if (current !== null) add(current);
    current = line;
  }
  if (current !== null) add(current);
  return headers;
}

function first(headers: Headers, name: string): string | undefined {
  return headers.get(name)?.[0];
}

/** Bytes in a named charset; UTF-8 when the name is missing or one we can't decode. */
export function decodeBytes(bytes: Uint8Array, charset?: string | null): string {
  const label = String(charset ?? "")
    .trim()
    .replace(/^"|"$/g, "")
    .toLowerCase();
  // Mail that says us-ascii and carries UTF-8 anyway is common; UTF-8 reads true ASCII the same.
  const name = !label || label === "us-ascii" || label === "ascii" ? "utf-8" : label;
  try {
    return new TextDecoder(name).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** Raw 8-bit header text: UTF-8 when it is valid UTF-8, otherwise left as Latin-1. */
function utf8OrLatin1(value: string): string {
  if (!/[^\u0000-\u007f]/.test(value)) return value;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(value, "latin1"));
  } catch {
    return value;
  }
}

/** Quoted-printable to bytes. `underscores` is the RFC 2047 flavour, where _ is a space. */
function qpBytes(text: string, underscores = false): Buffer {
  const clean = text.replace(/=\r?\n/g, "");
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if (code === 0x3d && /^[0-9A-Fa-f]{2}$/.test(clean.slice(i + 1, i + 3))) {
      out.push(parseInt(clean.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (underscores && code === 0x5f) {
      out.push(0x20);
    } else {
      out.push(code & 0xff);
    }
  }
  return Buffer.from(out);
}

const ENCODED_WORD = /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g;

/**
 * A header value with its RFC 2047 encoded words decoded. Neighbouring words in one charset
 * are joined before decoding, because a character can be split across two of them, and the
 * whitespace between two encoded words is not part of the text.
 */
export function decodeWords(value: string): string {
  const text = utf8OrLatin1(value);
  const out: string[] = [];
  let charset = "";
  let pending: Buffer[] = [];
  const flush = () => {
    if (pending.length) out.push(decodeBytes(Buffer.concat(pending), charset));
    pending = [];
  };
  let last = 0;
  for (const match of text.matchAll(ENCODED_WORD)) {
    const between = text.slice(last, match.index);
    if (between && !(pending.length && /^\s+$/.test(between))) {
      flush();
      out.push(between);
    }
    const wordCharset = match[1].split("*")[0].toLowerCase();
    const bytes =
      match[2].toUpperCase() === "B" ? Buffer.from(match[3], "base64") : qpBytes(match[3], true);
    if (pending.length && wordCharset !== charset) flush();
    charset = wordCharset;
    pending.push(bytes);
    last = match.index + match[0].length;
  }
  flush();
  out.push(text.slice(last));
  return out.join("");
}

type ContentType = { type: string; params: Map<string, string> };

/** Splits on semicolons outside quotes. */
function splitParams(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quoted && ch === "\\") {
      current += value.slice(i, i + 2);
      i++;
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (ch === ";" && !quoted) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

function parseContentType(value: string | undefined): ContentType {
  const [type = "text/plain", ...rest] = splitParams(value ?? "");
  const params = new Map<string, string>();
  for (const part of rest) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    let param = part.slice(eq + 1).trim();
    if (param.length >= 2 && param.startsWith('"') && param.endsWith('"')) {
      param = param.slice(1, -1).replace(/\\(.)/g, "$1");
    }
    params.set(part.slice(0, eq).trim().toLowerCase(), param);
  }
  return { type: type.toLowerCase(), params };
}

function splitMultipart(body: string, boundary: string): string[] {
  const delimiter = `--${boundary}`;
  const parts: string[] = [];
  let current: string[] | null = null;
  for (const line of body.split(/\r?\n/)) {
    const bare = line.trimEnd();
    if (bare === delimiter) {
      if (current) parts.push(current.join("\r\n"));
      current = [];
      continue;
    }
    if (bare === `${delimiter}--`) {
      if (current) parts.push(current.join("\r\n"));
      current = null;
      break;
    }
    current?.push(line);
  }
  // No closing delimiter: the message was cut short (the reader fetches a capped prefix).
  if (current?.length) parts.push(current.join("\r\n"));
  return parts;
}

function transferDecode(body: string, encoding: string | undefined): Buffer {
  const name = String(encoding ?? "")
    .trim()
    .toLowerCase();
  if (name === "base64") return Buffer.from(body.replace(/[^A-Za-z0-9+/=]/g, ""), "base64");
  if (name === "quoted-printable") return qpBytes(body);
  return Buffer.from(body, "latin1");
}

const ENTITIES = new Map<string, string>([
  ["nbsp", " "],
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["rsquo", "’"],
  ["lsquo", "‘"],
  ["rdquo", "”"],
  ["ldquo", "“"],
  ["ndash", "–"],
  ["mdash", "—"],
  ["hellip", "…"],
  ["trade", "™"],
  ["reg", "®"],
  ["copy", "©"],
  ["bull", "•"],
  ["middot", "·"],
  ["eacute", "é"],
  ["zwnj", ""],
  ["zwj", ""],
  ["shy", ""],
]);

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES.get(name.toLowerCase()) ?? whole;
  });
}

/** HTML to readable lines, plus its links. Tables come out a row per line. */
export function htmlToText(html: string): { text: string; links: string[] } {
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const links: string[] = [];
  for (const match of stripped.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const href = decodeEntities(match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (href) links.push(href);
  }
  const text = decodeEntities(
    stripped
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6]|table|ul|ol|section|header|footer|center)\s*>/gi, "\n")
      .replace(/<(td|th)\b[^>]*>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .split("\n")
    .map((line) => line.replace(/[\s ​-‍﻿]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return { text, links };
}

type Collected = { plain: string[]; html: string[]; links: string[]; parts: number };

function walk(raw: string, depth: number, into: Collected) {
  if (depth > MAX_DEPTH || into.parts >= MAX_PARTS) return;
  into.parts++;
  const { head, body } = splitMessage(raw);
  const headers = parseHeaders(head);
  const type = parseContentType(first(headers, "content-type"));

  if (type.type.startsWith("multipart/")) {
    const boundary = type.params.get("boundary");
    if (!boundary) return;
    for (const part of splitMultipart(body, boundary)) walk(part, depth + 1, into);
    return;
  }
  // A forwarded email attached whole: read it like the rest.
  if (type.type === "message/rfc822") {
    walk(body, depth + 1, into);
    return;
  }
  if (/^\s*attachment/i.test(first(headers, "content-disposition") ?? "")) return;
  if (type.type !== "text/plain" && type.type !== "text/html") return;

  const text = decodeBytes(
    transferDecode(body, first(headers, "content-transfer-encoding")),
    type.params.get("charset"),
  );
  if (type.type === "text/html") {
    const html = htmlToText(text);
    into.html.push(html.text);
    into.links.push(...html.links);
  } else {
    into.plain.push(text.replace(/\r\n/g, "\n"));
  }
}

const ADDRESS = /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

function addressesIn(values: string[]): string[] {
  const found = new Set<string>();
  for (const value of values) {
    for (const match of value.matchAll(ADDRESS)) found.add(match[0].toLowerCase());
  }
  return [...found];
}

function parseDate(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value.replace(/\s*\([^)]*\)\s*$/, "").trim());
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The headers that say who a message reached, forwarding included. */
const RECIPIENT_HEADERS = ["to", "cc", "delivered-to", "x-original-to", "x-forwarded-to", "envelope-to"];

export function parseMail(raw: Uint8Array | string): ParsedMail {
  const source = binary(raw);
  const headers = parseHeaders(splitMessage(source).head);
  const collected: Collected = { plain: [], html: [], links: [], parts: 0 };
  walk(source, 0, collected);
  const rawFrom = first(headers, "from") ?? "";
  return {
    messageId: (first(headers, "message-id") ?? "").trim().slice(0, 300) || null,
    date: parseDate(first(headers, "date")),
    subject: decodeWords(first(headers, "subject") ?? "")
      .replace(/\s+/g, " ")
      .trim(),
    from: decodeWords(rawFrom).replace(/\s+/g, " ").trim(),
    fromAddress: addressesIn([rawFrom])[0] ?? null,
    recipients: addressesIn(RECIPIENT_HEADERS.flatMap((name) => headers.get(name) ?? [])),
    text: [...collected.plain, ...collected.html].join("\n").slice(0, MAX_TEXT),
    links: [...new Set(collected.links)].slice(0, MAX_LINKS),
  };
}

export type HeaderSummary = {
  from: string;
  fromAddress: string | null;
  /** Whichever of To and the rest the block has. Hide My Email puts the account's own address in To. */
  recipients: string[];
  subject: string;
  messageId: string | null;
};

/** From, To and Subject out of a bare header block -- what the reader fetches before deciding. */
export function headerSummary(block: string | Uint8Array): HeaderSummary {
  const headers = parseHeaders(binary(block));
  const rawFrom = first(headers, "from") ?? "";
  return {
    from: decodeWords(rawFrom).replace(/\s+/g, " ").trim(),
    fromAddress: addressesIn([rawFrom])[0] ?? null,
    recipients: addressesIn(RECIPIENT_HEADERS.flatMap((name) => headers.get(name) ?? [])),
    subject: decodeWords(first(headers, "subject") ?? "")
      .replace(/\s+/g, " ")
      .trim(),
    messageId: (first(headers, "message-id") ?? "").trim().slice(0, 300) || null,
  };
}
