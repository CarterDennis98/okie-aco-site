"use client";

import Link from "next/link";
import { useState } from "react";
import { ChargePanel, receivedLine, sentLine } from "@/components/billing/charge-panel";
import { IssueFee, type FeeSite } from "@/components/billing/issue-fee";
import { Chevron } from "@/components/ui/chevron";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { ShowMoreList } from "@/components/ui/show-more-list";
import {
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  LIST,
  LIST_HEAD,
  LIST_ROW,
  LIST_ROW_OFF,
  LIST_ROW_ON,
  SECTION_TITLE,
} from "@/components/ui/styles";
import { SearchFilter, SelectFilter } from "@/components/ui/url-filters";
import { useRun } from "@/components/ui/use-run";
import type { AdminChargePage, AdminChargeRow, ChargeFilter } from "@/db/queries/admin-charges";
import type { FeeRow } from "@/db/queries/fees";
import { confirmBillPaid } from "@/lib/billing/actions";
import { dropName } from "@/lib/format";
import { money } from "@/lib/money";

/**
 * The To confirm, Unpaid and Paid tabs. A payment is marked received from its row, for what the
 * member said they sent; opening the row is for any other amount, and for what was charged.
 *
 * Under it, what members owe for Services and Marketplace. Those are settled on their own pages
 * by whoever they're owed to, so each row goes there.
 */

const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(9rem,1.2fr)_minmax(13rem,1.6fr)_minmax(14rem,2fr)_minmax(5rem,.6fr)_8.5rem_1rem] lg:gap-x-6";
const HEAD = `hidden h-11 ${LIST_HEAD} ${COLUMNS}`;
const ROW = `${LIST_ROW} min-h-[4.5rem] py-2 lg:min-h-13 lg:py-1 ${COLUMNS}`;

const NONE: Record<ChargeFilter, string> = {
  claimed: "No payments to confirm",
  unpaid: "No unpaid charges",
  paid: "No paid charges yet",
};

