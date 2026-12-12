import type { ByteSocket } from "@/lib/marketplace/imap-read";

/**
 * A scripted IMAP server for the mailbox reader: answers LOGIN, LIST, EXAMINE, UID SEARCH (with
 * every message in the folder, whatever was asked -- the reader checks its own mark) and the two
 * UID FETCHes the way Gmail does, with each message's bytes as a `{n}` literal -- and can cut
 * its answers into small chunks, so a literal or a CRLF arrives split across reads.
 *
 * The inbox is `messages`. Other folders -- a spam folder, Gmail's "[Gmail]" above it -- are
 * `folders`, which LIST names after INBOX; with none, LIST names INBOX alone.
 */

export type FakeMessage = { uid: number; raw: string | Buffer };

export type FakeFolder = {
  /** Its name on the server: "[Gmail]/Spam", "Junk", "INBOX.spam". */
  name: string;
  /** As LIST gives them. "\\HasNoChildren" when unset. */
  attributes?: string;
  /** The hierarchy delimiter LIST gives: "/" when unset, null for NIL. */
  delimiter?: string | null;
  messages: FakeMessage[];
  /** 5 when unset. */
  uidValidity?: number;
  /** "no" won't open it, the way Gmail answers a folder it can't. */
  examine?: "ok" | "no";
  /** Name it in LIST as a `{n}` literal, the way some servers send an awkward name. */
  literal?: boolean;
};

export type FakeImapScript = {
  /** The inbox. */
  messages: FakeMessage[];
  /** The inbox's UIDVALIDITY, which a rebuilt inbox changes. 3 when unset. */
  uidValidity?: number;
  /** Folders besides the inbox. */
  folders?: FakeFolder[];
  /** "bad" refuses LIST. */
  list?: "ok" | "bad";
  /** Hang up when a command starting with this arrives: a server dropping out part-way. */
  hangUpOn?: string;
  greeting?: string;
  /**
   * "no" answers the login the way Gmail does a wrong app password; "busy", the way it does a
   * mailbox with too many connections open.
   */
  login?: "ok" | "no" | "busy";
  /** Bytes per chunk the answers are sent in. Whole answers when unset. */
  chunk?: number;
  /** Put UID after the body literal, as some servers order a FETCH's items. */
  uidLast?: boolean;
  /** Never answer anything, greeting included. */
  silent?: boolean;
};

const HEADER_FIELDS = ["from", "to", "subject", "date", "message-id"];

/** "7,9:11" -> 7, 9, 10, 11. */
function uidsIn(set: string): Set<number> {
  const uids = new Set<number>();
  for (const part of set.split(",")) {
    const [from, to = from] = part.split(":").map(Number);
    for (let uid = from; uid <= to; uid++) uids.add(uid);
  }
  return uids;
}

/** Only the asked-for header fields, folded lines kept with their field -- as the server does. */
function headerFields(raw: Buffer): Buffer {
  const text = raw.toString("latin1");
  const end = text.indexOf("\r\n\r\n");
  const head = end === -1 ? text : text.slice(0, end);
  const kept: string[] = [];
  let keeping = false;
  for (const line of head.split("\r\n")) {
    if (/^[ \t]/.test(line)) {
      if (keeping) kept.push(line);
      continue;
    }
    keeping = HEADER_FIELDS.includes(line.slice(0, line.indexOf(":")).toLowerCase());
    if (keeping) kept.push(line);
  }
  return Buffer.from(`${kept.join("\r\n")}\r\n\r\n`, "latin1");
}

const quote = (value: string) => `"${value.replace(/[\\"]/g, "\\$&")}"`;
const bytesOf = (messages: FakeMessage[]) =>
  messages.map((m) => ({ uid: m.uid, raw: Buffer.isBuffer(m.raw) ? m.raw : Buffer.from(m.raw, "utf8") }));

