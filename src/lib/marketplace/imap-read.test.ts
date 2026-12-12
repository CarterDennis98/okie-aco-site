import { describe, expect, it } from "vitest";
import { headerSummary } from "@/lib/marketplace/mime";
import {
  formatReadMarks,
  imapDate,
  parseReadMarks,
  readRetailerMail,
  uidSet,
  type MailReadOptions,
} from "@/lib/marketplace/imap-read";
import { targetPlaced, targetShipping } from "../../../tests/marketplace/emails";
import { fakeImap, type FakeFolder, type FakeImapScript } from "../../../tests/marketplace/fake-imap";

/**
 * The reader against a scripted server: what it asks for (read-only, retailers only, since a
 * date and after where it got to, bodies only for what it chose), where it says it got to, and
 * that it gets every byte of a literal back however the answer is cut up -- which is the part a
 * line reader gets wrong. Then the spam folder: found by what the server marks it or what it's
 * called, read the same way from its own place, and never the reason a read fails.
 */

const SINCE = new Date("2026-12-01T18:00:00Z");
const HEADERS = "(UID BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID)])";
const SEARCH = 'SINCE 1-Dec-2026 OR FROM "target" FROM "pokemon"';

function run(script: FakeImapScript, over: Partial<MailReadOptions> = {}) {
  const server = fakeImap(script);
  const promise = readRetailerMail({
    host: "imap.gmail.com",
    port: 993,
    user: "seller@gmail.com",
    password: 'pa"ss\\word',
    since: SINCE,
    senders: ["target", "pokemon"],
    choose: (headers) => headers.map((h) => h.uid),
    connect: server.connect,
    timeoutMs: 1000,
    ...over,
  });
  return { promise, server };
}

const order = targetPlaced({ order: "102003900000001", messageId: "<a@oe.target.com>" });
const ship = targetShipping({ order: "102003900000001", tracking: "770000000001", messageId: "<b@oe.target.com>" });

/** Gmail's folders: "[Gmail]" holds the rest and can't be opened; its spam folder is marked \Junk. */
const gmailFolders = (spam: FakeFolder["messages"]): FakeFolder[] => [
  { name: "[Gmail]", attributes: "\\HasChildren \\Noselect", messages: [] },
  { name: "[Gmail]/All Mail", attributes: "\\All \\HasNoChildren", messages: [] },
  { name: "[Gmail]/Spam", attributes: "\\HasNoChildren \\Junk", uidValidity: 11, messages: spam },
];