export function ChargesView({
  tabs,
  filter,
  charges,
  more,
  fees,
  payees,
  payee,
  drops,
  filtered,
  feeSites,
}: {
  tabs: PageTab[];
  filter: ChargeFilter;
  charges: AdminChargePage;
  /** Where the next rows are, when there are any. */
  more: string | null;
  /** Services and Marketplace fees under the same filters. */
  fees: FeeRow[];
  /** Everyone charges are owed to, named as the viewer reads them. Empty for a runner. */
  payees: { id: string; name: string; you: boolean }[];
  /** The one the list is narrowed to. */
  payee: string | null;
  drops: string[];
  filtered: boolean;
  /** Retailers the viewer can issue a fee on. */
  feeSites: FeeSite[];
}) {
  const [panel, setPanel] = useState<"issue" | string | null>(null);
  // The retailer and date of the last fee, for the next member from the same drop.
  const [issued, setIssued] = useState<{ siteKey: string; date: string; message: string } | null>(
    null,
  );
  const close = () => setPanel(null);
  const opened = charges.rows.find((row) => row.id === panel);

  // Said only in the list that mixes them, and only of somebody else's money.
  const owedTo = (row: AdminChargeRow) =>
    payee === null ? (payees.find((p) => p.id === row.payeeId && !p.you)?.name ?? null) : null;
  // In that same list, each fee says who it's owed to. In any other, it's one person.
  const showsPayee = payee === null && payees.length > 0;

  const issue = feeSites.length > 0 && (
    <button
      type="button"
      onClick={() => setPanel("issue")}
      className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-10`}
    >
      Issue a fee
    </button>
  );
  const everything = [
    { value: "", label: "All drops" },
    ...drops.map((drop) => ({ value: drop, label: dropName(drop) })),
  ];

  return (
    <>
      <PageTabs title="Charges" tabs={tabs} action={issue} />
      {issue && <div className="mt-5 sm:hidden">{issue}</div>}
      {issued && (
        <p role="status" className="mt-5 text-sm">
          {issued.message}
        </p>
      )}

      {(drops.length > 0 || filtered) && (
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <SearchFilter label="Search members" className="sm:w-64" />
          <SelectFilter name="drop" label="Drop" options={everything} />
          {payees.length > 1 && (
            <SelectFilter
              name="payee"
              label="Owed to"
              options={[
                { value: "", label: "Owed to all" },
                ...payees.map((p) => ({ value: p.id, label: `Owed to ${p.name}` })),
              ]}
            />
          )}
          {filter === "unpaid" && charges.total > 0 && (
            <p className="w-full text-sm text-white tabular-nums sm:ml-auto sm:w-auto">
              {money(charges.owedCents)} owed
            </p>
          )}
        </div>
      )}

      {charges.rows.length === 0 ? (
        <p
          role="status"
          className={
            filtered
              ? "py-14 text-center text-sm text-[var(--color-muted)]"
              : "py-20 text-center text-xl font-bold tracking-tight text-white"
          }
        >
          {filtered ? "No charges match" : NONE[filter]}
        </p>
      ) : (
        <section>
          <div className={LIST}>
            <div aria-hidden className={HEAD}>
              <span>Member</span>
              <span>Charge</span>
              <span>{filter === "paid" ? "Received" : "Sent"}</span>
              <span className="text-right">Amount</span>
            </div>
            <ul>
              {charges.rows.map((row) => (
                <Row
                  key={row.id}
                  row={row}
                  owedTo={owedTo(row)}
                  on={row.id === panel}
                  onOpen={() => setPanel(row.id)}
                />
              ))}
            </ul>
          </div>
          {more && (
            <Link
              href={more}
              replace
              scroll={false}
              className={`${BUTTON_OUTLINE_SM} mt-3 inline-flex min-h-11 items-center sm:min-h-9`}
            >
              Show more
            </Link>
          )}
        </section>
      )}

      {fees.length > 0 && (
        <section className="mt-10">
          <h2 className={`${SECTION_TITLE} min-h-11`}>Services and Marketplace</h2>
          <ShowMoreList
            head={
              <div aria-hidden className={HEAD}>
                <span>Member</span>
                <span>Charge</span>
                <span>{showsPayee && "Owed to"}</span>
                <span className="text-right">Amount</span>
              </div>
            }
            first={10}
            step={20}
            label="Show more"
            rows={fees.map((fee) => (
              <li key={`${fee.kind}-${fee.id}`} className={`${ROW} ${LIST_ROW_OFF}`}>
                <div className="min-w-0 flex-1">
                  <Link
                    href={fee.href}
                    className="font-semibold break-words text-white after:absolute after:inset-0"
                  >
                    {fee.memberName}
                  </Link>
                  <p className="text-xs break-words text-[var(--color-muted)] lg:hidden">
                    {fee.title}
                    {showsPayee && `, owed to ${fee.payeeName}`}
                  </p>
                </div>
                <span className="hidden min-w-0 break-words lg:block">{fee.title}</span>
                <span className="hidden min-w-0 break-words lg:block">
                  {showsPayee && fee.payeeName}
                </span>
                <span className="text-right tabular-nums">
                  {money(fee.status === "paid" ? fee.totalCents : fee.owedCents)}
                </span>
                <Chevron className="text-[var(--color-muted)] lg:col-start-6" />
              </li>
            ))}
          />
        </section>
      )}

      {panel === "issue" && (
        <IssueFee
          sites={feeSites}
          last={issued}
          onIssued={(fee) => {
            setIssued(fee);
            close();
          }}
          onClose={close}
        />
      )}
      {opened && (
        <ChargePanel key={opened.id} charge={opened} owedTo={owedTo(opened)} onClose={close} />
      )}
    </>
  );
}

function Row({
  row,
  owedTo,
  on,
  onOpen,
}: {
  row: AdminChargeRow;
  owedTo: string | null;
  on: boolean;
  onOpen: () => void;
}) {
  const { pending, message, run } = useRun();
  const left = row.totalCents - row.paidCents;
  // What the button records: what they said they sent, when it was less than all of it.
  const cents = row.paidAt ? row.totalCents : Math.min(row.paidClaimedCents ?? left, left);
  const when = row.paidAt ? receivedLine(row) : sentLine(row);
  const receive = () => {
    const form = new FormData();
    form.set("billId", row.id);
    form.set("amount", (cents / 100).toFixed(2));
    run(() => confirmBillPaid(form));
  };
  const problem = message && <span className="text-[var(--color-warn)]">{message.text}</span>;

  return (
    <li className={`${ROW} ${on ? LIST_ROW_ON : LIST_ROW_OFF}`}>
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpen}
          className="text-left font-semibold break-words text-white after:absolute after:inset-0"
        >
          {row.displayName}
        </button>
        <p className="text-xs break-words text-[var(--color-muted)] lg:hidden">
          {problem ?? (
            <>
              {dropName(row.dropLabel)}
              {owedTo && `, owed to ${owedTo}`}
              {when && (
                <span className="block">
                  {row.paidAt ? "Received" : "Sent"} {when}
                </span>
              )}
            </>
          )}
        </p>
      </div>
      <span className="hidden min-w-0 break-words lg:block">
        {dropName(row.dropLabel)}
        {owedTo && (
          <span className="block text-xs text-[var(--color-muted)]">Owed to {owedTo}</span>
        )}
      </span>
      <span className="hidden min-w-0 break-words lg:block">{problem ?? when}</span>
      <span className="text-right tabular-nums">
        {money(cents)}
        {cents < row.totalCents && (
          <span className="block text-xs text-[var(--color-muted)]">
            of {money(row.totalCents)}
          </span>
        )}
      </span>
      {!row.paidAt && (
        // Above the row's own button.
        <div className="relative z-10 lg:text-right">
          <button
            type="button"
            disabled={pending}
            onClick={receive}
            className={`${BUTTON_OUTLINE_SM} min-h-11 whitespace-nowrap sm:min-h-9`}
          >
            {pending ? "Saving…" : "Mark received"}
          </button>
        </div>
      )}
      <Chevron className="hidden text-[var(--color-muted)] sm:block lg:col-start-6" />
    </li>
  );
}
