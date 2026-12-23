"use client";

import { useRouter } from "next/navigation";
import { PayTo } from "@/components/staff/pay-to";
import { PanelFacts } from "@/components/ui/facts";
import { PanelForm, SidePanel } from "@/components/ui/side-panel";
import { OFFLINE } from "@/components/ui/use-run";
import { money } from "@/lib/money";
import { claimGenRequest } from "@/lib/services/staff-actions";
import type { StaffPaymentInfo } from "@/lib/staff/payment";

/** Taking a request: what it is, and the payment info its member is about to be sent. */
export function ClaimRequest({
  request,
  payment,
  onClose,
}: {
  request: { id: string; title: string; memberName: string; totalCents: number };
  /** The claimer's own. */
  payment: StaffPaymentInfo | null;
  onClose: () => void;
}) {
  const router = useRouter();
  return (
    <SidePanel title={request.title} onClose={onClose}>
      <PanelForm
        action={() => claimGenRequest({ id: request.id }).catch(() => OFFLINE)}
        onDone={() => {
          onClose();
          router.push(`/dashboard/services/${request.id}`);
          router.refresh();
        }}
        submit="Claim request"
        submitting="Claiming…"
        onCancel={onClose}
      >
        <PanelFacts facts={{ Member: request.memberName, Total: money(request.totalCents) }} />
        <p className="mt-7 mb-3 text-sm">{request.memberName} gets a DM to pay you here:</p>
        <PayTo name="you" payment={payment} />
      </PanelForm>
    </SidePanel>
  );
}
