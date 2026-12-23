"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AddressLimit, Check, useAddressLimit } from "@/components/marketplace/address-warning";
import {
  AddToBook,
  addingTitle,
  CheckoutFields,
  useCheckoutPicker,
} from "@/components/marketplace/checkout-picker";
import { ProductImage } from "@/components/products/product-image";
import { ProductLink } from "@/components/products/product-panel";
import { PanelFacts } from "@/components/ui/facts";
import { SelectField } from "@/components/ui/field";
import { PanelForm, SidePanel } from "@/components/ui/side-panel";
import type { CheckoutChoice, ListingGroup } from "@/db/queries/marketplace";
import { claimListings } from "@/lib/marketplace/actions";
import { crowdedAddresses, type ShipTo } from "@/lib/marketplace/address-limit";
import { marketSiteLabel, productTitle } from "@/lib/marketplace/listing-input";
import { money } from "@/lib/money";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * Claiming wins: how many, what the seller checks out with, and the promise to pay. Sending it is
 * the commitment -- the fee is owed from then, by the listing's deadline -- so the button names
 * the total and the box says who's paid it and by when. It ends on the claim's own page, which
 * says how to pay.
 *
 * Wins past the usual number per address (address-limit.ts), earlier claims on the same raffle
 * counted, are warned about as they're picked and take a second box.
 */
export function ClaimPanel({
  group,
  choices,
  earlier,
  onClose,
}: {
  group: ListingGroup;
  choices: CheckoutChoice[];
  /** Where the buyer's earlier wins of this raffle ship, one entry each. */
  earlier: ShipTo[];
  onClose: () => void;
}) {
  const router = useRouter();
  // Kept through retries: pressing Claim again after the connection dropped comes back with the
  // one claim instead of a second.
  const [key] = useState(() => crypto.randomUUID());
  const [wins, setWins] = useState(1);
  const [agreed, setAgreed] = useState(false);
  const picker = useCheckoutPicker(choices, group.siteKey, wins);
  const limit = useAddressLimit(
    JSON.stringify(picker.picks),
    crowdedAddresses(picker.ships, earlier),
  );
  const total = wins * group.feeCents;
  const payBy = raffleTimeLabel(group.deadline);

  async function claim() {
    if (!picker.picks) return { ok: false as const, error: "Add an address and a card first." };
    const result = await claimListings({
      key,
      batchId: group.batchId,
      terms: {
        name: group.name,
        qty: group.qty,
        priceCents: group.priceCents,
        feeCents: group.feeCents,
        deadline: group.deadline.toISOString(),
      },
      count: wins,
      sources: picker.picks,
      confirmFeeCents: total,
      addressLimitOk: limit.understood,
    }).catch(() => ({
      ok: false as const,
      error: "That didn't go through. Check your connection.",
      crowded: undefined,
    }));
    if (!result.ok && result.crowded) {
      limit.stopped(result.crowded);
      return { ok: false as const, error: "Confirm the address warning first." };
    }
    return result;
  }

  return (
    <SidePanel
      title={addingTitle(picker) ?? productTitle(group)}
      lead={picker.adding ? undefined : <ProductImage src={group.imageUrl} size="size-12" />}
      onClose={onClose}
    >
      {picker.adding ? (
        <AddToBook picker={picker} />
      ) : (
        <PanelForm
          action={claim}
          onDone={(made) => router.push(`/dashboard/marketplace/claims/${made.claimBatchId}`)}
          submit={`Claim for ${money(total)}`}
          submitting="Claiming…"
          onCancel={onClose}
        >
          <PanelFacts
            facts={{
              Seller: group.sellerName,
              "Fee per win": money(group.feeCents),
              "Units per win": group.qty > 1 ? group.qty : null,
              "Retail price": money(group.priceCents),
            }}
          />
          {group.note && <p className="mt-4 text-sm break-words">{group.note}</p>}
          {group.url && (
            <div className="mt-2">
              <ProductLink href={group.url} site={group.siteKey} />
            </div>
          )}

          <div className="mt-5 flex flex-col gap-3">
            {group.count > 1 && (
              <SelectField
                label="Wins"
                value={wins}
                onChange={(event) => setWins(Number(event.currentTarget.value))}
              >
                {Array.from({ length: Math.min(group.count, 50) }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </SelectField>
            )}
            <CheckoutFields picker={picker} />
          </div>

          <AddressLimit limit={limit} sellerName={group.sellerName} />

          <p className="mt-6 text-sm">
            {marketSiteLabel(group.siteKey)} charges your{" "}
            {new Set(picker.values).size > 1 ? "cards" : "card"}{" "}
            {money(group.priceCents * group.qty * wins)} plus tax and shipping. {group.sellerName}{" "}
            sees your name, address, phone, email and full card. The card number is erased once{" "}
            {wins > 1 ? "they’re" : "it’s"} ordered.
          </p>
          <Check checked={agreed} onChange={setAgreed}>
            I’ll pay {group.sellerName} {money(total)} by {payBy}
          </Check>
        </PanelForm>
      )}
    </SidePanel>
  );
}
