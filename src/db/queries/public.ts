import "server-only";

import { prisma } from "@/db/client";
import { productLabel } from "@/lib/normalize";
import { resolveSiteLogo } from "@/lib/site-logo";
import { groupBySite } from "@/lib/sites";

/**
 * Queries backing the public, unauthenticated home page.
 *
 * The privacy rules live HERE, not in the components, so a future page can't render
 * something sensitive by forgetting to filter:
 *
 *   - No member names, profile names, or Discord IDs are ever selected.
 *   - No fees or dollar amounts. That's the operator's pricing and members' spend.
 *   - Drops are delayed, so the page isn't a free drop-alert for people who aren't paying.
 */

/** A real-time public page would tell non-members exactly when a drop went live. */
const PUBLIC_DELAY_MS = 30 * 60 * 1000;

export type DropItem = {
  id: string;
  label: string;
  units: number;
  imageUrl: string | null;
};

export type Drop = {
  id: string;
  /** Retailer. A time cluster spanning two sites becomes one entry per site. */
  site: string | null;
  /** Resolved here rather than in the component, which renders on the client and must not
   *  touch the filesystem. Null until there is a logo file in public/. */
  siteLogo: string | null;
  startedAt: Date;
  /** Up to TOP_ITEMS_PER_DROP, biggest first. */
  topItems: DropItem[];
};

/**
 * Excludes opted-out members. Phrased as NOT(opted out) rather than requires(opted in) on
 * purpose: a User row only exists once someone has signed in, so the positive form would hide
 * every checkout by a member who never visited the site -- which is most of them.
 */
function visibilityFilter() {
  return { NOT: { profile: { member: { user: { hideFromPublicFeed: true } } } } };
}

/**
 * Every checkout so far, the items in them, and the people they were for.
 *
 * Counted in the database, so nothing about who anyone is reaches this process. People, not
 * profiles: one member's differently-named profiles count once, by their Discord ID. A profile
 * not matched to a member yet has no ID to fold into, so it counts as one person.
 *
 * The opt-out and the delay are visibilityFilter and PUBLIC_DELAY_MS, in SQL.
 */
export type CheckoutTotals = { checkouts: number; items: number; members: number };

export async function getCheckoutTotals(): Promise<CheckoutTotals> {
  const before = new Date(Date.now() - PUBLIC_DELAY_MS);
  const [totals] = await prisma.$queryRaw<CheckoutTotals[]>`
    SELECT
      count(*)::int AS checkouts,
      coalesce(sum(c.quantity), 0)::int AS items,
      count(DISTINCT coalesce('user:' || p.discord_user_id, 'profile:' || c.profile_key))::int
        AS members
    FROM checkouts c
    LEFT JOIN profiles p ON p.profile_key = c.profile_key
    LEFT JOIN users u ON u.discord_user_id = p.discord_user_id
    WHERE c.occurred_at < ${before} AND u.hide_from_public_feed IS NOT TRUE`;
  return totals;
}

/**
 * A "drop" is a burst of checkouts, not a calendar day. Consecutive checkouts closer
 * together than this belong to the same drop, so one that starts at 11pm and runs past
 * midnight stays a single drop, and two separate drops on the same day stay separate.
 */
const DROP_GAP_MS = 6 * 60 * 60 * 1000;
const TOP_ITEMS_PER_DROP = 5;
/** Enough for "Show more drops" without loading the whole history. */
const MAX_DROPS = 12;

/**
 * Clusters recent checkouts into drops, newest first.
 *
 * Clustered in JS rather than SQL: gap-based sessionization is awkward as a window
 * function and the row counts here are small (~150 per drop). If all-time ever grows
 * past a few tens of thousands of rows this should move to a date-bounded query or a
 * materialized drops table.
 */
export async function getRecentDrops(limit = MAX_DROPS): Promise<Drop[]> {
  const rows = await prisma.checkout.findMany({
    where: {
      occurredAt: { lt: new Date(Date.now() - PUBLIC_DELAY_MS) },
      ...visibilityFilter(),
    },
    orderBy: { occurredAt: "desc" },
    select: {
      occurredAt: true,
      quantity: true,
      site: true,
      itemId: true,
      productKey: true,
      productRaw: true,
      imageUrl: true,
    },
  });
  if (rows.length === 0) return [];

  type Row = (typeof rows)[number];

  // 1. Cluster by time gap. Newest-first, so a gap means the older side starts a
  //    new drop.
  const clusters: Row[][] = [];
  let current: Row[] = [];
  for (const row of rows) {
    const previous = current[current.length - 1];
    if (previous && previous.occurredAt.getTime() - row.occurredAt.getTime() > DROP_GAP_MS) {
      clusters.push(current);
      current = [];
    }
    current.push(row);
  }
  if (current.length) clusters.push(current);

  // 2. Split each cluster by retailer -- a night that hit both Target and Walmart
  //    reads as two drops, not one mixed one. By retailer, not by spelling: two bots
  //    naming the same store differently is still one drop. See groupBySite.
  const split = clusters.flatMap((cluster) => groupBySite(cluster));

  const wanted = split
    .sort((a, b) => b.rows[0].occurredAt.getTime() - a.rows[0].occurredAt.getTime())
    .slice(0, limit);

  const itemIds = [...new Set(wanted.flatMap((d) => d.rows.map((r) => r.itemId).filter(Boolean)))];
  const items = await prisma.item.findMany({
    where: { id: { in: itemIds as string[] } },
    select: { id: true, label: true, imageUrl: true },
  });
  const byId = new Map(items.map((item) => [item.id, item]));

  return wanted.map(({ key, site, rows: cluster }) => {
    // By name, not by item: two bots spelling one product differently makes two items, and
    // they read the same here.
    const products = new Map<string, DropItem>();
    for (const row of cluster) {
      const item = row.itemId ? byId.get(row.itemId) : undefined;
      // A checkout not matched to an item yet still counts, under the name its bot gave it.
      const label = productLabel(item?.label ?? row.productRaw ?? row.productKey);
      const imageUrl = item?.imageUrl ?? row.imageUrl;
      const product = products.get(label);
      if (product) {
        product.units += row.quantity;
        product.imageUrl ??= imageUrl;
        continue;
      }
      products.set(label, {
        id: row.itemId ?? row.productKey,
        label,
        imageUrl,
        units: row.quantity,
      });
    }

    // cluster is newest-first
    const startedAt = cluster[cluster.length - 1].occurredAt;

    return {
      // The key, not the spelling: the group's spelling is its newest row's, and can change
      // as checkouts arrive.
      id: `${startedAt.getTime()}-${key || "unknown"}`,
      site,
      siteLogo: resolveSiteLogo(site),
      startedAt,
      topItems: [...products.values()]
        // Some bots report only the retailer's item number, which means nothing to a visitor.
        .filter((product) => !/^\d+$/.test(product.label))
        .sort((a, b) => b.units - a.units)
        .slice(0, TOP_ITEMS_PER_DROP),
    };
  });
}

export async function getApprovedTestimonials(limit = 6) {
  return prisma.testimonial.findMany({
    where: { approved: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    take: limit,
    select: { id: true, body: true, attribution: true },
  });
}
