import { describe, expect, it } from "vitest";
import { countdownText, timeUntil } from "@/lib/marketplace/deadline";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("countdownText", () => {
  it("counts to the second under a day", () => {
    expect(countdownText(14 * HOUR + 5 * MINUTE + 9 * SECOND)).toBe("14h 05m 09s");
    expect(countdownText(4 * MINUTE + 5 * SECOND)).toBe("4m 05s");
    expect(countdownText(59 * SECOND)).toBe("0m 59s");
  });

  it("drops the seconds past a day", () => {
    expect(countdownText(2 * DAY + 4 * HOUR + 10 * MINUTE + 30 * SECOND)).toBe("2d 4h 10m");
  });

  it("rounds down, so it never says zero before the deadline", () => {
    expect(countdownText(HOUR - 1)).toBe("59m 59s");
    expect(countdownText(999)).toBe("0m 00s");
  });

  it("is null once the deadline has passed", () => {
    expect(countdownText(0)).toBeNull();
    expect(countdownText(-5 * SECOND)).toBeNull();
  });
});

describe("timeUntil", () => {
  const now = new Date("2026-12-04T18:00:00Z");
  it("says roughly how long is left", () => {
    expect(timeUntil(new Date(now.getTime() + 50 * MINUTE), now)).toBe("in 50 min");
    expect(timeUntil(new Date(now.getTime() + 7 * HOUR), now)).toBe("in 7h");
    expect(timeUntil(new Date(now.getTime() + 3 * DAY), now)).toBe("in 3 days");
    expect(timeUntil(now, now)).toBeNull();
  });
});
