import { defaultQtyFor, runnableQty } from "@/lib/products/qty";
import type { Choice } from "@/lib/products/selection";

/**
 * A member's pick of a product as its panel edits it: which of their profiles are ticked, and
 * how many each buys. Pure: the panel draws a draft, and saves what it comes to.
 *
 * A raffle entry is edited the same way, with the quantities unused.
 */
export type PickDraft = {
  /** Every profile, and any added later. */
  all: boolean;
  /** The ticked profiles, of the ones listed. Every one of them while `all`. */
  picked: string[];
  /** What a profile buys unless it has a number of its own. */
  qty: number;
  own: Record<string, number>;
};

/**
 * The draft a panel opens with. `listed` is the member's switched-on profiles: a switched-off one
 * isn't listed, but keeps its tick, so switching it back on brings back what they chose.
 */
export function draftOf(
  choice: Choice | undefined,
  listed: string[],
  maxQty: number | null = null,
): PickDraft {
  return {
    all: choice?.all ?? false,
    picked: choice
      ? choice.all
        ? listed
        : listed.filter((id) => choice.profileIds.includes(id))
      : [],
    qty: runnableQty(choice?.qty, defaultQtyFor(maxQty)),
    own: choice?.profileQty ?? {},
  };
}

export const qtyIn = (draft: PickDraft, id: string) => runnableQty(draft.own[id], draft.qty);

/** What every ticked profile buys, or null while they differ. */
export function sharedQty(draft: PickDraft): number | null {
  const each = new Set(draft.picked.map((id) => qtyIn(draft, id)));
  return each.size > 1 ? null : ([...each][0] ?? draft.qty);
}

/** "All 5", "2 of 5", or the one profile's name. "None" while those it's set to are all off. */
export function runsOn(count: number, listed: { name: string }[]): string {
  if (listed.length === 0) return "";
  if (count === 0) return "None";
  if (listed.length === 1) return listed[0].name;
  return count === listed.length ? `All ${count}` : `${count} of ${listed.length}`;
}

/**
 * The pick a draft comes to: null, not run for it at all, with nothing ticked.
 *
 * The product's default is kept as null, so it follows the product: posting a limit later lowers
 * what an untouched pick runs at. Anything else is kept as picked, past the limit included.
 */
export function pickFrom(
  draft: PickDraft,
  before: Choice | undefined,
  listed: string[],
  maxQty: number | null = null,
): Choice | null {
  if (!draft.all && draft.picked.length === 0) return null;
  const unlisted = (id: string) => !listed.includes(id);

  const shared = sharedQty(draft);
  const qty = shared ?? draft.qty;
  const own =
    shared !== null
      ? []
      : Object.entries(draft.own).filter(
          ([id, n]) => n !== qty && (draft.picked.includes(id) || unlisted(id)),
        );
  return {
    all: draft.all,
    profileIds: draft.all
      ? []
      : [...draft.picked, ...(before && !before.all ? before.profileIds.filter(unlisted) : [])],
    qty: qty === defaultQtyFor(maxQty) ? null : qty,
    profileQty: Object.fromEntries(own),
  };
}
