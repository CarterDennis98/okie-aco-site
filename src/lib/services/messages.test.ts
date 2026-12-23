import { describe, expect, it } from "vitest";
import {
  bandaiRequestDm,
  cancelledDm,
  claimedDm,
  completedDm,
  deliveredSummary,
  newRequestPost,
  releasedDm,
  requestSummary,
} from "@/lib/services/messages";

describe("requestSummary", () => {
  it("names HMEs with whatever goes on them", () => {
    expect(
      requestSummary({ kind: "SERVICES", emailSource: "HME", emailCount: 750, wantsTarget: true, wantsPkc: true }),
    ).toBe("750 iCloud HMEs with Target accounts and Pokémon Center sign-ups");
    expect(
      requestSummary({ kind: "SERVICES", emailSource: "HME", emailCount: 1, wantsTarget: false, wantsPkc: false }),
    ).toBe("1 iCloud HME");
  });

  it("says when the emails are the member's own", () => {
    expect(
      requestSummary({ kind: "SERVICES", emailSource: "OWN", emailCount: 40, wantsTarget: false, wantsPkc: true }, "your"),
    ).toBe("Pokémon Center sign-ups on 40 of your own emails");
  });
});

describe("the messages", () => {
  it("posts a new request with its link and price", () => {
    const post = newRequestPost({
      number: 12,
      memberName: "carter_*",
      asked: { kind: "SERVICES", emailSource: "HME", emailCount: 750, wantsTarget: true, wantsPkc: true },
      totalCents: 70_000,
      specialName: "Max bundle",
      url: "https://okie-aco.com/dashboard/services/abc",
    });
    expect(post).toBe(
      "🧾 **New account request #12** from **carter\\_\\*** — 750 iCloud HMEs with Target accounts and Pokémon Center sign-ups · **$700** (Max bundle)\n" +
        "Claim it on the site: <https://okie-aco.com/dashboard/services/abc>",
    );
  });

  it("tells the member who claimed it, what to pay and how", () => {
    const dm = claimedDm({
      kind: "SERVICES",
      number: 12,
      claimerName: "namimami",
      claimerId: "123456789012345678",
      totalCents: 93_750,
      paymentLine: "Venmo @nami",
      paymentNote: "F&F only",
      url: "https://okie-aco.com/dashboard/services/abc",
    });
    expect(dm).toContain("**namimami claimed your account request #12.**");
    expect(dm).toContain("**$937.50**");
    expect(dm).toContain("Pay namimami: Venmo @nami\n-# F&F only");
    expect(dm).toContain("DM <@123456789012345678> directly.");
  });

  it("points the member at their credentials when it's done", () => {
    expect(
      completedDm({ kind: "SERVICES", number: 3, delivered: "5 iCloud HMEs", claimerId: "1", url: "https://x/y" }),
    ).toBe(
      "**Your account request #3 is done** — 5 iCloud HMEs.\nGet your credentials here: <https://x/y>\nQuestions? DM <@1>.",
    );
  });

  it("gives the reason it was cancelled", () => {
    expect(
      cancelledDm({ kind: "SERVICES", number: 4, byName: "chess", byId: "2", reason: "duplicate of #3", url: "https://x" }),
    ).toContain("was cancelled** by chess: duplicate of #3");
  });
});

describe("deliveredSummary", () => {
  const nothing = { hmeDelivered: 0, targetDelivered: 0, pkcDone: false, emailCount: 0, bandaiLogins: 0, bandaiEmails: 0 };

  it("lists what was handed back", () => {
    expect(deliveredSummary({ ...nothing, hmeDelivered: 750, targetDelivered: 748, pkcDone: true, emailCount: 750 })).toBe(
      "750 iCloud HMEs, 748 Target accounts and Pokémon Center sign-ups for 750 emails",
    );
    expect(deliveredSummary({ ...nothing, pkcDone: true, emailCount: 1 })).toBe(
      "Pokémon Center sign-ups for 1 email",
    );
  });
});

describe("Premium Bandai requests", () => {
  it("are summed up as accounts", () => {
    expect(requestSummary({ kind: "BANDAI", emailSource: null, emailCount: 25, wantsTarget: false, wantsPkc: false })).toBe(
      "25 Premium Bandai accounts",
    );
    expect(
      requestSummary({ kind: "BANDAI", emailSource: null, emailCount: 1, wantsTarget: false, wantsPkc: false }, "your"),
    ).toBe("1 Premium Bandai account");
  });

  it("are DMed to peacemaker, with who asked, how many, the price and the note", () => {
    expect(
      bandaiRequestDm({
        number: 31,
        memberName: "juniper_tcg",
        memberId: "999900000000001601",
        count: 25,
        totalCents: 2_125,
        note: "Gundam drop\non Friday",
        url: "https://okie-aco.com/dashboard/services/abc",
      }),
    ).toBe(
      "🧾 **New Premium Bandai request #31** from **juniper\\_tcg** (<@999900000000001601>) — 25 accounts · **$21.25**\n" +
        "-# Their note: Gundam drop on Friday\n" +
        "Claim it on the site: <https://okie-aco.com/dashboard/services/abc>",
    );
  });

  it("are named as such in the member's DMs", () => {
    expect(
      claimedDm({
        kind: "BANDAI",
        number: 31,
        claimerName: "peacemaker",
        claimerId: "1",
        totalCents: 2_125,
        paymentLine: "Venmo @rook.sells",
        paymentNote: null,
        url: "https://x",
      }),
    ).toContain("**peacemaker claimed your Premium Bandai request #31.**");
    expect(releasedDm({ kind: "BANDAI", number: 31, claimerName: "peacemaker", url: "https://x" })).toContain(
      "You'll get another DM when it's claimed again.",
    );
    expect(
      completedDm({ kind: "BANDAI", number: 31, delivered: "25 Premium Bandai accounts", claimerId: "1", url: "https://x" }),
    ).toContain("**Your Premium Bandai request #31 is done** — 25 Premium Bandai accounts.");
  });

  it("hand back both logins for each account", () => {
    expect(
      deliveredSummary({
        hmeDelivered: 0,
        targetDelivered: 0,
        pkcDone: false,
        emailCount: 25,
        bandaiLogins: 25,
        bandaiEmails: 25,
      }),
    ).toBe("25 Premium Bandai accounts and 25 email accounts");
  });
});
