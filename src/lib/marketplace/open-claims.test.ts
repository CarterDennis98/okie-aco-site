import { describe, expect, it } from "vitest";
import { openClaims } from "@/lib/marketplace/open-claims";

const NOW = new Date("2026-12-15T18:00:00Z");
const HOUR = 3_600_000;
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

type Win = Parameters<typeof openClaims>[0][number];

function win(
  batchId: string,
  patch: Partial<Omit<Win, "listing">> & { listing?: Partial<Win["listing"]> } = {},
): Win {
  const { listing, ...rest } = patch;
  return {
    batchId,
    buyerId: `${batchId}-buyer`,
    feePaidAt: at(-1),
    buyerPaidAt: null,
    cardErasedAt: null,
    buyer: { username: `${batchId}_user`, globalName: null },
    listing: {
      siteKey: "target",
      name: "ETB",
      setName: "30th Celebration",
      qty: 2,
      deadline: at(24),
      ...listing,
    },
    ...rest,
  };
}

describe("a seller's open claims", () => {
  it("is a row per purchase, counting its wins and the profiles an export of it holds", () => {
    const [claim] = openClaims(
      [win("a"), win("a", { cardErasedAt: at(-2) }), win("a", { feePaidAt: null })],
      NOW,
    );
    expect(claim).toMatchObject({
      batchId: "a",
      buyerId: "a-buyer",
      buyerName: "a_user",
      product: "30th Celebration ETB",
      qty: 2,
      wins: 3,
      profiles: 2,
      fee: "unpaid",
    });
  });

  it("shows the name a buyer goes by, and keeps the username their profiles are named after", () => {
    const [claim] = openClaims(
      [win("a", { buyer: { username: "jd_4821", globalName: "King" } })],
      NOW,
    );
    expect(claim).toMatchObject({ buyerName: "King", buyerUsername: "jd_4821" });
  });

  it("reads a fee as sent only once every unpaid win was marked paid", () => {
    const fee = (...wins: Win[]) => openClaims(wins, NOW)[0].fee;
    expect(fee(win("a"), win("a"))).toBe("paid");
    expect(fee(win("a", { feePaidAt: null, buyerPaidAt: at(-1) }))).toBe("sent");
    expect(fee(win("a"), win("a", { feePaidAt: null, buyerPaidAt: at(-1) }))).toBe("sent");
    expect(
      fee(
        win("a", { feePaidAt: null, buyerPaidAt: at(-1) }),
        win("a", { feePaidAt: null, buyerPaidAt: null }),
      ),
    ).toBe("unpaid");
  });

  it("starts with the paid ones ticked, never one past its deadline or without a card", () => {
    const ready = Object.fromEntries(
      openClaims(
        [
          win("paid"),
          win("sent", { feePaidAt: null, buyerPaidAt: at(-1) }),
          win("unpaid", { feePaidAt: null }),
          win("late", { listing: { deadline: at(-1) } }),
          win("erased", { cardErasedAt: at(-1) }),
        ],
        NOW,
      ).map((claim) => [claim.batchId, claim.ready]),
    );
    expect(ready).toEqual({ paid: true, sent: false, unpaid: false, late: false, erased: false });
  });

  it("puts the soonest deadline first, then the passed ones, then those with no card", () => {
    const order = openClaims(
      [
        win("erased", { cardErasedAt: at(-1), listing: { deadline: at(1) } }),
        win("long-passed", { listing: { deadline: at(-90) } }),
        win("later", { listing: { deadline: at(48) } }),
        win("just-passed", { listing: { deadline: at(-1) } }),
        win("soon", { listing: { deadline: at(2) } }),
        win("also-soon", { listing: { deadline: at(2) } }),
      ],
      NOW,
    ).map((claim) => claim.batchId);
    expect(order).toEqual(["soon", "also-soon", "later", "just-passed", "long-passed", "erased"]);
  });
});
