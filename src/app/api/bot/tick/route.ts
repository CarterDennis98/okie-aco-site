import { prisma } from "@/db/client";
import { groupKey } from "@/db/queries/marketplace";
import { authorizeBot } from "@/lib/bot-auth";
import { postWebhook, siteUrl } from "@/lib/discord/webhook";
import { lastCallEmbed } from "@/lib/marketplace/messages";
import { sweepSellerMail } from "@/lib/marketplace/tracking";
import { sweepMemberOrders } from "@/lib/orders/tracking";

/**
 * The site's clock, wound by the bot every few minutes (the site has no scheduler of its own,
 * and Cloud Run won't run work outside a request).
 *
 *   - LAST CALL: wins closing within the hour get one post in #marketplace, per batch.
 *   - ORDER EMAILS: each connected seller's inbox is read about hourly (marketplace/tracking.ts),
 *     within a time budget -- a seller not reached this time goes first next time.
 *   - STALE CARDS: a buyer's card on a claim nobody ordered in 14 days is erased. The buyer
 *     can pick one again from the claim page if the seller still means to check out.
 *   - MEMBERS' ORDERS: the mailboxes members' Target and Pokémon Center logins land in are read
 *     every three hours while an order's on its way (orders/tracking.ts), in what's left of the
 *     tick after the sellers'.
 *
 * Idempotent and safe to overlap: each warning is claimed by an UPDATE before it's posted,
 * and every write here is conditional on the state it changes.
 */
export const dynamic = "force-dynamic";

const LAST_CALL_MS = 60 * 60_000;
const CARD_KEEP_MS = 14 * 86_400_000;
const MAIL_BUDGET_MS = 120_000;
/**
 * When the tick stops starting mailbox reads, from its start: the bot gives up on a tick after
 * four minutes (siteTick.js), and a read that starts just before this can run 45 s past it.
 */
const TICK_BUDGET_MS = 150_000;

async function lastCall(now: Date): Promise<number> {
  const soon = new Date(now.getTime() + LAST_CALL_MS);
  const warned = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE market_listings SET deadline_warned_at = ${now}
    WHERE status = 'ACTIVE' AND deadline_warned_at IS NULL AND deadline > ${now} AND deadline <= ${soon}
    RETURNING id`;
  if (warned.length === 0) return 0;

  const rows = await prisma.marketListing.findMany({
    where: { id: { in: warned.map((w) => w.id) } },
    select: {
      batchId: true,
      sellerId: true,
      name: true,
      setName: true,
      siteKey: true,
      url: true,
      imageUrl: true,
      qty: true,
      priceCents: true,
      feeCents: true,
      deadline: true,
      seller: { select: { username: true, globalName: true } },
    },
  });
  const groups = new Map<string, { row: (typeof rows)[number]; left: number }>();
  for (const row of rows) {
    const key = groupKey(row);
    const group = groups.get(key) ?? { row, left: 0 };
    group.left++;
    groups.set(key, group);
  }
  for (const { row, left } of groups.values()) {
    await postWebhook(
      process.env.DISCORD_MARKETPLACE_WEBHOOK_URL,
      {
        embeds: [
          lastCallEmbed({
            sellerName: row.seller.globalName ?? row.seller.username,
            product: {
              name: row.name,
              setName: row.setName,
              siteKey: row.siteKey,
              qty: row.qty,
              url: row.url,
              imageUrl: row.imageUrl,
            },
            left,
            feeCents: row.feeCents,
            priceCents: row.priceCents,
            deadline: row.deadline,
            url: siteUrl("/dashboard/marketplace"),
          }),
        ],
      },
      "marketplace: last call",
    );
  }
  return groups.size;
}

async function eraseStaleCards(now: Date): Promise<number> {
  const stale = await prisma.marketClaim.findMany({
    // From when the buyer last picked it, not when they claimed: a card picked again after an
    // erase has 14 days of its own, instead of going again on the next tick.
    where: { status: "CLAIMED", cardErasedAt: null, checkoutChosenAt: { lt: new Date(now.getTime() - CARD_KEEP_MS) } },
    select: { id: true },
    take: 500,
  });
  if (stale.length === 0) return 0;
  const ids = stale.map((c) => c.id);
  const [erased] = await prisma.$transaction([
    prisma.marketClaim.updateMany({
      where: { id: { in: ids }, status: "CLAIMED", cardErasedAt: null },
      data: { cardNumberEnc: null, cardCvvEnc: null, cardErasedAt: now },
    }),
    prisma.marketClaimEvent.createMany({
      data: ids.map((claimId) => ({
        claimId,
        at: now,
        kind: "card_erased",
        detail: "Not ordered within 14 days. The buyer can pick a card again if the order's still on.",
        source: "system",
      })),
    }),
  ]);
  return erased.count;
}

export async function POST(request: Request) {
  const auth = authorizeBot(request);
  if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });

  const started = Date.now();
  const now = new Date();
  const posted = await lastCall(now);
  const erased = await eraseStaleCards(now);
  const mail = await sweepSellerMail(MAIL_BUDGET_MS, now);
  const orders = await sweepMemberOrders(TICK_BUDGET_MS - (Date.now() - started), new Date());
  return Response.json({ lastCall: posted, cardsErased: erased, mail, orders });
}
