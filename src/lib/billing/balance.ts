import type { FeeRow } from "@/db/queries/fees";
import type { MemberChargeDetail, MemberChargeSummary } from "@/db/queries/member";
import { paidWith } from "@/lib/billing/methods";
import { otherPayee, payHint } from "@/lib/billing/payees";
import { dropName, namesItsDate, shortDate } from "@/lib/format";
import { money } from "@/lib/money";

/**
 * What a member owes, who to pay, and their charges as the dashboard lists them. Pure.
 *
 * Two different sums, and the difference matters:
 *
 *   OWED     what hasn't been confirmed as received, marked sent or not.
 *   TO SEND  owed, less what they've already marked sent. The pay button names this one: a
 *            button asking for money that's on its way would get it sent twice.
 */

type Bill = Pick<
  MemberChargeSummary,
  "totalCents" | "paidCents" | "paidAt" | "paidClaimedAt" | "paidClaimedCents"
>;

/** What's left on a charge. Zero once it's settled. */
export function leftCents(charge: Bill): number {
  return charge.paidAt ? 0 : Math.max(0, charge.totalCents - charge.paidCents);
}

/** Of what's left, how much they've marked sent. A claim with no amount is for all of it. */
export function sentCents(charge: Bill): number {
  if (!charge.paidClaimedAt) return 0;
  const left = leftCents(charge);
  return Math.min(left, charge.paidClaimedCents ?? left);
}

export type Balance = {
  owedCents: number;
  /** To send to the operator, through the Discord payment channel. */
  operatorCents: number;
  /**
   * To send to a runner who bills for a retailer (payees.ts), and how. Not sellers: each of
   * their fees is paid, and marked sent, on its own claim.
   */
  runners: { id: string; name: string; cents: number; howToPay: string }[];
};

export function balanceOf(
  charges: readonly MemberChargeSummary[],
  fees: readonly Pick<FeeRow, "owedCents">[],
): Balance {
  let operatorCents = 0;
  const runners = new Map<string, Balance["runners"][number]>();
  for (const charge of charges) {
    const cents = leftCents(charge) - sentCents(charge);
    if (cents === 0) continue;
    const payee = otherPayee(charge.payeeId);
    if (!payee) {
      operatorCents += cents;
      continue;
    }
    const entry = runners.get(payee.id) ?? {
      id: payee.id,
      name: payee.name,
      cents: 0,
      howToPay: payHint(payee),
    };
    entry.cents += cents;
    runners.set(payee.id, entry);
  }
  return {
    owedCents:
      charges.reduce((sum, charge) => sum + leftCents(charge), 0) +
      fees.reduce((sum, fee) => sum + fee.owedCents, 0),
    operatorCents,
    runners: [...runners.values()].sort((a, b) => b.cents - a.cents),
  };
}

export type ChargeRow = {
  key: string;
  href: string;
  title: string;
  site: string | null;
  date: Date;
  /** The title already says when: a drop is named by its date. */
  titleHasDate: boolean;
  /** "Pay chess", "Sent to chess, not confirmed", "Paid to chess". */
  status: string;
  /** When it has to be paid by. Only on one still to send. */
  dueAt: Date | null;
  /** What's left, or the whole charge once it's paid. */
  cents: number;
  paid: boolean;
};

/** Who a charge is paid to, as the member knows them. */
export function payeeName(payeeId: string): string {
  return otherPayee(payeeId)?.name ?? "Okie ACO";
}

/** A settled charge: who was paid, or that credit covered it and nobody had to be. */
export function paidStatus(
  charge: Pick<MemberChargeSummary, "payeeId" | "creditCents" | "totalCents">,
): string {
  return charge.creditCents > 0 && charge.totalCents === 0
    ? "Covered by ACO credit"
    : `Paid to ${payeeName(charge.payeeId)}`;
}

function chargeStatus(charge: MemberChargeSummary): string {
  if (charge.paidAt) return paidStatus(charge);
  const to = payeeName(charge.payeeId);
  const sent = sentCents(charge);
  if (sent === 0) return `Pay ${to}`;
  return sent < leftCents(charge)
    ? `${money(sent)} sent to ${to}, not confirmed`
    : `Sent to ${to}, not confirmed`;
}

const FEE_STATUS = {
  unpaid: (to: string) => `Pay ${to}`,
  sent: (to: string) => `Sent to ${to}, not confirmed`,
  paid: (to: string) => `Paid to ${to}`,
};

/** Every charge, the drops' and the fees' together: unpaid first, newest first in each half. */
export function chargeRows(
  charges: readonly MemberChargeSummary[],
  fees: readonly FeeRow[],
): ChargeRow[] {
  const rows: ChargeRow[] = [
    ...charges.map((charge) => ({
      key: charge.id,
      href: `/dashboard/charges/${charge.id}`,
      title: dropName(charge.dropLabel),
      site: charge.site,
      date: charge.windowStart,
      titleHasDate: namesItsDate(charge.dropLabel),
      status: chargeStatus(charge),
      dueAt: null,
      cents: charge.paidAt ? charge.totalCents : leftCents(charge),
      paid: charge.paidAt !== null,
    })),
    ...fees.map((fee) => ({
      key: `${fee.kind}-${fee.id}`,
      href: fee.href,
      title: fee.title,
      site: fee.site,
      date: fee.date,
      titleHasDate: false,
      status: FEE_STATUS[fee.status](fee.payeeName),
      dueAt: fee.status === "unpaid" ? fee.dueAt : null,
      cents: fee.status === "paid" ? fee.totalCents : fee.owedCents,
      paid: fee.status === "paid",
    })),
  ];
  return rows.sort(
    (a, b) => Number(a.paid) - Number(b.paid) || b.date.getTime() - a.date.getTime(),
  );
}

export type SumRow = {
  key: string;
  label: string;
  /** Below zero for what comes off. */
  cents: number;
  /** What it all comes to: the total, or what's left once something's been paid. */
  strong: boolean;
};

/**
 * What a charge's products come to, under them: what came off, the total, each payment, and
 * what's left. Nothing for one product with nothing off it and nothing paid: its own amount
 * is the total.
 */
export function chargeSum(
  charge: Pick<
    MemberChargeDetail,
    "discountCents" | "creditCents" | "totalCents" | "paidCents" | "paidAt" | "lines" | "payments"
  >,
  now: Date = new Date(),
): SumRow[] {
  const { discountCents, creditCents, totalCents, lines, payments } = charge;
  if (lines.length === 1 && lines[0].subtotalCents === totalCents && payments.length === 0) {
    return [];
  }

  const rows: SumRow[] = [];
  const add = (key: string, label: string, cents: number, strong = false) =>
    rows.push({ key, label, cents, strong });
  // Just "Discount" -- naming the OG role or its rate would leak what the perk is to anyone who
  // screenshots a bill. The figure is still shown, because it is what they were actually charged.
  if (discountCents > 0) add("discount", "Discount", -discountCents);
  if (creditCents > 0) add("credit", "ACO credit", -creditCents);

  const left = leftCents({ ...charge, paidClaimedAt: null, paidClaimedCents: null });
  const partPaid = payments.length > 0 && left > 0;
  add("total", "Total", totalCents, !partPaid);
  for (const { id, amountCents, method, recordedAt } of payments) {
    const day = shortDate(recordedAt, now);
    add(
      id,
      // A reversal is a payment below zero: recorded by mistake, then taken back.
      amountCents < 0 ? `Payment taken back ${day}` : `Paid ${day}${paidWith(method)}`,
      -amountCents,
    );
  }
  if (partPaid) add("left", "Left to pay", left, true);
  return rows;
}
