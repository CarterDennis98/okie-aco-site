"use client";

import { useState, type ReactNode } from "react";
import { ProductImage } from "@/components/products/product-image";
import { ProductLink } from "@/components/products/product-panel";
import { PickRow, ProfilePicks, type PickProfile } from "@/components/products/profile-picks";
import { PanelFacts } from "@/components/ui/facts";
import { PanelBody, PanelForm, SidePanel, useLeavePanel } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE_SM } from "@/components/ui/styles";
import type { RaffleCount } from "@/db/queries/raffles";
import { money } from "@/lib/money";
import { draftOf, pickFrom } from "@/lib/products/pick-draft";
import type { Choice } from "@/lib/products/selection";
import { saveRaffleEntry } from "@/lib/raffles/actions";
import { withdrawFrom, type EntryChoice, type RaffleView } from "@/lib/raffles/entries";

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
  raffle: RaffleView;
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
  const closed = raffle.phase === "closed";
  const shared = {
    raffle,
    profiles,
    onSaved,
    onClose,
    about: (
      <>
        <PanelFacts
          facts={{
            Starts: raffle.phase === "upcoming" ? raffle.startsLabel : null,
            [closed ? "Closed" : "Enter by"]: raffle.dueLabel,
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
      </>
    ),
  };

  return (
    <SidePanel
      title={raffle.name}
      over={raffle.setName ?? undefined}
      lead={<ProductImage src={raffle.imageUrl} size="size-12" />}
      onClose={onClose}
    >
      {!closed ? (
        <EntryForm {...shared} entry={entry} />
      ) : entry ? (
        <WithdrawForm {...shared} entry={entry} />
      ) : (
        <PanelBody>{shared.about}</PanelBody>
      )}
    </SidePanel>
  );
}

type FormProps = {
  raffle: RaffleView;
  profiles: PickProfile[];
  about: ReactNode;
  onSaved: (entry: EntryChoice | null) => void;
  onClose: () => void;
};

function EntryForm({
  raffle,
  profiles,
  about,
  entry,
  onSaved,
  onClose,
}: FormProps & { entry: EntryChoice | undefined }) {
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
    <PanelForm action={save} submit="Save changes" onDone={onClose} onCancel={onClose}>
      {about}
      <ProfilePicks title="Enter with" profiles={profiles} draft={draft} onChange={setDraft} />
    </PanelForm>
  );
}

/**
 * Once entries are due, profiles can come out of an entry and nothing can go in. Target may
 * already hold the entry: what comes out is the bot's task for it, the next time the tasks are
 * rebuilt, so a win before then can still be checked out.
 */
function WithdrawForm({
  raffle,
  profiles,
  about,
  entry,
  onSaved,
  onClose,
}: FormProps & { entry: EntryChoice }) {
  const entered = entry.all ? profiles : profiles.filter((p) => entry.profileIds.includes(p.id));
  const [out, setOut] = useState<string[]>([]);

  async function withdraw() {
    // With none of its profiles switched on there's nothing to choose between.
    if (entered.length > 0 && out.length === 0) {
      return { ok: false as const, error: "Tick the profiles to withdraw." };
    }
    const next = withdrawFrom(
      entry,
      profiles.map((p) => p.id),
      out,
    );
    const result = await send(raffle.id, next);
    if (result.ok) onSaved(next);
    return result;
  }

  return (
    <PanelForm
      action={withdraw}
      submit={
        out.length > 0 ? `Withdraw ${out.length} profile${out.length === 1 ? "" : "s"}` : "Withdraw"
      }
      submitting="Withdrawing…"
      onDone={onClose}
      onCancel={onClose}
    >
      {about}
      <section className="mt-7">
        {entered.length > 0 && (
          <h3 className="mb-1 text-base font-semibold text-white">Profiles to withdraw</h3>
        )}
        <ul>
          {entered.length > 1 && (
            <PickRow
              label="All profiles"
              checked={out.length === entered.length}
              some={out.length > 0 && out.length < entered.length}
              onChange={() => setOut(out.length === entered.length ? [] : entered.map((p) => p.id))}
            />
          )}
          {entered.map((profile) => (
            <PickRow
              key={profile.id}
              label={profile.name}
              checked={out.includes(profile.id)}
              onChange={() =>
                setOut(
                  out.includes(profile.id)
                    ? out.filter((id) => id !== profile.id)
                    : [...out, profile.id],
                )
              }
            />
          ))}
        </ul>
        {(out.length > 0 || entered.length === 0) && (
          <p className="mt-4 text-sm text-[var(--color-warn)]">
            Once withdrawn, a profile can&rsquo;t enter again. If it wins in the next day or so, we
            may still check it out.
          </p>
        )}
      </section>
    </PanelForm>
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
