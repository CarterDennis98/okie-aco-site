import type { ByteSocket } from "@/lib/marketplace/imap-read";

/**
 * A scripted IMAP server for the mailbox reader: answers LOGIN, EXAMINE, UID SEARCH (with every
 * message, whatever was asked -- the reader checks its own mark) and the two UID FETCHes the way
 * Gmail does, with each message's bytes as a `{n}` literal -- and can cut
 * its answers into small chunks, so a literal or a CRLF arrives split across reads.
 */

export type FakeMessage = { uid: number; raw: string | Buffer };

export type FakeImapScript = {
  messages: FakeMessage[];
  /** The inbox's UIDVALIDITY, which a rebuilt inbox changes. 3 when unset. */
  uidValidity?: number;
  greeting?: string;
  /** "no" answers the login the way Gmail does a wrong app password. */
  login?: "ok" | "no";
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

export function fakeImap(script: FakeImapScript) {
  const written: string[] = [];
  const onData: ((chunk: Buffer) => void)[] = [];
  const onClose: (() => void)[] = [];
  let closed = false;
  const messages = script.messages.map((m) => ({ uid: m.uid, raw: Buffer.isBuffer(m.raw) ? m.raw : Buffer.from(m.raw, "utf8") }));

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

      if (command.startsWith("LOGIN ")) {
        send(
          script.login === "no"
            ? `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)\r\n`
            : `* CAPABILITY IMAP4rev1 UNSELECT IDLE NAMESPACE QUOTA ID XLIST CHILDREN X-GM-EXT-1 UIDPLUS\r\n${tag} OK seller@gmail.com authenticated (Success)\r\n`,
        );
      } else if (command === "EXAMINE INBOX") {
        send(`* FLAGS (\\Answered \\Flagged \\Draft \\Deleted \\Seen)\r\n* ${messages.length} EXISTS\r\n* OK [UIDVALIDITY ${script.uidValidity ?? 3}] UIDs valid.\r\n${tag} OK [READ-ONLY] INBOX selected. (Success)\r\n`);
      } else if (command.startsWith("UID SEARCH ")) {
        send(`* SEARCH ${messages.map((m) => m.uid).join(" ")}\r\n${tag} OK SEARCH completed (Success)\r\n`);
      } else if (command.startsWith("UID FETCH ")) {
        const [, set, rest2] = /^UID FETCH ([\d,:]+) (.*)$/.exec(command) ?? [];
        const wanted = uidsIn(set ?? "");
        const partial = /BODY\.PEEK\[\]<0\.(\d+)>/.exec(rest2 ?? "");
        const parts: (string | Buffer)[] = [];
        messages.forEach((message, index) => {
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
