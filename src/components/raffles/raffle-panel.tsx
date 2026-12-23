"use client";

import { useState } from "react";
import { ProductImage } from "@/components/products/product-image";
import { ProductLink } from "@/components/products/product-panel";
import { ProfilePicks, type PickProfile } from "@/components/products/profile-picks";
import { PanelFacts } from "@/components/ui/facts";
import { PanelForm, SidePanel, useLeavePanel } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE_SM } from "@/components/ui/styles";
import type { RaffleCount, RaffleRow } from "@/db/queries/raffles";
import { money } from "@/lib/money";
import { draftOf, pickFrom } from "@/lib/products/pick-draft";
import type { Choice } from "@/lib/products/selection";
import { saveRaffleEntry } from "@/lib/raffles/actions";
import type { EntryChoice } from "@/lib/raffles/entries";

const asChoice = (entry: EntryChoice | undefined): Choice | undefined =>
  entry && { ...entry, qty: null, profileQty: {} };

const send = (raffleId: string, entry: EntryChoice | null) =>
  saveRaffleEntry({
    raffleId,
    mode: entry === null ? "off" : entry.all ? "all" : "some",
    profileIds: entry?.profileIds ?? [],
  }).catch(() => ({ ok: false as const, error: "That didn't save. Check your connection." }));

/** One raffle: what a win costs, and which profiles are entered in it. */
export function RafflePanel({
  raffle,
  profiles,
  entry,
  count,
  onEdit,
  onSaved,
  onClose,
}: {
  raffle: RaffleRow;
  /** The member's switched-on profiles, raffle-only ones included. */
  profiles: PickProfile[];
  entry: EntryChoice | undefined;
  /** Who has entered, for an admin. */
  count: RaffleCount | null;
  /** Opens the raffle's own form, for an admin. */
  onEdit?: () => void;
  onSaved: (entry: EntryChoice | null) => void;
  onClose: () => void;
}) {
  const listed = profiles.map((p) => p.id);
  const [draft, setDraft] = useState(() => draftOf(asChoice(entry), listed));

  async function save() {
    const pick = pickFrom(draft, asChoice(entry), listed);
    if (!pick && !entry) return { ok: true as const };
    const next = pick && { all: pick.all, profileIds: pick.profileIds };
    const result = await send(raffle.id, next);
    if (result.ok) onSaved(next);
    return result;
  }

  return (
    <SidePanel
      title={raffle.name}
      over={raffle.setName ?? undefined}
      lead={<ProductImage src={raffle.imageUrl} size="size-12" />}
      onClose={onClose}
    >
      <PanelForm action={save} submit="Save changes" onDone={onClose} onCancel={onClose}>
        <PanelFacts
          facts={{
            Price: raffle.priceCents === null ? null : money(raffle.priceCents),
            "PAS fee per unit if you win":
              raffle.pasFeeCents === null ? null : money(raffle.pasFeeCents),
            SKU: raffle.sku,
            "Members entered": count?.members,
            "Profiles entered": count && count.profiles + count.logins,
          }}
        />
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
          <ProductLink href={raffle.url} site="target" />
          {onEdit && <EditButton onEdit={onEdit} />}
        </div>
        <ProfilePicks title="Enter with" profiles={profiles} draft={draft} onChange={setDraft} />
      </PanelForm>
    </SidePanel>
  );
}

function EditButton({ onEdit }: { onEdit: () => void }) {
  const leave = useLeavePanel();
  return (
    <button
      type="button"
      onClick={() => leave(onEdit)}
      className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
    >
      Edit raffle
    </button>
  );
}
