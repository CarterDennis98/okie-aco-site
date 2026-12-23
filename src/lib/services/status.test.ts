import { describe, expect, it } from "vitest";
import { statusWord } from "@/lib/services/status";

describe("statusWord", () => {
  it("tells the member what they owe, and everyone else that it isn't paid", () => {
    const claimed = { status: "CLAIMED", totalCents: 2_500 } as const;
    expect(statusWord(claimed, true)).toBe("Pay $25");
    expect(statusWord(claimed)).toBe("Not paid yet");
  });
});
