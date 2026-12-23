"use client";

import { useState } from "react";
import { ClaimRequest } from "@/components/services/claim-request";
import { RequestTable } from "@/components/services/request-table";
import { PaymentInfoButton, PaymentInfoPanel } from "@/components/staff/payment-info";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { BUTTON_OUTLINE_SM, SECTION_TITLE } from "@/components/ui/styles";
import type { GenQueue, GenRequestRow } from "@/db/queries/services";
import type { GenKind } from "@/generated/prisma/enums";
import { requestSummary } from "@/lib/services/messages";
import { hasConfirmedPaymentInfo, type StaffPaymentInfo } from "@/lib/staff/payment";

/**
 * The Requests tab: what nobody has claimed, what's being worked, and what's closed. Claiming,
 * and the viewer's payment info, open in the side panel.
 */
export function RequestsView({
  tabs,
  queue,
  claimable,
  payment,
  now,
}: {
  tabs: PageTab[];
  queue: GenQueue;
  /** The kinds the viewer can claim: a full admin sees Premium Bandai requests, but can't. */
  claimable: GenKind[];
  payment: StaffPaymentInfo | null;
  now: Date;
}) {
  const [panel, setPanel] = useState<"payment" | GenRequestRow | null>(null);
  const close = () => setPanel(null);
  // Claiming sends the member how to pay: without it saved, that comes first.
  const canClaim = hasConfirmedPaymentInfo(payment);
  const paymentButton = <PaymentInfoButton info={payment} onOpen={() => setPanel("payment")} />;
  const { open, active, closed } = queue;

  return (
    <>
      <PageTabs title="Services" tabs={tabs} action={paymentButton} />
      <div className="mt-5 sm:hidden">{paymentButton}</div>

      {open.length + active.length + closed.length === 0 && (
        <p className="py-20 text-center text-xl font-bold tracking-tight text-white">
          No requests yet
        </p>
      )}
      {open.length > 0 && (
        <section className="mt-6">
          <h2 className={`${SECTION_TITLE} min-h-11`}>To claim</h2>
          <RequestTable
            rows={open}
            columns={["member", "sent"]}
            first={20}
            now={now}
            action={(row) =>
              claimable.includes(row.kind) && (
                <button
                  type="button"
                  onClick={() => setPanel(canClaim ? row : "payment")}
                  className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
                >
                  Claim
                </button>
              )
            }
          />
        </section>
      )}
      {active.length > 0 && (
        <section className="mt-10 first-of-type:mt-6">
          <h2 className={`${SECTION_TITLE} min-h-11`}>In progress</h2>
          <RequestTable rows={active} columns={["member", "claimer"]} first={20} now={now} />
        </section>
      )}
      {closed.length > 0 && (
        <section className="mt-10 first-of-type:mt-6">
          <h2 className={`${SECTION_TITLE} min-h-11`}>Closed</h2>
          <RequestTable rows={closed} columns={["member", "claimer"]} first={10} now={now} />
        </section>
      )}

      {panel === "payment" && <PaymentInfoPanel info={payment} onClose={close} />}
      {panel !== null && panel !== "payment" && (
        <ClaimRequest
          request={{ ...panel, title: requestSummary(panel) }}
          payment={payment}
          onClose={close}
        />
      )}
    </>
  );
}
