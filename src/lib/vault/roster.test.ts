import { describe, expect, it } from "vitest";
import type { AdminMemberRow, AdminUnfinishedLoginRow } from "@/db/queries/admin-vault";
import { profileProblems, rosterOf } from "@/lib/vault/roster";

const fine = {
  active: true,
  error: null,
  cardExpired: false,
  mailbox: "a@example.com",
  phone: "405-555-0100",
};
const error = { note: "Card declined", flaggedAt: new Date(), flaggedBy: "1" };

describe("profileProblems", () => {
  it("finds none on a profile that's ready", () => {
    expect(profileProblems("target", fine)).toEqual([]);
  });

  it("puts an error a runner reported first, with what they wrote", () => {
    expect(profileProblems("target", { ...fine, error, cardExpired: true, mailbox: null })).toEqual(
      ["Error: Card declined", "Card expired", "No app password"],
    );
    expect(profileProblems("target", { ...fine, error: { ...error, note: null } })).toEqual([
      "Error",
    ]);
  });

  it("asks for an app password only where codes are emailed, and only on one that runs", () => {
    expect(profileProblems("target", { ...fine, mailbox: null, active: false })).toEqual([]);
    expect(profileProblems("pokemon-center", { ...fine, mailbox: null })).toEqual([]);
  });
});

const member = (id: string, name: string, over: Partial<AdminMemberRow> = {}): AdminMemberRow => ({
  discordUserId: id,
  username: `${name.toLowerCase()}.user`,
  displayName: name,
  profileCount: 3,
  activeCount: 2,
  expiredCards: 0,
  missingAppPasswords: 0,
  missingPhone: 0,
  missingCvv: 0,
  errorCount: 0,
  matches: true,
  runners: ["1"],
  ...over,
});
const login = (id: string, name: string, email: string): AdminUnfinishedLoginRow => ({
  id: email,
  discordUserId: id,
  member: name,
  assigneeId: "2",
  email,
  active: true,
  updatedAt: new Date(),
});

describe("rosterOf", () => {
  it("says what each member has to fix, and nothing where there's nothing", () => {
    const [bexley, rowan] = rosterOf(
      [
        member("10", "Rowan"),
        member("11", "Bexley", { errorCount: 1, expiredCards: 2, missingAppPasswords: 1 }),
      ],
      [login("11", "Bexley", "b@example.com")],
      [],
      [],
    );
    expect(bexley.problems).toBe(
      "1 error, 2 expired cards, 1 without an app password, 1 login not finished",
    );
    expect(rowan).toMatchObject({ on: 2, profiles: 3, problems: null });
  });

  it("lists a member who has only a login, by name with the rest", () => {
    const rows = rosterOf(
      [member("10", "Rowan"), member("11", "Ansel")],
      [],
      [login("12", "Marlow", "m@example.com"), login("10", "Rowan", "r@example.com")],
      [],
    );
    expect(rows.map((row) => [row.name, row.profiles, row.raffleOnly])).toEqual([
      ["Ansel", 3, 0],
      ["Marlow", 0, 1],
      ["Rowan", 3, 1],
    ]);
    // Raffle-only is what they chose, so it isn't something to fix.
    expect(rows[1].problems).toBeNull();
    // Rowan's profiles and login are with different runners.
    expect(rows[2].runners).toEqual(["1", "2"]);
  });

  it("finds a member by their own name, by a profile, or by a login", () => {
    const find = (...terms: string[]) =>
      rosterOf(
        [member("10", "Rowan", { matches: false }), member("11", "Ansel", { matches: true })],
        [],
        [login("12", "Marlow", "raffle@example.com")],
        terms,
      ).map((row) => [row.name, row.found]);
    // Ansel's match is a profile the database found.
    expect(find("rowan")).toEqual([
      ["Ansel", true],
      ["Rowan", false],
    ]);
    expect(find("raffle@")).toEqual([
      ["Ansel", true],
      ["Marlow", true],
    ]);
  });
});