describe("readRetailerMail", () => {
  it("asks for retailer mail since the date, read-only, and downloads only what was chosen", async () => {
    const { promise, server } = run(
      { messages: [{ uid: 7, raw: order }, { uid: 9, raw: ship }] },
      { choose: (headers) => headers.filter((h) => headerSummary(h.block).messageId === "<b@oe.target.com>").map((h) => h.uid) },
    );
    const result = await promise;
    expect(result).toMatchObject({ ok: true, found: 2, marks: { INBOX: { uidValidity: 3, lastUid: 9 } }, spamFolder: null, spamTrouble: null });
    if (!result.ok) return;
    expect(result.messages.map((m) => [m.folder, m.uid])).toEqual([["inbox", 9]]);
    expect(result.messages[0].raw.toString("utf8")).toBe(ship);
    expect(server.commands()).toEqual([
      "r1 LOGIN \"seller@gmail.com\" ***",
      "r2 EXAMINE INBOX",
      `r3 UID SEARCH ${SEARCH}`,
      `r4 UID FETCH 7,9 ${HEADERS}`,
      "r5 UID FETCH 9 (UID BODY.PEEK[]<0.300000>)",
      // Looking for a spam folder: this server has none.
      'r6 LIST "" "*"',
      "r7 LOGOUT",
    ]);
    // Quotes and backslashes in the password stay inside its string.
    expect(server.written[0]).toBe('r1 LOGIN "seller@gmail.com" "pa\\"ss\\\\word"\r\n');
  });

  it("hands over the To header, where Hide My Email puts the account's own address", async () => {
    let to: string[] = [];
    await run(
      { messages: [{ uid: 7, raw: order }] },
      {
        choose: (headers) => {
          to = headerSummary(headers[0].block).recipients;
          return [];
        },
      },
    ).promise;
    expect(to).toEqual(["win1@icloud.com"]);
  });

  it("picks up after where the last read got to, unless the inbox was rebuilt", async () => {
    const messages = [
      { uid: 7, raw: order },
      { uid: 9, raw: ship },
    ];
    const resumed = run({ messages }, { resume: { INBOX: { uidValidity: 3, lastUid: 7 } } });
    expect(await resumed.promise).toMatchObject({ ok: true, found: 1, marks: { INBOX: { uidValidity: 3, lastUid: 9 } } });
    expect(resumed.server.commands().slice(2, 4)).toEqual([`r3 UID SEARCH UID 8:* ${SEARCH}`, `r4 UID FETCH 9 ${HEADERS}`]);

    // Nothing new: the mark stays, and nothing is fetched.
    const idle = run({ messages }, { resume: { INBOX: { uidValidity: 3, lastUid: 9 } } });
    expect(await idle.promise).toMatchObject({ ok: true, found: 0, messages: [], marks: { INBOX: { uidValidity: 3, lastUid: 9 } } });
    expect(idle.server.commands().map((c) => c.split(" ")[1])).toEqual(["LOGIN", "EXAMINE", "UID", "LIST", "LOGOUT"]);

    // A new UIDVALIDITY renumbers the inbox: start again from the date.
    const rebuilt = run({ messages, uidValidity: 4 }, { resume: { INBOX: { uidValidity: 3, lastUid: 9 } } });
    expect(await rebuilt.promise).toMatchObject({ ok: true, found: 2, marks: { INBOX: { uidValidity: 4, lastUid: 9 } } });
  });

  it("downloads in the caller's order, and holds the mark before whatever the cap left", async () => {
    const { promise, server } = run(
      { messages: [{ uid: 7, raw: order }, { uid: 9, raw: ship }, { uid: 11, raw: order }] },
      { choose: () => [11, 7, 9], maxMessages: 2 },
    );
    const result = await promise;
    expect(result).toMatchObject({ ok: true, marks: { INBOX: { uidValidity: 3, lastUid: 8 } } });
    expect(result.ok && result.messages.map((m) => m.uid)).toEqual([7, 11]);
    expect(server.commands()).toContain("r5 UID FETCH 7,11 (UID BODY.PEEK[]<0.300000>)");
  });

  it("looks at the oldest headers first when there are too many, and marks only those dealt with", async () => {
    const { promise, server } = run(
      { messages: [{ uid: 7, raw: order }, { uid: 8, raw: order }, { uid: 9, raw: ship }] },
      { choose: () => [], maxHeaders: 2 },
    );
    expect(await promise).toMatchObject({ ok: true, found: 2, messages: [], marks: { INBOX: { uidValidity: 3, lastUid: 8 } } });
    expect(server.commands()).toContain(`r4 UID FETCH 7:8 ${HEADERS}`);
  });

  it("looks at the newest instead when asked -- Fetch orders -- and then claims no place in the inbox", async () => {
    const { promise, server } = run(
      { messages: [{ uid: 7, raw: order }, { uid: 8, raw: order }, { uid: 9, raw: ship }] },
      { choose: (headers) => headers.map((h) => h.uid), maxHeaders: 2, newest: true },
    );
    const result = await promise;
    expect(result).toMatchObject({ ok: true, found: 2, marks: null });
    if (!result.ok) return;
    expect(result.messages.map((m) => m.uid)).toEqual([8, 9]);
    expect(server.commands()).toContain(`r4 UID FETCH 8:9 ${HEADERS}`);
  });

  it("then reads the spam folder the same way, from its own place, and says where each email was", async () => {
    const first = run({ messages: [{ uid: 7, raw: order }], folders: gmailFolders([{ uid: 4, raw: ship }]) });
    const result = await first.promise;
    expect(result).toMatchObject({ ok: true, found: 2, spamFolder: "[Gmail]/Spam", spamTrouble: null });
    if (!result.ok) return;
    expect(result.marks).toEqual({ INBOX: { uidValidity: 3, lastUid: 7 }, "[Gmail]/Spam": { uidValidity: 11, lastUid: 4 } });
    expect(result.messages.map((m) => [m.folder, m.uid, m.raw.toString("utf8")])).toEqual([
      ["inbox", 7, order],
      ["spam", 4, ship],
    ]);
    expect(first.server.commands()).toEqual([
      "r1 LOGIN \"seller@gmail.com\" ***",
      "r2 EXAMINE INBOX",
      `r3 UID SEARCH ${SEARCH}`,
      `r4 UID FETCH 7 ${HEADERS}`,
      "r5 UID FETCH 7 (UID BODY.PEEK[]<0.300000>)",
      'r6 LIST "" "*"',
      // Read-only there too: EXAMINE, the same search, and only peeks.
      'r7 EXAMINE "[Gmail]/Spam"',
      `r8 UID SEARCH ${SEARCH}`,
      `r9 UID FETCH 4 ${HEADERS}`,
      "r10 UID FETCH 4 (UID BODY.PEEK[]<0.300000>)",
      "r11 LOGOUT",
    ]);

    // Next time each folder carries on from its own place.
    const next = run({ messages: [{ uid: 7, raw: order }], folders: gmailFolders([{ uid: 4, raw: ship }, { uid: 6, raw: order }]) }, { resume: result.marks });
    const later = await next.promise;
    expect(later).toMatchObject({ ok: true, found: 1 });
    expect(later.ok && later.messages.map((m) => [m.folder, m.uid])).toEqual([["spam", 6]]);
    expect(later.ok && later.marks).toEqual({ INBOX: { uidValidity: 3, lastUid: 7 }, "[Gmail]/Spam": { uidValidity: 11, lastUid: 6 } });
    expect(next.server.commands()).toContain(`r3 UID SEARCH UID 8:* ${SEARCH}`);
    expect(next.server.commands()).toContain(`r6 UID SEARCH UID 5:* ${SEARCH}`);
  });

  it("finds a spam folder the server doesn't mark by its name, where one sits -- and nothing that only looks like one", async () => {
    const spamOf = async (folders: FakeFolder[]) => {
      const { promise, server } = run({ messages: [], folders });
      const result = await promise;
      // The EXAMINEs after the inbox's.
      return { spamFolder: result.ok ? result.spamFolder : result.detail, examined: server.commands().filter((c) => c.includes(" EXAMINE ")).slice(1) };
    };
    // cPanel's: under INBOX, a dot between, no attributes. A seller's own "Spam" deeper down isn't it.
    expect(
      await spamOf([
        { name: "INBOX.Archive.Spam", delimiter: ".", messages: [] },
        { name: "INBOX.spam", delimiter: ".", messages: [] },
      ]),
    ).toEqual({ spamFolder: "INBOX.spam", examined: ['r5 EXAMINE "INBOX.spam"'] });
    // Yahoo's "Bulk", the name sent as a literal, and no delimiter at all.
    expect(await spamOf([{ name: "Bulk", delimiter: null, literal: true, messages: [] }])).toEqual({
      spamFolder: "Bulk",
      examined: ['r5 EXAMINE "Bulk"'],
    });
    // Marked \Junk beats a name: Outlook's "Junk Email", not a "Spam" folder someone made.
    expect(
      await spamOf([
        { name: "Spam", messages: [] },
        { name: "Junk Email", attributes: "\\HasNoChildren \\Junk", messages: [] },
      ]),
    ).toEqual({ spamFolder: "Junk Email", examined: ['r5 EXAMINE "Junk Email"'] });
    // Spam only by name, deeper down, or a folder that can't be opened: no spam folder, nothing more opened.
    expect(
      await spamOf([
        { name: "Old/Spam", messages: [] },
        { name: "Junk", attributes: "\\HasChildren \\Noselect", messages: [] },
      ]),
    ).toEqual({ spamFolder: null, examined: [] });
  });

  it("still brings the inbox's mail when the spam folder can't be read, and keeps the spam folder's place", async () => {
    const resume = { INBOX: { uidValidity: 3, lastUid: 6 }, Junk: { uidValidity: 5, lastUid: 2 } };
    const junk = (over: Partial<FakeFolder> = {}): FakeFolder => ({
      name: "Junk",
      attributes: "\\HasNoChildren \\Junk",
      messages: [{ uid: 3, raw: ship }],
      ...over,
    });
    const scripts: Partial<FakeImapScript>[] = [
      // Won't open it.
      { folders: [junk({ examine: "no" })] },
      // Won't list the folders.
      { folders: [junk()], list: "bad" },
      // Hangs up as it's opened.
      { folders: [junk()], hangUpOn: 'EXAMINE "Junk"' },
    ];
    for (const script of scripts) {
      const result = await run({ messages: [{ uid: 7, raw: order }], ...script }, { resume }).promise;
      expect(result).toMatchObject({ ok: true, found: 1, spamTrouble: expect.any(String) });
      if (!result.ok) continue;
      expect(result.messages.map((m) => [m.folder, m.uid])).toEqual([["inbox", 7]]);
      expect(result.marks).toEqual({ INBOX: { uidValidity: 3, lastUid: 7 }, Junk: { uidValidity: 5, lastUid: 2 } });
    }

    // A spam folder that's gone has no place to keep.
    const gone = await run({ messages: [] }, { resume }).promise;
    expect(gone).toMatchObject({ ok: true, spamFolder: null, spamTrouble: null });
    expect(gone.ok && gone.marks).toEqual({ INBOX: { uidValidity: 3, lastUid: 6 } });
  });

  it("looks at the newest in the spam folder too when asked, and keeps no place there either", async () => {
    const { promise, server } = run(
      { messages: [{ uid: 7, raw: order }], folders: gmailFolders([{ uid: 1, raw: order }, { uid: 2, raw: ship }]) },
      { choose: (headers) => headers.map((h) => h.uid), maxHeaders: 1, newest: true },
    );
    const result = await promise;
    expect(result).toMatchObject({ ok: true, found: 2, marks: null, spamFolder: "[Gmail]/Spam" });
    expect(result.ok && result.messages.map((m) => [m.folder, m.uid])).toEqual([
      ["inbox", 7],
      ["spam", 2],
    ]);
    expect(server.commands()).toContain(`r9 UID FETCH 2 ${HEADERS}`);
  });

  it("gets every byte back when answers arrive a few bytes at a time, UID before or after", async () => {
    // 8-bit UTF-8: a literal counts bytes, and "é" is two of them.
    const eightBit =
      "From: orders@oe.target.com\r\nSubject: Order confirmed\r\nContent-Type: text/plain; charset=utf-8\r\n" +
      "Content-Transfer-Encoding: 8bit\r\n\r\nPokémon — order 102003900000001\r\n{12}\r\n";
    for (const uidLast of [false, true]) {
      const { promise } = run({
        messages: [{ uid: 7, raw: order }, { uid: 9, raw: ship }, { uid: 11, raw: eightBit }],
        // A spam folder LIST names as a literal, split up like the rest.
        folders: [{ name: "Bulk", attributes: "\\HasNoChildren \\Junk", literal: true, messages: [{ uid: 2, raw: ship }] }],
        chunk: 7,
        uidLast,
      });
      const result = await promise;
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.spamFolder).toBe("Bulk");
      expect(result.messages.map((m) => [m.folder, m.uid, m.raw.toString("utf8")])).toEqual([
        ["inbox", 7, order],
        ["inbox", 9, ship],
        ["inbox", 11, eightBit],
        ["spam", 2, ship],
      ]);
    }
  });

  it("downloads no more than the cap of each message", async () => {
    const { promise } = run({ messages: [{ uid: 7, raw: order }] }, { maxBytesPerMessage: 500 });
    const result = await promise;
    expect(result.ok && result.messages[0].raw.length).toBe(500);
  });

  it("says a refused login is the password, and a silent server is the network", async () => {
    await expect(run({ messages: [], login: "no" }).promise).resolves.toEqual({
      ok: false,
      kind: "auth",
      detail: "[AUTHENTICATIONFAILED] Invalid credentials (Failure)",
    });
    await expect(run({ messages: [], silent: true }, { timeoutMs: 50 }).promise).resolves.toMatchObject({
      ok: false,
      kind: "network",
    });
    await expect(run({ messages: [], greeting: "* BYE Too many connections" }).promise).resolves.toMatchObject({
      ok: false,
      kind: "network",
    });
    // The inbox is the read: a server that drops out there fails it, spam folder or not.
    await expect(run({ messages: [{ uid: 7, raw: order }], hangUpOn: "EXAMINE INBOX" }).promise).resolves.toMatchObject({
      ok: false,
      kind: "network",
    });
  });

  it("reads a seller's own mail server at the address it checked, and never dials one that points inside", async () => {
    // A catch-all domain's own server, typed by the seller or named in its DNS.
    const server = fakeImap({ messages: [{ uid: 7, raw: order }] });
    let dialled: string[] | null = null;
    const own = await readRetailerMail({
      host: "imap.catchall.example",
      port: 993,
      user: "orders@catchall.example",
      password: "x",
      since: SINCE,
      senders: ["target"],
      choose: (headers) => headers.map((h) => h.uid),
      resolve: async () => ["203.0.113.25"],
      connect: async (_host, _port, addresses) => {
        dialled = addresses;
        return server.connect();
      },
      timeoutMs: 1000,
    });
    expect(own).toMatchObject({ ok: true, found: 1 });
    expect(dialled).toEqual(["203.0.113.25"]);

    let reached = false;
    const inward = await readRetailerMail({
      host: "mail.corp.example",
      port: 993,
      user: "x@corp.example",
      password: "x",
      since: SINCE,
      senders: ["target"],
      choose: () => [],
      resolve: async () => ["10.0.0.5"],
      connect: async () => {
        reached = true;
        throw new Error("should not dial");
      },
    });
    expect(inward).toMatchObject({ ok: false, kind: "network" });
    expect(reached).toBe(false);
  });

  it("stores each folder's place, and still reads the inbox's alone, as it was stored before", () => {
    const marks = { INBOX: { uidValidity: 3, lastUid: 9 }, "[Gmail]/Spam": { uidValidity: 11, lastUid: 4 } };
    expect(formatReadMarks(marks)).toBe('{"INBOX":"3:9","[Gmail]/Spam":"11:4"}');
    expect(parseReadMarks(formatReadMarks(marks))).toEqual(marks);
    // Before 12 December 2026: the inbox's mark, bare.
    expect(parseReadMarks("3:5")).toEqual({ INBOX: { uidValidity: 3, lastUid: 5 } });
    // Anything else starts the read over.
    for (const stored of [null, "", "3", "{}", "[]", '{"INBOX":5}', "not json"]) expect(parseReadMarks(stored)).toBeNull();
    expect(formatReadMarks(null)).toBeNull();
    expect(formatReadMarks({})).toBeNull();
    // A folder named like an object's insides stays a folder.
    const odd = parseReadMarks('{"__proto__":"1:2"}');
    expect(Object.getPrototypeOf(odd)).toBe(Object.prototype);
    expect(Object.keys(odd ?? {})).toEqual(["__proto__"]);
  });

  it("writes IMAP dates and UID sets", () => {
    expect(imapDate(new Date("2026-01-05T23:59:00Z"))).toBe("5-Jan-2026");
    expect(uidSet([9, 3, 4, 5, 1, 4])).toBe("1,3:5,9");
    expect(uidSet([])).toBe("");
  });
});
