import { describe, expect, it } from "vitest";
import type { PendingChangeRow } from "@/db/queries/admin-vault";
import { changeText, queueLines } from "@/lib/vault/change-text";

const ME = "1";
const CHESS = "2";
const NOW = new Date("2026-12-22T12:00:00Z");
const viewer = { id: ME, names: { [CHESS]: "chess" } };

const change = (over: Partial<PendingChangeRow> = {}): PendingChangeRow => ({
  id: "c1",
  at: new Date("2026-12-22T09:00:00Z"),
  ownerDiscordId: "10",
  username: "Rowan",
  actorDiscordId: "10",
  assigneeId: ME,
  siteKey: "target",
  siteLabel: "Target",
  label: "Main 2",
  action: "UPDATE",
  entity: "VAULT_PROFILE",
  fields: [],
  ...over,
});

describe("changeText", () => {
  it.each<[string, Partial<PendingChangeRow>]>([
    ["Added Main 2", { action: "CREATE" }],
    ["Removed Main 2", { action: "DELETE" }],
    ["Turned on Main 2", { action: "ACTIVATE" }],
    ["Turned off Main 2", { action: "DEACTIVATE" }],
    ["Added login a@x.com", { action: "CREATE", entity: "VAULT_ACCOUNT", label: "a@x.com" }],
    [
      "New password on a@x.com",
      { entity: "VAULT_ACCOUNT", label: "a@x.com", fields: ["password"] },
    ],
    ["Changed Main 2", {}],
    ["Changed a profile", { label: null }],
    ["Renamed Main 2 to Dad", { label: "Main 2 → Dad", fields: ["name"] }],
  ])("says %j", (text, row) => {
    expect(changeText(change(row))).toBe(text);
  });

  it("calls a card and its expiry date one new card", () => {
    expect(changeText(change({ fields: ["card", "cardExpMonth", "cardExpYear"] }))).toBe(
      "New card on Main 2",
    );
    expect(changeText(change({ fields: ["cardExpMonth", "cardExpYear"] }))).toBe(
      "Changed card’s expiry date on Main 2",
    );
  });

  it("names an address once, however many of its lines changed", () => {
    expect(
      changeText(change({ fields: ["shipLine1", "shipCity", "shipPostalCode", "phone"] })),
    ).toBe("Changed shipping address and phone number on Main 2");
  });

  it("says what happened to an app password and to a forwarded address", () => {
    const mail = (over: Partial<PendingChangeRow>) =>
      changeText(change({ entity: "EMAIL_CREDENTIAL", siteKey: null, label: "a@x.com", ...over }));
    expect(mail({ action: "CREATE" })).toBe("Added app password for a@x.com");
    expect(mail({})).toBe("New app password for a@x.com");
    expect(mail({ action: "DELETE" })).toBe("Removed app password for a@x.com");
    const alias = { entity: "EMAIL_ALIAS", label: "b@x.com -> a@x.com" } as const;
    expect(mail({ ...alias, action: "CREATE" })).toBe("b@x.com now forwards to a@x.com");
    expect(mail({ ...alias, action: "DELETE" })).toBe("b@x.com no longer forwards to a@x.com");
  });
});

describe("queueLines", () => {
  it("keeps each edit on a line of its own", () => {
    const lines = queueLines([change(), change({ id: "c2" })], viewer, NOW);
    expect(lines.map((line) => line.ids)).toEqual([["c1"], ["c2"]]);
    expect(lines[0]).toMatchObject({ member: "Rowan", bot: null, when: "3 hours ago" });
  });

  it("names the bot a change is for when it isn't the viewer's", () => {
    expect(queueLines([change({ assigneeId: CHESS })], viewer, NOW)[0].bot).toBe("chess");
  });

  it("shows a move as the one move it was", () => {
    const move = { action: "ASSIGN", actorDiscordId: CHESS } as const;
    const lines = queueLines(
      [
        change({ ...move, id: "m1", label: "Main 1" }),
        change({ id: "edit" }),
        change({ ...move, id: "m2", label: "Orla 4", username: "Orla", ownerDiscordId: "11" }),
      ],
      viewer,
      NOW,
    );
    expect(lines.map((line) => line.ids)).toEqual([["m1", "m2"], ["edit"]]);
    expect(lines[0]).toMatchObject({
      member: "2 members",
      text: "Moved 2 profiles to you",
      // Orla's says whose it is already.
      names: ["Rowan’s Main 1", "Orla 4"],
      bot: null,
    });
  });

  it("keeps moves at different moments, and onto different bots, apart", () => {
    const move = { action: "ASSIGN" } as const;
    const lines = queueLines(
      [
        change({ ...move, id: "m1" }),
        change({ ...move, id: "m2", at: new Date("2026-12-22T09:00:01Z") }),
        change({ ...move, id: "m3", assigneeId: CHESS }),
        change({ action: "UNASSIGN", id: "m4" }),
      ],
      viewer,
      NOW,
    );
    expect(lines.map((line) => line.text)).toEqual([
      "Moved 1 profile to you",
      "Moved 1 profile to you",
      "Moved 1 profile to chess",
      "Moved 1 profile off your bot",
    ]);
  });
});
