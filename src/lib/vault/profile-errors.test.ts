/**
 * Profile errors' pure half: the note as kept, what a save changes against the open errors, and
 * the one DM a save sends. The action and the exports that read them are in
 * profile-error-actions.test.ts.
 */
import { describe, expect, it } from "vitest";
import {
  NOTE_MAX,
  cleanNote,
  errorDetail,
  planErrorEdits,
  profileErrorDm,
} from "@/lib/vault/profile-errors";

describe("cleanNote", () => {
  it("keeps a note as one line with its spaces collapsed", () => {
    expect(cleanNote("  Account  disabled\n\nmake a new one ")).toBe(
      "Account disabled make a new one",
    );
  });

  it("turns control characters into spaces, so words either side stay apart", () => {
    expect(cleanNote("line one\u0000line two\ttabbed")).toBe("line one line two tabbed");
  });

  it("is null when nothing was written, or what came in isn't text", () => {
    expect(cleanNote("")).toBeNull();
    expect(cleanNote("   \n ")).toBeNull();
    expect(cleanNote(undefined)).toBeNull();
    expect(cleanNote(42)).toBeNull();
  });

  it("leaves the length to the caller, which refuses past NOTE_MAX", () => {
    expect(cleanNote("x".repeat(NOTE_MAX + 5))).toHaveLength(NOTE_MAX + 5);
  });
});

describe("planErrorEdits", () => {
  const open = new Map([
    ["p-open", { id: "e-open", note: "Bad zip" }],
    ["p-bare", { id: "e-bare", note: null }],
  ]);

  it("flags, re-notes and clears only what differs from the open errors", () => {
    expect(
      planErrorEdits(open, [
        { profileId: "p-new", flagged: true, note: "Disabled" },
        { profileId: "p-open", flagged: true, note: "Bad zip and city" },
        { profileId: "p-bare", flagged: false, note: null },
      ]),
    ).toEqual({
      flag: [{ profileId: "p-new", note: "Disabled" }],
      renote: [{ errorId: "e-open", profileId: "p-open", note: "Bad zip and city" }],
      clear: [{ errorId: "e-bare", profileId: "p-bare" }],
    });
  });

  it("changes nothing for an edit that asks for what is already so", () => {
    // A page drawn before someone else's save, repeating it: no second flag, no second DM.
    expect(
      planErrorEdits(open, [
        { profileId: "p-open", flagged: true, note: "Bad zip" },
        { profileId: "p-bare", flagged: true, note: null },
        { profileId: "p-none", flagged: false, note: null },
      ]),
    ).toEqual({ flag: [], renote: [], clear: [] });
  });

  it("takes a profile's last edit when it's named twice", () => {
    expect(
      planErrorEdits(new Map(), [
        { profileId: "p", flagged: true, note: "first" },
        { profileId: "p", flagged: true, note: "second" },
      ]).flag,
    ).toEqual([{ profileId: "p", note: "second" }]);
  });
});

describe("profileErrorDm", () => {
  const base = {
    siteLabel: "Target",
    runnerName: "Okie Runner",
    runnerId: "999900000000000901",
    url: "https://okie-aco.com/dashboard/profiles",
  };

  it("names the retailer, each profile's name and email, and the note, for one profile", () => {
    expect(
      profileErrorDm({
        ...base,
        profiles: [
          { name: "okie - 3", email: "a@example.com", note: "Target disabled this account" },
        ],
      }),
    ).toBe(
      [
        "**Okie Runner flagged one of your Target profiles with an error.**",
        "It's left out of the bot until you fix it:",
        "- **okie - 3** (a@example.com) — Target disabled this account",
        "",
        "Edit it on your Profiles page and save — a saved change clears the error: <https://okie-aco.com/dashboard/profiles>",
        "Questions? DM <@999900000000000901>.",
      ].join("\n"),
    );
  });

  it("lists profiles that share a note under it once, and the rest a blank line below", () => {
    const dm = profileErrorDm({
      ...base,
      profiles: [
        { name: "okie - 1", email: "one@example.com", note: "Address line 2 is in line 1" },
        { name: "okie - 2", email: "two@example.com", note: null },
        { name: "okie - 3", email: "three@example.com", note: "Address line 2 is in line 1" },
      ],
    });
    expect(dm.split("\n")).toEqual([
      "**Okie Runner flagged 3 of your Target profiles with an error.**",
      "They're left out of the bot until you fix them:",
      "> Address line 2 is in line 1",
      "- **okie - 1** (one@example.com)",
      "- **okie - 3** (three@example.com)",
      "",
      "- **okie - 2** (two@example.com)",
      "",
      "Edit each one on your Profiles page and save — a saved change clears the error: <https://okie-aco.com/dashboard/profiles>",
      "Questions? DM <@999900000000000901>.",
    ]);
  });

  it("escapes what it quotes, so a note or a name can't format or link anything", () => {
    const dm = profileErrorDm({
      ...base,
      runnerName: "run*ner",
      profiles: [{ name: "a_b - 1", email: "x@example.com", note: "**bold** [link](http://x)" }],
    });
    expect(dm).toContain("**run\\*ner flagged");
    expect(dm).toContain("**a\\_b - 1**");
    expect(dm).not.toContain("**bold**");
    expect(dm).not.toContain("[link](");
  });
});

describe("errorDetail", () => {
  const now = new Date("2026-12-12T18:00:00Z");

  it("says who flagged it, when, and what clears it", () => {
    expect(
      errorDetail(
        { note: "Bad zip", flaggedAt: new Date("2026-12-12T16:00:00Z"), flaggedByName: "Carter" },
        now,
      ),
    ).toMatch(/^Carter flagged it 2 hours ago\. It's left out of the bot until you fix it/);
  });

  it("goes without a name the server doesn't know", () => {
    expect(errorDetail({ note: null, flaggedAt: now, flaggedByName: null }, now)).toMatch(
      /^Flagged /,
    );
  });
});
