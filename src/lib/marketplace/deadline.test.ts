import { describe, expect, it } from "vitest";
import { isDue, timeLeft } from "@/lib/marketplace/deadline";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const now = new Date("2026-12-04T18:00:00Z");
const later = (ms: number) => new Date(now.getTime() + ms);

describe("what's left until a deadline", () => {
  it.each([
    [30_000, "1m"],
    [39 * MINUTE + 59_000, "39m"],
    [HOUR, "1h"],
    // Down, not to the nearest: 14h 59m isn't 15 hours.
    [14 * HOUR + 59 * MINUTE, "14h"],
    [DAY, "1d 0h"],
    [DAY + 13 * HOUR + 5 * MINUTE, "1d 13h"],
    [0, null],
    [-MINUTE, null],
  ])("%i ms reads %j", (ms, text) => {
    expect(timeLeft(later(ms), now)).toBe(text);
  });

  it("is due in its last hour, and stays due", () => {
    expect(isDue(later(HOUR), now)).toBe(false);
    expect(isDue(later(HOUR - 1), now)).toBe(true);
    expect(isDue(later(-DAY), now)).toBe(true);
  });
});
