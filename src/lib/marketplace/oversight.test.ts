import { describe, expect, it } from "vitest";
import {
  confirmDelayMs,
  durationLabel,
  inState,
  isOverdue,
  median,
  orderDelayMs,
  sellerStats,
  type OverseenClaim,
} from "@/lib/marketplace/oversight";

const now = new Date("2026-12-04T18:00:00Z");
const hours = (n: number) => new Date(now.getTime() + n * 3_600_000);

const claim = (patch: Partial<OverseenClaim> = {}): OverseenClaim => ({
  status: "CLAIMED",
  feeCents: 2500,
  createdAt: hours(-10),
  buyerPaidAt: null,
  feePaidAt: null,
  orderedAt: null,
  sellerId: "chess",
  deadline: hours(5),
  ...patch,
});

describe("how quickly a seller orders", () => {
  it("counts from the buyer paying, or the seller confirming if that came first", () => {
    expect(orderDelayMs(claim({ buyerPaidAt: hours(-8), feePaidAt: hours(-6), orderedAt: hours(-5) }))).toBe(3 * 3_600_000);
    expect(orderDelayMs(claim({ buyerPaidAt: hours(-4), feePaidAt: hours(-6), orderedAt: hours(-5) }))).toBe(3_600_000);
  });

  it("counts from the claim when nobody marked it paid, never below zero, and not until it's ordered", () => {
    expect(orderDelayMs(claim({ orderedAt: hours(-7) }))).toBe(3 * 3_600_000);
    expect(orderDelayMs(claim({ buyerPaidAt: hours(-2), orderedAt: hours(-5) }))).toBe(0);
    expect(orderDelayMs(claim())).toBeNull();
  });

  it("times a fee's confirmation from the buyer marking it paid", () => {
    expect(confirmDelayMs(claim({ buyerPaidAt: hours(-8), feePaidAt: hours(-6) }))).toBe(2 * 3_600_000);
    expect(confirmDelayMs(claim({ feePaidAt: hours(-6) }))).toBeNull();
  });

  it("takes the middle of the times", () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("each seller's numbers", () => {
  it("counts waiting, past deadline, ordered and cancelled, the most overdue seller first", () => {
    const stats = sellerStats(
      [
        claim(),
        claim({ deadline: hours(-1) }),
        claim({ status: "SHIPPED", buyerPaidAt: hours(-9), feePaidAt: hours(-9), orderedAt: hours(-8) }),
        claim({ status: "DELIVERED", buyerPaidAt: hours(-9), feePaidAt: hours(-7), orderedAt: hours(-5) }),
        claim({ status: "CANCELLED", deadline: hours(-1) }),
        claim({ sellerId: "nami" }),
        claim({ sellerId: "nami" }),
        claim({ sellerId: "nami", status: "ORDERED", orderedAt: hours(-9) }),
      ],
      now,
    );
    expect(stats.map((row) => row.sellerId)).toEqual(["chess", "nami"]);
    expect(stats[0]).toEqual({
      sellerId: "chess",
      wins: 5,
      waiting: 1,
      overdue: 1,
      ordered: 2,
      cancelled: 1,
      // The two waiting have no fee confirmed; the cancelled one doesn't count.
      unconfirmedCents: 5000,
      medianOrderMs: 2.5 * 3_600_000,
      medianConfirmMs: 3_600_000,
    });
    expect(stats[1]).toMatchObject({ wins: 3, waiting: 2, overdue: 0, ordered: 1, medianOrderMs: 3_600_000, medianConfirmMs: null });
  });

  it("files a claim under the filter it belongs to", () => {
    const late = claim({ deadline: hours(-1) });
    expect(isOverdue(late, now)).toBe(true);
    expect(isOverdue(claim({ status: "ORDERED", deadline: hours(-1) }), now)).toBe(false);
    expect(inState(late, "open", now) && inState(late, "overdue", now)).toBe(true);
    expect(inState(claim(), "overdue", now)).toBe(false);
    expect(inState(claim({ status: "DELIVERED" }), "ordered", now)).toBe(true);
    expect(inState(claim({ status: "CANCELLED" }), "open", now)).toBe(false);
    expect(inState(claim({ status: "CANCELLED" }), "all", now)).toBe(true);
  });

  it("says a wait in the largest units that fit", () => {
    expect(durationLabel(20_000)).toBe("under a minute");
    expect(durationLabel(45 * 60_000)).toBe("45m");
    expect(durationLabel(3 * 3_600_000)).toBe("3h");
    expect(durationLabel(200 * 60_000)).toBe("3h 20m");
    expect(durationLabel(52 * 3_600_000)).toBe("2d 4h");
    expect(durationLabel(48 * 3_600_000)).toBe("2d");
  });
});
