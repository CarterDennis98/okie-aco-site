import { BUTTON_PRIMARY } from "@/components/ui/styles";
import type { Balance as BalanceData } from "@/lib/billing/balance";
import { money } from "@/lib/money";

const PAYMENT_URL = process.env.DISCORD_PAYMENT_URL ?? null;

/** What the member owes, and how to pay it: the one thing this page is opened for. */
export function Balance({
  balance,
  credit,
}: {
  balance: BalanceData;
  credit: { balanceCents: number; lastNote: string | null };
}) {
  // One person to pay, and it's all of it: the amount is already the page's heading.
  const split = balance.owedCents !== balance.operatorCents;

  return (
    <section>
      <div className="flex flex-wrap items-end gap-x-10 gap-y-5">
        <h1 className="font-bold text-white">
          <span className="block text-base font-medium text-[var(--color-muted)]">You owe</span>
          <span className="block text-6xl tracking-tight sm:text-7xl">
            {money(balance.owedCents)}
          </span>
        </h1>

        {balance.operatorCents > 0 && PAYMENT_URL && (
          <a
            href={PAYMENT_URL}
            // A new tab, at a member's request: it opens Discord, and replacing the dashboard
            // lost them the amount they were about to pay.
            target="_blank"
            rel="noopener noreferrer"
            className={`${BUTTON_PRIMARY} mb-1.5 inline-flex min-h-11 items-center`}
          >
            {split ? `Pay Okie ACO ${money(balance.operatorCents)} in Discord` : "Pay in Discord"}
          </a>
        )}

        {balance.runners.map((runner) => (
          <p key={runner.id} className="mb-1.5 text-sm">
            <span className="block font-semibold text-white">
              Pay {runner.name} {money(runner.cents)}
            </span>
            <span className="block select-text text-[var(--color-muted)]">{runner.howToPay}</span>
          </p>
        ))}
      </div>

      {credit.balanceCents > 0 && (
        <p className="mt-4 text-sm" title={credit.lastNote ?? undefined}>
          <span className="font-semibold text-[var(--color-good)]">
            {money(credit.balanceCents)} ACO credit
          </span>{" "}
          will come off your next Okie ACO fees.
        </p>
      )}
    </section>
  );
}
