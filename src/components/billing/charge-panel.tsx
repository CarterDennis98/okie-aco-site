"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CheckoutsByProfile } from "@/components/checkouts-by-profile";
import { PanelFacts } from "@/components/ui/facts";
import { Field, SelectField } from "@/components/ui/field";
import { PanelForm, PanelUndo, SidePanel } from "@/components/ui/side-panel";
import { OFFLINE } from "@/components/ui/use-run";
import type { AdHocDetail } from "@/db/queries/ad-hoc";
import type { AdminChargeRow } from "@/db/queries/admin-charges";
import type { BillCheckouts } from "@/db/queries/drop-checkouts";
import { confirmBillPaid, reopenBill } from "@/lib/billing/actions";
import { loadAdHocDetail, loadBillCheckouts } from "@/lib/billing/admin-actions";
import { methodLabel, PAYMENT_METHODS } from "@/lib/billing/methods";
import { dropName, person, shortDate } from "@/lib/format";
import { money } from "@/lib/money";

/**
 * One charge: what it was for, any amount received on it, and putting a payment back.
 *
 * A payment below the total leaves the rest on the member's balance.
 */

/** "Dec 21, Zelle, “$rowan”": when, how, and the note they left. */
const line = (at: Date, method: string | null, note?: string | null) =>
  [shortDate(at), method && methodLabel(method), note && `“${note}”`].filter(Boolean).join(", ");

export const sentLine = (row: AdminChargeRow) =>
  row.paidClaimedAt && line(row.paidClaimedAt, row.paidClaimedMethod, row.paidClaimedNote);

export const receivedLine = (row: AdminChargeRow) => row.paidAt && line(row.paidAt, row.paidMethod);

export function ChargePanel({
  charge,
  owedTo,
  onClose,
}: {
  charge: AdminChargeRow;
  /** Set when it's owed to somebody other than the viewer. */
  owedTo: string | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const done = () => {
    onClose();
    router.refresh();
  };
  const left = charge.totalCents - charge.paidCents;
  const details = (
    <>
      <PanelFacts
        facts={{
          Charge: dropName(charge.dropLabel),
          "Owed to": owedTo,
          Total: money(charge.totalCents),
          Received: receivedLine(charge) ?? (charge.paidCents > 0 ? money(charge.paidCents) : null),
          Sent: sentLine(charge),
        }}
      />
      {!charge.paidAt && (
        <div className="mt-7 grid grid-cols-2 gap-3">
          <Field
            name="amount"
            label="Amount received"
            inputMode="decimal"
            // What they said they sent, when it was less than all of it.
            defaultValue={(Math.min(charge.paidClaimedCents ?? left, left) / 100).toFixed(2)}
            maxLength={12}
            required
          />
          <SelectField
            name="method"
            label="Paid with"
            defaultValue={charge.paidClaimedMethod ?? ""}
          >
            <option value="">Not stated</option>
            {PAYMENT_METHODS.map((method) => (
              <option key={method.value} value={method.value}>
                {method.label}
              </option>
            ))}
          </SelectField>
        </div>
      )}
      <Details charge={charge} />
    </>
  );
  // Whatever was received can be put back, not only on a charge that's paid in full.
  const reverse = {
    label: "Reverse payment",
    pending: "Reversing…",
    question: `Put ${money(charge.paidCents)} back on ${charge.displayName}’s balance?`,
    action: () => {
      const form = new FormData();
      form.set("billId", charge.id);
      return reopenBill(form);
    },
    onDone: done,
  };

  return (
    <SidePanel title={person(charge.displayName, charge.username)} onClose={onClose}>
      {charge.paidAt ? (
        <PanelUndo {...reverse}>{details}</PanelUndo>
      ) : (
        <PanelForm
          action={(form) => {
            form.set("billId", charge.id);
            return confirmBillPaid(form).catch(() => OFFLINE);
          }}
          onDone={done}
          submit="Mark received"
          onCancel={onClose}
          remove={charge.paidCents > 0 ? reverse : undefined}
        >
          {details}
        </PanelForm>
      )}
    </SidePanel>
  );
}

type Loaded = { checkouts: BillCheckouts } | { byHand: AdHocDetail };

async function load(charge: AdminChargeRow): Promise<Loaded | null> {
  if (charge.adHoc) {
    const byHand = await loadAdHocDetail(charge.id);
    return byHand && { byHand };
  }
  const checkouts = await loadBillCheckouts(charge.id);
  return checkouts && { checkouts };
}

/** What it was for: the drop's checkouts, or the products a fee issued by hand lists. */
function Details({ charge }: { charge: AdminChargeRow }) {
  // Read once it's open: a list can be fifty members' charges.
  const [loaded, setLoaded] = useState<Loaded | "loading" | null>("loading");
  useEffect(() => {
    let open = true;
    load(charge)
      .catch(() => null)
      .then((result) => {
        if (open) setLoaded(result);
      });
    return () => {
      open = false;
    };
    // The panel is keyed by its charge, and what one was for doesn't change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="mt-8">
      <h3 className="mb-3 text-base font-semibold text-white">
        {charge.adHoc ? "Products" : "Checkouts"}
      </h3>
      {loaded === "loading" ? (
        <p className="text-sm text-[var(--color-muted)]">Loading…</p>
      ) : loaded === null ? (
        <p className="text-sm text-[var(--color-warn)]">Couldn’t load these. Open it again.</p>
      ) : "byHand" in loaded ? (
        <>
          <ul className="mb-5 flex flex-col gap-2 text-sm">
            {loaded.byHand.lines.map((item) => (
              <li key={item.label} className="flex justify-between gap-4">
                <span className="min-w-0 break-words">
                  {item.qty > 1 && `${item.qty} × `}
                  {item.label}
                </span>
                <span className="text-white tabular-nums">{money(item.subtotalCents)}</span>
              </li>
            ))}
          </ul>
          <PanelFacts
            facts={{ Profile: loaded.byHand.profileName, "Issued by": loaded.byHand.issuedBy }}
          />
        </>
      ) : (
        <>
          <CheckoutsByProfile profiles={loaded.checkouts.profiles} />
          {loaded.checkouts.truncated && (
            <p className="mt-3 text-xs text-[var(--color-muted)]">Older checkouts aren’t shown.</p>
          )}
        </>
      )}
    </section>
  );
}
