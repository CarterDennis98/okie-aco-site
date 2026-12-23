"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Chevron } from "@/components/ui/chevron";
import { PanelFacts } from "@/components/ui/facts";
import { Field, SelectField } from "@/components/ui/field";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { PanelForm, SidePanel } from "@/components/ui/side-panel";
import {
  BUTTON_PRIMARY,
  LIST,
  LIST_HEAD,
  LIST_ROW,
  LIST_ROW_OFF,
  LIST_ROW_ON,
  TILE,
  TILE_OFF,
  TILE_ON,
} from "@/components/ui/styles";
import { OFFLINE } from "@/components/ui/use-run";
import type { AcoCreditHolder, CreditMemberOption } from "@/db/queries/aco-credit";
import {
  balanceAfter,
  CREDIT_NOTE_LIMIT,
  parseCreditAmount,
  type CreditMode,
} from "@/lib/billing/aco-credit";
import { changeAcoCredit } from "@/lib/billing/credit-actions";
import { person, shortDate } from "@/lib/format";
import { money } from "@/lib/money";

/**
 * The ACO credit tab: who holds some, and giving or taking it back. The operator's only -- it
 * comes off the operator's own fees, on the member's next bill.
 */

const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(9rem,1fr)_minmax(16rem,3fr)_minmax(6rem,.6fr)_1rem] lg:gap-x-6";

/** "Gave $25 on Dec 19, “Referral bonus”". */
function lastChange({ last }: AcoCreditHolder): string {
  if (!last) return "";
  const what = `${last.amountCents > 0 ? "Gave" : "Took back"} ${money(Math.abs(last.amountCents))} on ${shortDate(last.at)}`;
  return last.note ? `${what}, “${last.note}”` : what;
}

export function CreditView({
  tabs,
  holders,
  members,
}: {
  tabs: PageTab[];
  holders: AcoCreditHolder[];
  /** Everyone who can be given some. */
  members: CreditMemberOption[];
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<"give" | AcoCreditHolder | null>(null);
  const close = () => setPanel(null);
  const saved = () => {
    close();
    router.refresh();
  };
  const give = (
    <button
      type="button"
      onClick={() => setPanel("give")}
      className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-10`}
    >
      Give credit
    </button>
  );

  return (
    <>
      <PageTabs title="Charges" tabs={tabs} action={give} />
      <div className="mt-5 sm:hidden">{give}</div>

      {holders.length === 0 ? (
        <p className="py-20 text-center text-xl font-bold tracking-tight text-white">
          Nobody has ACO credit
        </p>
      ) : (
        <section className="mt-2">
          <div className={LIST}>
            <div aria-hidden className={`hidden h-11 ${LIST_HEAD} ${COLUMNS}`}>
              <span>Member</span>
              <span>Last change</span>
              <span className="text-right">Credit</span>
            </div>
            <ul>
              {holders.map((holder) => (
                <li
                  key={holder.memberId}
                  className={`${LIST_ROW} ${panel === holder ? LIST_ROW_ON : LIST_ROW_OFF} min-h-[4.5rem] py-2 lg:min-h-13 lg:py-1 ${COLUMNS}`}
                >
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setPanel(holder)}
                      className="text-left font-semibold break-words text-white after:absolute after:inset-0"
                    >
                      {holder.name}
                    </button>
                    <p className="text-xs break-words text-[var(--color-muted)] lg:hidden">
                      {lastChange(holder)}
                    </p>
                  </div>
                  <span className="hidden min-w-0 break-words lg:block">{lastChange(holder)}</span>
                  {/* Below zero can't come from here, so one that is needs looking into. */}
                  <span
                    className={`text-right tabular-nums ${holder.balanceCents < 0 ? "text-[var(--color-warn)]" : ""}`}
                  >
                    {money(holder.balanceCents)}
                  </span>
                  <Chevron className="text-[var(--color-muted)]" />
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {panel && (
        <SidePanel title={panel === "give" ? "Give credit" : panel.name} onClose={close}>
          <CreditForm
            holder={panel === "give" ? null : panel}
            members={members}
            onDone={saved}
            onCancel={close}
          />
        </SidePanel>
      )}
    </>
  );
}

const MODES: { value: CreditMode; label: string }[] = [
  { value: "give", label: "Give" },
  { value: "take", label: "Take back" },
];

/**
 * The balance it would leave is worked out as the amount is typed, and the button says what it
 * will do. The action refuses if the balance has moved since: a billing run can spend it.
 */
function CreditForm({
  holder,
  members,
  onDone,
  onCancel,
}: {
  /** Whose row was opened. Null to pick anyone. */
  holder: AcoCreditHolder | null;
  members: CreditMemberOption[];
  onDone: () => void;
  onCancel: () => void;
}) {
  // One per change, so a double press or a retried request is one row in the ledger.
  const [key] = useState(() => crypto.randomUUID());
  const [mode, setMode] = useState<CreditMode>("give");
  const [memberId, setMemberId] = useState(holder?.memberId ?? "");
  const [amount, setAmount] = useState("");

  const member = members.find((m) => m.id === memberId);
  const balance = holder?.balanceCents ?? member?.balanceCents ?? 0;
  const parsed = parseCreditAmount(amount);
  const after = parsed.ok ? balanceAfter(balance, mode, parsed.cents) : null;
  const verb = mode === "give" ? "Give" : "Take back";

  return (
    <PanelForm
      action={(form) => {
        form.set("key", key);
        form.set("mode", mode);
        form.set("memberId", memberId);
        form.set("reviewedBalance", String(balance));
        return changeAcoCredit(form).catch(() => OFFLINE);
      }}
      onDone={onDone}
      submit={parsed.ok ? `${verb} ${money(parsed.cents)}` : `${verb} credit`}
      onCancel={onCancel}
    >
      {holder ? (
        balance > 0 && (
          <fieldset className="mb-7">
            <legend className="sr-only">Give or take back</legend>
            <div className="grid grid-cols-2 gap-2">
              {MODES.map(({ value, label }) => (
                <label
                  key={value}
                  className={`${TILE} relative cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--color-focus)] ${value === mode ? TILE_ON : TILE_OFF}`}
                >
                  <input
                    type="radio"
                    name="give-or-take"
                    checked={value === mode}
                    onChange={() => setMode(value)}
                    className="absolute size-0 opacity-0"
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
        )
      ) : (
        <SelectField
          label="Member"
          value={memberId}
          onChange={(event) => setMemberId(event.currentTarget.value)}
          className="mb-3"
          required
        >
          <option value="">Pick a member</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {person(m.name, m.username)}
            </option>
          ))}
        </SelectField>
      )}
      <div className="flex flex-col gap-3">
        <Field
          name="amount"
          label="Amount"
          inputMode="decimal"
          value={amount}
          onChange={(event) => setAmount(event.currentTarget.value)}
          problem={after && !after.ok ? after.error : undefined}
          maxLength={12}
          required
        />
        <Field
          name="note"
          label="Reason they’ll see (optional)"
          placeholder={mode === "give" ? "Referral bonus" : "Given by mistake"}
          maxLength={CREDIT_NOTE_LIMIT}
        />
      </div>
      {memberId && (
        <div className="mt-7">
          <PanelFacts
            facts={{
              "Credit now": money(balance),
              "Credit after": money(after?.ok ? after.cents : balance),
            }}
          />
        </div>
      )}
    </PanelForm>
  );
}