export function fakeImap(script: FakeImapScript) {
  const written: string[] = [];
  const onData: ((chunk: Buffer) => void)[] = [];
  const onClose: (() => void)[] = [];
  let closed = false;
  const inbox = { name: "INBOX", uidValidity: script.uidValidity ?? 3, messages: bytesOf(script.messages) };
  const folders = (script.folders ?? []).map((folder) => ({ ...folder, uidValidity: folder.uidValidity ?? 5, messages: bytesOf(folder.messages) }));
  let selected = inbox;

  const send = (...parts: (string | Buffer)[]) => {
    const payload = Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p, "latin1"))));
    const size = script.chunk ?? payload.length;
    // A tick per chunk, like a real socket -- never synchronously inside write().
    for (let i = 0; i < payload.length; i += size) {
      const piece = payload.subarray(i, i + size);
      setTimeout(() => {
        if (!closed) for (const listener of onData) listener(piece);
      }, 0);
    }
  };

  const fetchResponse = (seq: number, uid: number, item: string, body: Buffer): (string | Buffer)[] =>
    script.uidLast
      ? [`* ${seq} FETCH (${item} {${body.length}}\r\n`, body, ` UID ${uid})\r\n`]
      : [`* ${seq} FETCH (UID ${uid} ${item} {${body.length}}\r\n`, body, ")\r\n"];

  const socket: ByteSocket = {
    write(data: string) {
      written.push(data);
      if (script.silent) return;
      const [tag, ...rest] = data.replace(/\r\n$/, "").split(" ");
      const command = rest.join(" ");

      if (script.hangUpOn && command.startsWith(script.hangUpOn)) {
        setTimeout(() => socket.destroy(), 0);
      } else if (command.startsWith("LOGIN ")) {
        send(
          script.login === "no"
            ? `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)\r\n`
            : script.login === "busy"
              ? `${tag} NO [ALERT] Too many simultaneous connections. (Failure)\r\n`
              : `* CAPABILITY IMAP4rev1 UNSELECT IDLE NAMESPACE QUOTA ID XLIST CHILDREN X-GM-EXT-1 UIDPLUS\r\n${tag} OK seller@gmail.com authenticated (Success)\r\n`,
        );
      } else if (command.startsWith("LIST ")) {
        if (script.list === "bad") {
          send(`${tag} BAD Could not parse command\r\n`);
          return;
        }
        const lines: string[] = ['* LIST (\\HasNoChildren) "/" "INBOX"\r\n'];
        for (const folder of folders) {
          const head = `* LIST (${folder.attributes ?? "\\HasNoChildren"}) ${folder.delimiter === null ? "NIL" : quote(folder.delimiter ?? "/")} `;
          lines.push(folder.literal ? `${head}{${Buffer.byteLength(folder.name, "latin1")}}\r\n${folder.name}\r\n` : `${head}${quote(folder.name)}\r\n`);
        }
        send(...lines, `${tag} OK Success\r\n`);
      } else if (command.startsWith("EXAMINE ")) {
        const asked = command.slice("EXAMINE ".length);
        const name = asked.startsWith('"') ? asked.slice(1, -1).replace(/\\(.)/g, "$1") : asked;
        const folder = name.toUpperCase() === "INBOX" ? inbox : folders.find((f) => f.name === name && f.examine !== "no");
        if (!folder) {
          send(`${tag} NO [NONEXISTENT] Unknown Mailbox: ${name} (Failure)\r\n`);
          return;
        }
        selected = folder;
        send(`* FLAGS (\\Answered \\Flagged \\Draft \\Deleted \\Seen)\r\n* ${folder.messages.length} EXISTS\r\n* OK [UIDVALIDITY ${folder.uidValidity}] UIDs valid.\r\n${tag} OK [READ-ONLY] ${name} selected. (Success)\r\n`);
      } else if (command.startsWith("UID SEARCH ")) {
        send(`* SEARCH ${selected.messages.map((m) => m.uid).join(" ")}\r\n${tag} OK SEARCH completed (Success)\r\n`);
      } else if (command.startsWith("UID FETCH ")) {
        const [, set, rest2] = /^UID FETCH ([\d,:]+) (.*)$/.exec(command) ?? [];
        const wanted = uidsIn(set ?? "");
        const partial = /BODY\.PEEK\[\]<0\.(\d+)>/.exec(rest2 ?? "");
        const parts: (string | Buffer)[] = [];
        selected.messages.forEach((message, index) => {
          if (!wanted.has(message.uid)) return;
          if (partial) {
            parts.push(...fetchResponse(index + 1, message.uid, "BODY[]<0>", message.raw.subarray(0, Number(partial[1]))));
          } else {
            parts.push(...fetchResponse(index + 1, message.uid, "BODY[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID)]", headerFields(message.raw)));
          }
        });
        send(...parts, `${tag} OK Success\r\n`);
      } else if (command === "LOGOUT") {
        send(`* BYE LOGOUT Requested\r\n${tag} OK 73 good day (Success)\r\n`);
      } else {
        send(`${tag} BAD Unknown command\r\n`);
      }
    },
    destroy() {
      if (closed) return;
      closed = true;
      for (const listener of onClose) listener();
    },
    on(event: "data" | "error" | "close", listener: never) {
      if (event === "data") {
        onData.push(listener as (chunk: Buffer) => void);
        if (!script.silent && onData.length === 1) send(`${script.greeting ?? "* OK Gimap ready for requests from 203.0.113.9"}\r\n`);
      }
      if (event === "close") onClose.push(listener as () => void);
    },
  } as ByteSocket;

  return {
    connect: async () => socket,
    written,
    /** The command lines sent, password masked. */
    commands: () => written.map((line) => line.trim().replace(/^(\S+ LOGIN \S+) .*$/, "$1 ***")),
  };
}
