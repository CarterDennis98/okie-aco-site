import { describe, expect, it } from "vitest";
import {
  backupFrom,
  byUrgency,
  loginStatuses,
  needsFixing,
  profileCount,
  profileStatuses,
} from "@/lib/vault/profile-status";

const now = new Date("2026-12-22T18:00:00Z");
const hoursAgo = (n: number) => new Date(now.getTime() - n * 3600_000);

type Profile = Parameters<typeof profileStatuses>[0];
const fine: Profile = {
  siteKey: "target",
  active: true,
  email: "a@example.com",
  cardExpired: false,
  failures: null,
  error: null,
  mailbox: "a@example.com",
  pendingSince: null,
  sharesCardWith: [],
  hasMembership: false,
};
const declined = (over: Partial<NonNullable<Profile["failures"]>> = {}): Profile["failures"] => ({
  count: 3,
  risk: "high",
  lastAt: hoursAgo(20),
  lastReason: "Payment Declined",
  sameReason: true,
  lastProduct: "Elite Trainer Box",
  ...over,
});
const error = { note: "Wrong password", flaggedAt: hoursAgo(2), flaggedByName: "Carter" };
const texts = (over: Partial<Profile>) =>
  profileStatuses({ ...fine, ...over }, now).map((status) => status.text);

describe("profileStatuses", () => {
  it("says nothing about a profile that's fine", () => {
    expect(texts({})).toEqual([]);
  });

  it("puts what's worst first and notes last", () => {
    expect(
      texts({
        error,
        failures: declined(),
        cardExpired: true,
        mailbox: null,
        pendingSince: hoursAgo(1),
        sharesCardWith: ["Main - 2"],
      }),
    ).toEqual([
      "Wrong password",
      "Payment Declined 3 times",
      "Card expired",
      "No app password",
      "Change not live yet",
      "Shared card",
    ]);
  });

  it("quotes the bot's reason only when every failure gave it", () => {
    expect(texts({ failures: declined({ count: 1 }) })).toEqual(["Payment Declined"]);
    expect(texts({ failures: declined({ sameReason: false }) })).toEqual(["3 failed checkouts"]);
    expect(texts({ failures: declined({ count: 1, lastReason: null }) })).toEqual([
      "Failed checkout",
    ]);
  });

  it("explains a failure: when, on what, and what to do", () => {
    const [status] = profileStatuses({ ...fine, failures: declined() }, now);
    expect(status.detail).toBe(
      "Payment Declined 3 times, last 20 hours ago on Elite Trainer Box. Check the card, billing address and account, then save a change.",
    );
  });

  it("asks for an app password only where codes are emailed, and only of a profile that runs", () => {
    expect(texts({ mailbox: null })).toEqual(["No app password"]);
    expect(texts({ mailbox: null, active: false })).toEqual([]);
    // Pokémon Center checks out as a guest.
    expect(texts({ mailbox: null, siteKey: "pokemon-center" })).toEqual([]);
    const [status] = profileStatuses({ ...fine, mailbox: null }, now);
    expect(status.fix?.href).toBe("/dashboard/profiles?tab=app-passwords");
  });
});

describe("loginStatuses", () => {
  const login = {
    siteKey: "target",
    active: true,
    email: "a@example.com",
    mailbox: "a@example.com",
    raffleOnly: false,
    pendingSince: null,
  };
  it("says when one has to be finished", () => {
    expect(loginStatuses(login, true, now).map((s) => s.text)).toEqual(["Needs address and card"]);
    expect(loginStatuses({ ...login, raffleOnly: true }, false, now)).toEqual([]);
  });
});

describe("needsFixing", () => {
  it("is for problems, not notes", () => {
    expect(needsFixing({ ...fine, cardExpired: true })).toBe(true);
    expect(needsFixing({ ...fine, pendingSince: now, sharesCardWith: ["b"] })).toBe(false);
  });

  it("lists the ones out of the bot first, then the ones failing most", () => {
    const profiles = [
      { ...fine, email: "expired", cardExpired: true },
      { ...fine, email: "failing-1", failures: declined({ count: 1 }) },
      { ...fine, email: "failing-3", failures: declined() },
      { ...fine, email: "error", error },
    ];
    expect(profiles.sort(byUrgency).map((p) => p.email)).toEqual([
      "error",
      "failing-3",
      "failing-1",
      "expired",
    ]);
  });
});

describe("backupFrom", () => {
  const on = { active: true, error: null };
  const off = { active: false, error: null };

  it("is null while the main bot can run them all", () => {
    expect(backupFrom([on, on], undefined)).toBeNull();
    expect(backupFrom([on, on], 2)).toBeNull();
    expect(backupFrom([on, off, on, off], 2)).toBeNull();
  });

  it("starts after the main bot's last running one", () => {
    expect(backupFrom([on, on, on], 2)).toBe(2);
    // Neither one switched off nor one out of the bot takes a place.
    expect(backupFrom([on, off, { active: true, error }, on, off, on], 2)).toBe(4);
  });
});

it("counts profiles", () => {
  expect(profileCount(1)).toBe("1 profile");
  expect(profileCount(1200)).toBe("1,200 profiles");
});
