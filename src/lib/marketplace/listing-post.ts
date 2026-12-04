import "server-only";

import { z } from "zod";
import { postWebhook, siteUrl } from "@/lib/discord/webhook";
import type { ListingTerms } from "@/lib/marketplace/listing-input";
import { listingEmbed } from "@/lib/marketplace/messages";

/**
 * What posting wins shares, however they're posted -- typed into List wins (seller-actions.ts)
 * or picked from Fetch orders (win-actions.ts): the shape the listing fields arrive in, and the
 * #marketplace announcement. Kept out of those "use server" files, which may export only actions.
 */

const MARKET_PATH = "/dashboard/marketplace";

/** A listing's fields as the forms send them; listing-input.ts reads them. */
export const listingFieldsInput = z
  .object({
    site: z.string().max(40),
    name: z.string().max(400),
    setName: z.string().max(400).default(""),
    sku: z.string().max(60).default(""),
    url: z.string().max(2_000).default(""),
    imageUrl: z.string().max(2_000).default(""),
    qty: z.string().max(6),
    price: z.string().max(20),
    fee: z.string().max(20),
    deadline: z.string().max(40),
    note: z.string().max(1_000).default(""),
  })
  .strict();

/** "New listing" in #marketplace: one embed, with the product's link and picture when it has them. */
export async function announceListing(sellerName: string, terms: ListingTerms, count: number): Promise<void> {
  await postWebhook(
    process.env.DISCORD_MARKETPLACE_WEBHOOK_URL,
    {
      embeds: [
        listingEmbed({
          sellerName,
          product: {
            name: terms.name,
            setName: terms.setName,
            siteKey: terms.siteKey,
            qty: terms.qty,
            url: terms.url,
            imageUrl: terms.imageUrl,
          },
          count,
          priceCents: terms.priceCents,
          feeCents: terms.feeCents,
          deadline: terms.deadline,
          note: terms.note,
          url: siteUrl(MARKET_PATH),
        }),
      ],
    },
    "marketplace: new listing",
  );
}
