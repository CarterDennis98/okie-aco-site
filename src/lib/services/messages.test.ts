import { describe, expect, it } from "vitest";
import {
  cancelledDm,
  claimedDm,
  completedDm,
  deliveredSummary,
  newRequestPost,
  requestSummary,
} from "@/lib/services/messages";

describe("requestSummary", () => {
  it("names HMEs with whatever goes on them", () => {
    expect(
      requestSummary({ emailSource: "HME", emailCount: 750, wantsTarget: true, wantsPkc: true }),
    ).toBe("750 iCloud HMEs + Target accounts + PKC sign-ups");
    expect(
      requestSummary({ emailSource: "HME", emailCount: 1, wantsTarget: false, wantsPkc: false }),
    ).toBe("1 iCloud HME");
  });

  it("says when the emails are the member's own", () => {
    expect(
      requestSummary({ emailSource: "OWN", emailCount: 40, wantsTarget: false, wantsPkc: true }, "your"),
    ).toBe("40 of your own emails → PKC sign-ups");
  });
});

describe("the messages", () => {
  it("posts a new request with its link and price", () => {
    const post = newRequestPost({
      number: 12,
      memberName: "carter_*",
      asked: { emailSource: "HME", emailCount: 750, wantsTarget: true, wantsPkc: true },
      totalCents: 70_000,
      specialName: "Max bundle",
      url: "https://okie-aco.com/dashboard/services/abc",
    });
    expect(post).toBe(
      "🧾 **New generation request #12** from **carter\\_\\*** — 750 iCloud HMEs + Target accounts + PKC sign-ups · **$700** (Max bundle)\n" +
        "Claim it on the site: <https://okie-aco.com/dashboard/services/abc>",
    );
  });

  it("tells the member who claimed it, what to pay and how", () => {
    const dm = claimedDm({
      number: 12,
      claimerName: "namimami",
      claimerId: "123456789012345678",
      totalCents: 93_750,
      paymentLine: "Venmo @nami",
      paymentNote: "F&F only",
      url: "https://okie-aco.com/dashboard/services/abc",
    });
    expect(dm).toContain("**namimami claimed your generation request #12.**");
    expect(dm).toContain("**$937.50**");
    expect(dm).toContain("Pay namimami: Venmo @nami\n-# F&F only");
    expect(dm).toContain("DM <@123456789012345678> directly.");
  });

  it("points the member at their credentials when it's done", () => {
    expect(
      completedDm({ number: 3, delivered: "5 iCloud HMEs", claimerId: "1", url: "https://x/y" }),
    ).toBe(
      "**Your generation request #3 is done** — 5 iCloud HMEs.\nGet your credentials here: <https://x/y>\nQuestions? DM <@1>.",
    );
  });

  it("gives the reason it was cancelled", () => {
    expect(
      cancelledDm({ number: 4, byName: "chess", byId: "2", reason: "duplicate of #3", url: "https://x" }),
    ).toContain("was cancelled** by chess: duplicate of #3");
  });
});

describe("deliveredSummary", () => {
  it("lists what was handed back", () => {
    expect(deliveredSummary({ hmeDelivered: 750, targetDelivered: 748, pkcDone: true, emailCount: 750 })).toBe(
      "750 iCloud HMEs, 748 Target accounts and Pokémon Center sign-ups for 750 emails",
    );
    expect(deliveredSummary({ hmeDelivered: 0, targetDelivered: 0, pkcDone: true, emailCount: 1 })).toBe(
      "Pokémon Center sign-ups for 1 email",
    );
  });
});
