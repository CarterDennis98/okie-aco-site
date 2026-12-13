/**
 * The Valor export's "ACO - <SKUs>" task groups: what the sign-ups on Pokémon Center Products
 * make when the operator builds from them.
 *
 * Valor gives every task in a group the same products, so profiles signed up for different
 * SKUs can't share one. Each COMBINATION of SKUs signed up for gets a group of its own, named
 * for its SKUs in page order -- "ACO - 10-10425-120, 10-10451-115" -- with a task for every
 * profile signed up for exactly those, main-bot and backup-bot alike (Carter, 2026-12-12). The
 * name is how the next export finds the group again, so it is always built the same way.
 *
 * Pure, and shared by the Export page's counts, the builder and the page itself, so none of
 * them can disagree about which groups there are.
 */

export const SKU_GROUP_PREFIX = "ACO - ";

/** The group whose settings a new combination's group and tasks start from. */
export const SKU_GROUP_TEMPLATE = "PKC ACO - Resi";

/** The proxy list a combination's tasks check out on until the operator picks another. */
export const SKU_GROUP_DEFAULT_PROXY = "PKC Resi";

/** "ACO - 10-10425-120, 10-10451-115". */
export function skuGroupName(skus: readonly string[]): string {
  return `${SKU_GROUP_PREFIX}${skus.join(", ")}`;
}

/**
 * Whether a Pokémon Center task group is one of these, by its name: "ACO - " and anything,
 * however it's spaced or cased. Every such group is the export's own -- rebuilt, or taken out
 * once nobody is signed up for its SKUs -- so the operator's own groups go by other names
 * ("PKC Personal - ISP"), as the three fixed ACO groups do ("PKC ACO - ISP").
 */
export function isSkuGroupName(name: string): boolean {
  return /^\s*aco\s*-\s*\S/i.test(name);
}

/** One combination, as a key: "10-10425-120,10-10451-115". */
export function comboKey(skus: readonly string[]): string {
  return skus.join(",");
}

/**
 * How a group is found again by its name: the SKUs it lists, in order, however it's spaced or
 * cased -- "aco -  10-10425-120,10-10451-115" is "ACO - 10-10425-120, 10-10451-115". Not
 * groupKey, which drops the commas and dashes too, so "AB, C" and "A, BC" would be one group.
 * Null for a name that isn't one of these.
 */
export function skuGroupKey(name: string): string | null {
  if (!isSkuGroupName(name)) return null;
  return name
    .replace(/^\s*aco\s*-\s*/i, "")
    .split(",")
    .map((sku) => sku.trim().toLowerCase())
    .filter(Boolean)
    .join(",");
}

/**
 * Combinations in build order: by each SKU's place on the page, a shorter one first where it
 * leads a longer one -- [A], [A, B], [A, C], [B]. A SKU not on the page sorts last.
 */
export function compareCombos(
  order: readonly string[],
): (a: readonly string[], b: readonly string[]) => number {
  const place = new Map(order.map((sku, i) => [sku, i]));
  const at = (sku: string) => place.get(sku) ?? order.length;
  return (a, b) => {
    for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
      const diff = at(a[i]) - at(b[i]);
      if (diff !== 0) return diff;
      if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    }
    return a.length - b.length;
  };
}

export type SkuCombo<T> = { skus: string[]; members: T[] };

/**
 * What signed up for each combination, in build order, each combination's members in the
 * order they came. What signed up for nothing comes back apart: it runs nothing.
 */
export function groupBySkus<T>(
  entries: Iterable<{ item: T; skus: readonly string[] }>,
  order: readonly string[],
): { groups: SkuCombo<T>[]; idle: T[] } {
  const compare = compareCombos(order);
  const byKey = new Map<string, SkuCombo<T>>();
  const idle: T[] = [];
  for (const { item, skus } of entries) {
    const sorted = [...new Set(skus)].sort((a, b) => compare([a], [b]));
    if (sorted.length === 0) {
      idle.push(item);
      continue;
    }
    const key = comboKey(sorted);
    const combo = byKey.get(key) ?? { skus: sorted, members: [] };
    combo.members.push(item);
    byKey.set(key, combo);
  }
  return { groups: [...byKey.values()].sort((a, b) => compare(a.skus, b.skus)), idle };
}
