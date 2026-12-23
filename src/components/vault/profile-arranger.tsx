"use client";

import { useState } from "react";
import type { VaultProfileSummary } from "@/db/queries/vault";
import { siteStyle } from "@/lib/sites";
import { reorderProfiles } from "@/lib/vault/actions";
import { backupFrom } from "@/lib/vault/profile-status";
import { useReorder } from "@/components/products/use-reorder";
import { PanelForm } from "@/components/ui/side-panel";

/**
 * "Reorder", in its panel: one retailer's profiles, to drag by the handle or move with the
 * arrows, saved together.
 *
 * Saving RENUMBERS. Names are how order is stored -- every list sorts by name and the main
 * bot runs the first few -- so each row shows the name its position will take, and the
 * profiles that change name are the ones the runner has to reload. See reorderProfiles.
 *
 * A panel rather than dragging the list itself, so a member can make several moves and
 * check the names before anything is written. Each save renames profiles and puts them back
 * in the runner's queue, and doing that on every drop would mean a rename and a
 * notification for every step of an arrangement.
 */

const ARROW =
  "inline-flex size-11 items-center justify-center rounded-control text-sm text-[var(--color-muted)] transition-colors hover:text-white disabled:opacity-30 sm:size-8";

export function ProfileArranger({
  siteKey,
  profiles,
  renumbered,
  onDone,
}: {
  siteKey: string;
  /** In the order the list shows them, which is name order. */
  profiles: VaultProfileSummary[];
  /** The name each position takes. See getProfileRenumbering. */
  renumbered: string[];
  onDone: () => void;
}) {
  const [order, setOrder] = useState<string[]>(() => profiles.map((profile) => profile.id));
  const { move, handle, row, dragging, over } = useReorder(setOrder, order);
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));

  /** The name a position takes. Falls back to the current one if the preview is short. */
  const nameAt = (index: number, profile: VaultProfileSummary) => renumbered[index] ?? profile.name;

  // Where the main bot's share ends, by the same rule as the list. Null when it all fits.
  const backup = backupFrom(
    order.flatMap((id) => byId.get(id) ?? []),
    siteStyle(siteKey).profileSoftCap,
  );

  async function save() {
    const renames = order.some((id, index) => {
      const profile = byId.get(id);
      return profile && nameAt(index, profile) !== profile.name;
    });
    return renames ? reorderProfiles({ siteKey, order }) : { ok: true as const };
  }

  return (
    <PanelForm action={save} submit="Save order" onDone={onDone} onCancel={onDone}>
      <ol>
        {order.map((id, index) => {
          const profile = byId.get(id);
          if (!profile) return null;
          const name = nameAt(index, profile);
          return [
            index === backup && (
              <li key={`${id}-backup`} className="pt-6 pb-1 text-sm font-semibold text-white">
                On the backup bot
              </li>
            ),
            <li
              key={id}
              {...row(id, index)}
              className={
                "flex min-h-14 items-center gap-3 border-b border-[var(--color-edge)] transition-colors " +
                (over === id && dragging !== id ? "bg-[var(--color-elevated)]" : "") +
                (dragging === id ? " opacity-50" : "")
              }
            >
              <span
                {...handle(id)}
                title="Drag to reorder"
                aria-hidden
                className="hidden cursor-grab touch-none text-[var(--color-muted)] select-none hover:text-white sm:block"
              >
                ⠿
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-3">
                  <span
                    className={
                      "truncate text-sm font-semibold " +
                      (profile.active ? "text-white" : "text-[var(--color-muted)]")
                    }
                  >
                    {name}
                  </span>
                  {name !== profile.name && (
                    <span className="text-xs text-[var(--color-muted)]">Was {profile.name}</span>
                  )}
                </span>
                {/* The card and the city are what tell two profiles apart -- the name is only a
                    number, and it's the number that's changing. */}
                <span className="flex gap-x-3.5 text-xs text-[var(--color-muted)]">
                  <span className="shrink-0">{profile.cardLabel}</span>
                  <span className="truncate">
                    {profile.shipCity}, {profile.shipState}
                  </span>
                </span>
              </span>
              <span className="-mr-2 flex shrink-0 items-center">
                <button
                  type="button"
                  onClick={() => move(index, index - 1)}
                  disabled={index === 0}
                  aria-label={`Move ${profile.name} up`}
                  className={ARROW}
                >
                  ↑
                </button>
                <button
                  type="button"
                  onClick={() => move(index, index + 1)}
                  disabled={index === order.length - 1}
                  aria-label={`Move ${profile.name} down`}
                  className={ARROW}
                >
                  ↓
                </button>
              </span>
            </li>,
          ];
        })}
      </ol>
    </PanelForm>
  );
}
