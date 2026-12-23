import { describe, expect, it } from "vitest";
import type { FeeRow } from "@/db/queries/fees";
import type { MemberChargeDetail, MemberChargeSummary } from "@/db/queries/member";
import { balanceOf, chargeRows, chargeSum } from "@/lib/billing/balance";

const OPERATOR = "999900000000007001";
const CHESS = "397045810996576266";
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 18));

function charge(id: string, over: Partial<MemberChargeSummary> = {}): MemberChargeSummary {
  return {
    id,
    payeeId: OPERATOR,
    dropLabel: `Drop ${id}`,
    site: "target",
    windowStart: day(10),
    creditCents: 0,
    totalCents: 3000,
    paidCents: 0,
    paidAt: null,
    paidClaimedAt: null,
    paidClaimedCents: null,
    ...over,
  };
}

function fee(id: string, over: Partial<FeeRow> = {}): FeeRow {
  return {
    kind: "marketplace",
    id,
    href: `/dashboard/marketplace/claims/${id}`,
    title: "ETB",
    site: "pokemon-center",
    memberId: "1",
    memberName: "Member",
    memberUsername: "member",
    payeeId: "2",
    payeeName: "Marlowe",
    totalCents: 2400,
    owedCents: 2400,
    status: "unpaid",
    date: day(12),
    dueAt: day(24),
    ...over,
  };
}

describe("balanceOf", () => {
  it("owes nothing with no charges, or only paid ones", () => {
    const settled = charge("a", { paidAt: day(11), paidCents: 3000 });
    expect(balanceOf([settled], [fee("f", { status: "paid", owedCents: 0 })])).toEqual({
      owedCents: 0,
      operatorCents: 0,
      runners: [],
    });
  });

  it("adds everything owed, and splits what to send by who it goes to", () => {
    const balance = balanceOf(
      [charge("a"), charge("b", { payeeId: CHESS }), charge("c", { payeeId: CHESS })],
      [fee("f")],
    );
    expect(balance.owedCents).toBe(3000 * 3 + 2400);
    expect(balance.operatorCents).toBe(3000);
    expect(balance.runners).toEqual([
      { id: CHESS, name: "chess", cents: 6000, howToPay: expect.stringContaining("Venmo") },
    ]);
  });

  it("still owes what's marked sent, but doesn't ask for it again", () => {
    const balance = balanceOf(
      [
        charge("a", { paidClaimedAt: day(11) }),
        charge("b", { payeeId: CHESS, paidClaimedAt: day(11) }),
      ],
      [],
    );
    expect(balance).toEqual({ owedCents: 6000, operatorCents: 0, runners: [] });
  });

  it("asks for the rest when part was marked sent, or part was received", () => {
    const sent = charge("a", { paidClaimedAt: day(11), paidClaimedCents: 1000 });
    expect(balanceOf([sent], [])).toMatchObject({ owedCents: 3000, operatorCents: 2000 });
    const received = charge("b", { paidCents: 500 });
    expect(balanceOf([received], [])).toMatchObject({ owedCents: 2500, operatorCents: 2500 });
  });

  it("never asks for less than nothing on an overpaid or over-claimed charge", () => {
    const over = charge("a", { paidCents: 4000 });
    const claimed = charge("b", { paidClaimedAt: day(11), paidClaimedCents: 9000 });
    expect(balanceOf([over, claimed], [])).toMatchObject({ owedCents: 3000, operatorCents: 0 });
  });
});

