import { describe, expect, it } from "vitest";
import { headerSummary } from "@/lib/marketplace/mime";
import { imapDate, readRetailerMail, uidSet, type MailReadOptions } from "@/lib/marketplace/imap-read";
import { targetPlaced, targetShipping } from "../../../tests/marketplace/emails";
import { fakeImap, type FakeImapScript } from "../../../tests/marketplace/fake-imap";

/**
 * The reader against a scripted server: what it asks for (read-only, retailers only, since a
 * date and after where it got to, bodies only for what it chose), where it says it got to, and
 * that it gets every byte of a literal back however the answer is cut up -- which is the part a
 * line reader gets wrong.
 */

const SINCE = new Date("2026-12-01T18:00:00Z");
const HEADERS = "(UID BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID)])";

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

describe("readRetailerMail", () => {
  it("asks for retailer mail since the date, read-only, and downloads only what was chosen", async () => {
    const { promise, server } = run(
      { messages: [{ uid: 7, raw: order }, { uid: 9, raw: ship }] },
      { choose: (headers) => headers.filter((h) => headerSummary(h.block).messageId === "<b@oe.target.com>").map((h) => h.uid) },
    );
    const result = await promise;
    expect(result).toMatchObject({ ok: true, found: 2, mark: { uidValidity: 3, lastUid: 9 } });
    if (!result.ok) return;
    expect(result.messages.map((m) => m.uid)).toEqual([9]);
    expect(result.messages[0].raw.toString("utf8")).toBe(ship);
    expect(server.commands()).toEqual([
      "r1 LOGIN \"seller@gmail.com\" ***",
      "r2 EXAMINE INBOX",
      'r3 UID SEARCH SINCE 1-Dec-2026 OR FROM "target" FROM "pokemon"',
      `r4 UID FETCH 7,9 ${HEADERS}`,
      "r5 UID FETCH 9 (UID BODY.PEEK[]<0.300000>)",
      "r6 LOGOUT",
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
    const resumed = run({ messages }, { resume: { uidValidity: 3, lastUid: 7 } });
    expect(await resumed.promise).toMatchObject({ ok: true, found: 1, mark: { uidValidity: 3, lastUid: 9 } });
    expect(resumed.server.commands().slice(2, 4)).toEqual([
      'r3 UID SEARCH UID 8:* SINCE 1-Dec-2026 OR FROM "target" FROM "pokemon"',
      `r4 UID FETCH 9 ${HEADERS}`,
    ]);

    // Nothing new: the mark stays, and nothing is fetched.
    const idle = run({ messages }, { resume: { uidValidity: 3, lastUid: 9 } });
    expect(await idle.promise).toMatchObject({ ok: true, found: 0, messages: [], mark: { uidValidity: 3, lastUid: 9 } });
    expect(idle.server.commands()).toHaveLength(4);

    // A new UIDVALIDITY renumbers the inbox: start again from the date.
    const rebuilt = run({ messages, uidValidity: 4 }, { resume: { uidValidity: 3, lastUid: 9 } });
    expect(await rebuilt.promise).toMatchObject({ ok: true, found: 2, mark: { uidValidity: 4, lastUid: 9 } });
  });

  it("downloads in the caller's order, and holds the mark before whatever the cap left", async () => {
    const { promise, server } = run(
      { messages: [{ uid: 7, raw: order }, { uid: 9, raw: ship }, { uid: 11, raw: order }] },
      { choose: () => [11, 7, 9], maxMessages: 2 },
    );
    const result = await promise;
    expect(result).toMatchObject({ ok: true, mark: { uidValidity: 3, lastUid: 8 } });
    expect(result.ok && result.messages.map((m) => m.uid)).toEqual([7, 11]);
    expect(server.commands()).toContain("r5 UID FETCH 7,11 (UID BODY.PEEK[]<0.300000>)");
  });

  it("looks at the oldest headers first when there are too many, and marks only those dealt with", async () => {
    const { promise, server } = run(
      { messages: [{ uid: 7, raw: order }, { uid: 8, raw: order }, { uid: 9, raw: ship }] },
      { choose: () => [], maxHeaders: 2 },
    );
    expect(await promise).toMatchObject({ ok: true, found: 2, messages: [], mark: { uidValidity: 3, lastUid: 8 } });
    expect(server.commands()).toContain(`r4 UID FETCH 7:8 ${HEADERS}`);
  });

  it("looks at the newest instead when asked -- Fetch orders -- and then claims no place in the inbox", async () => {
    const { promise, server } = run(
      { messages: [{ uid: 7, raw: order }, { uid: 8, raw: order }, { uid: 9, raw: ship }] },
      { choose: (headers) => headers.map((h) => h.uid), maxHeaders: 2, newest: true },
    );
    const result = await promise;
    expect(result).toMatchObject({ ok: true, found: 2, mark: null });
    if (!result.ok) return;
    expect(result.messages.map((m) => m.uid)).toEqual([8, 9]);
    expect(server.commands()).toContain(`r4 UID FETCH 8:9 ${HEADERS}`);
  });

  it("gets every byte back when answers arrive a few bytes at a time, UID before or after", async () => {
    // 8-bit UTF-8: a literal counts bytes, and "é" is two of them.
    const eightBit =
      "From: orders@oe.target.com\r\nSubject: Order confirmed\r\nContent-Type: text/plain; charset=utf-8\r\n" +
      "Content-Transfer-Encoding: 8bit\r\n\r\nPokémon — order 102003900000001\r\n{12}\r\n";
    for (const uidLast of [false, true]) {
      const { promise } = run({
        messages: [{ uid: 7, raw: order }, { uid: 9, raw: ship }, { uid: 11, raw: eightBit }],
        chunk: 7,
        uidLast,
      });
      const result = await promise;
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.messages.map((m) => [m.uid, m.raw.toString("utf8")])).toEqual([
        [7, order],
        [9, ship],
        [11, eightBit],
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

  it("writes IMAP dates and UID sets", () => {
    expect(imapDate(new Date("2026-01-05T23:59:00Z"))).toBe("5-Jan-2026");
    expect(uidSet([9, 3, 4, 5, 1, 4])).toBe("1,3:5,9");
    expect(uidSet([])).toBe("");
  });
});
