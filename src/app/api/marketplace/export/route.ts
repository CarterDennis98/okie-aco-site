import { prisma } from "@/db/client";
import { requireSeller } from "@/lib/auth/guard";
import { toAycdProfile } from "@/lib/vault/aycd";
import { openCard } from "@/lib/vault/card-secrets";
import { fileResponse } from "@/lib/vault/export-file";

/**
 * A buyer's checkout details for the seller's bot, as an AYCD profile file.
 *
 *   /api/marketplace/export?batch=<claim batch id>
 *
 * One profile per claim in the batch that's still waiting to be ordered and still holds its
 * card. The SELLER's only -- not a full admin's either, like the card reveal: the where carries
 * the seller's own id, so a buyer, an admin, or anyone else gets a 404 for a batch that isn't on
 * their listings.
 *
 * It DECRYPTS, so it's recorded in `vault_exports` before anything is, exactly like the profile
 * exports (scope "marketplace", the buyer as the target). The win's account email goes in the
 * email field: the seller checks out on that account.
 */
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const viewer = await requireSeller();
  const batch = new URL(request.url).searchParams.get("batch") ?? "";
  if (!UUID.test(batch)) return new Response("Not found.", { status: 404 });

  const claims = await prisma.marketClaim.findMany({
    where: {
      batchId: batch,
      status: "CLAIMED",
      cardErasedAt: null,
      listing: { sellerId: viewer.discordUserId },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      listing: { select: { siteKey: true, accountEmail: true, sellerId: true } },
      buyer: { select: { username: true } },
    },
  });
  if (claims.length === 0) {
    return new Response(
      "Nothing to export: every claim in this batch is ordered or cancelled, or it isn't on your listings.",
      { status: 404 },
    );
  }
  const siteKey = claims[0].listing.siteKey;

  await prisma.vaultExport.create({
    data: {
      actorDiscordId: viewer.discordUserId,
      siteKey,
      format: "aycd",
      scope: "marketplace",
      targetDiscordId: claims[0].buyerId,
      profileCount: claims.length,
      accountCount: 0,
    },
  });

  const handle = claims[0].buyer.username.replace(/[^A-Za-z0-9_.-]+/g, "").slice(0, 24) || "buyer";
  const profiles = [];
  for (const [index, claim] of claims.entries()) {
    if (!claim.cardNumberEnc || !claim.cardCvvEnc) continue;
    let card: { number: string; cvv: string };
    try {
      card = openCard({ cardNumberEnc: claim.cardNumberEnc, cardCvvEnc: claim.cardCvvEnc }, "market_claim");
    } catch {
      return new Response("A card in this batch couldn't be decrypted. Ask the buyer to change it.", { status: 500 });
    }
    profiles.push(
      toAycdProfile({
        id: claim.id,
        siteKey,
        name: `MP ${handle} ${index + 1}`,
        email: claim.listing.accountEmail ?? claim.email ?? "",
        firstName: claim.firstName,
        lastName: claim.lastName,
        phone: claim.phone,
        shipLine1: claim.shipLine1,
        shipLine2: claim.shipLine2,
        shipCity: claim.shipCity,
        shipState: claim.shipState,
        shipPostalCode: claim.shipPostalCode,
        shipCountry: claim.shipCountry,
        sameBillingAndShipping: claim.sameBillingAndShipping,
        billFirstName: claim.billFirstName,
        billLastName: claim.billLastName,
        billLine1: claim.billLine1,
        billLine2: claim.billLine2,
        billCity: claim.billCity,
        billState: claim.billState,
        billPostalCode: claim.billPostalCode,
        billCountry: claim.billCountry,
        cardBrand: claim.cardBrand,
        cardExpMonth: claim.cardExpMonth,
        cardExpYear: claim.cardExpYear,
        onlyCheckoutOnce: true,
        matchNameOnCardAndAddress: true,
        cardNumber: card.number,
        cardCvv: card.cvv,
      }),
    );
  }

  const stamp = new Date().toISOString().slice(0, 10);
  return fileResponse(
    JSON.stringify(profiles, null, 2),
    `okie-marketplace-${handle}-${stamp}.json`,
    "application/json",
  );
}