describe("chargeRows", () => {
  it("lists unpaid first, newest first, drops and fees together", () => {
    const rows = chargeRows(
      [
        charge("paid-new", { paidAt: day(20), windowStart: day(20) }),
        charge("unpaid-old", { windowStart: day(1) }),
        charge("unpaid-new", { windowStart: day(18) }),
      ],
      [fee("mid"), fee("fee-paid", { status: "paid", owedCents: 0, date: day(2) })],
    );
    expect(rows.map((row) => row.key)).toEqual([
      "unpaid-new",
      "marketplace-mid",
      "unpaid-old",
      "paid-new",
      "marketplace-fee-paid",
    ]);
  });

  it("says who to pay, what's sent, and what's paid", () => {
    const status = (over: Partial<MemberChargeSummary>) =>
      chargeRows([charge("a", over)], [])[0].status;
    expect(status({})).toBe("Pay Okie ACO");
    expect(status({ payeeId: CHESS })).toBe("Pay chess");
    expect(status({ paidClaimedAt: day(11) })).toBe("Sent to Okie ACO, not confirmed");
    expect(status({ paidClaimedAt: day(11), paidClaimedCents: 1000 })).toBe(
      "$10 sent to Okie ACO, not confirmed",
    );
    expect(status({ paidAt: day(11) })).toBe("Paid to Okie ACO");
    expect(status({ paidAt: day(11), totalCents: 0, creditCents: 3000 })).toBe(
      "Covered by ACO credit",
    );
  });

  it("shows what's left until it's paid, then the whole charge", () => {
    const cents = (over: Partial<MemberChargeSummary>) =>
      chargeRows([charge("a", over)], [])[0].cents;
    expect(cents({ paidCents: 1000 })).toBe(2000);
    expect(cents({ paidCents: 3000, paidAt: day(11) })).toBe(3000);
  });

  it("leaves the date to the title when a drop is named by it", () => {
    const [dated, named] = chargeRows(
      [charge("a", { dropLabel: "12/18/2026" }), charge("b", { windowStart: day(1) })],
      [],
    );
    expect(dated.titleHasDate).toBe(true);
    expect(named.titleHasDate).toBe(false);
  });

  it("gives a due date only to a fee still to send", () => {
    const due = (status: FeeRow["status"]) => chargeRows([], [fee("f", { status })])[0].dueAt;
    expect(due("unpaid")).toEqual(day(24));
    expect(due("sent")).toBeNull();
    expect(due("paid")).toBeNull();
  });
});

describe("chargeSum", () => {
  type Sum = Parameters<typeof chargeSum>[0];
  const line = (id: string, subtotalCents: number): MemberChargeDetail["lines"][number] => ({
    id,
    label: id,
    qty: 1,
    feeCents: subtotalCents,
    subtotalCents,
    imageUrl: null,
  });
  const paid = (n: number, amountCents: number, method: string | null = "venmo") => ({
    id: `p${n}`,
    amountCents,
    method,
    recordedAt: day(n),
  });
  /** Its rows as a member reads them, with the big one marked. */
  const sum = (over: Partial<Sum>) =>
    chargeSum(
      {
        discountCents: 0,
        creditCents: 0,
        totalCents: 5000,
        paidCents: 0,
        paidAt: null,
        lines: [line("a", 3000), line("b", 2000)],
        payments: [],
        ...over,
      },
      day(22),
    ).map((row) => `${row.label} ${row.cents / 100}${row.strong ? " *" : ""}`);

  it("is only the total with nothing off and nothing paid", () => {
    expect(sum({})).toEqual(["Total 50 *"]);
  });

  it("is left out for one product, whose own amount is the total", () => {
    expect(sum({ lines: [line("a", 5000)] })).toEqual([]);
    expect(sum({ lines: [line("a", 6000)], discountCents: 1000 })).toEqual([
      "Discount -10",
      "Total 50 *",
    ]);
  });

  it("takes off the discount, then the credit", () => {
    expect(sum({ discountCents: 1400, creditCents: 600, totalCents: 3000 })).toEqual([
      "Discount -14",
      "ACO credit -6",
      "Total 30 *",
    ]);
  });

  it("ends on what's left once part of it is paid", () => {
    expect(sum({ paidCents: 2000, payments: [paid(20, 2000)] })).toEqual([
      "Total 50",
      "Paid Dec 20 with Venmo -20",
      "Left to pay 30 *",
    ]);
  });

  it("ends on the payments once all of it is", () => {
    expect(
      sum({ paidCents: 5000, paidAt: day(21), payments: [paid(20, 2000), paid(21, 3000, null)] }),
    ).toEqual(["Total 50 *", "Paid Dec 20 with Venmo -20", "Paid Dec 21 -30"]);
  });

  it("shows a payment recorded by mistake, and that it was taken back", () => {
    expect(sum({ payments: [paid(20, 5000), paid(21, -5000, "reversal")] })).toEqual([
      "Total 50",
      "Paid Dec 20 with Venmo -50",
      "Payment taken back Dec 21 50",
      "Left to pay 50 *",
    ]);
  });
});
