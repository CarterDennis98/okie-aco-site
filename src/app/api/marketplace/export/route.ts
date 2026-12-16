import { prisma } from "@/db/client";
import { requireSeller } from "@/lib/auth/guard";
import {
  DEFAULT_SELLER_FORMAT,
  exportHandle,
  exportNames,
  isSellerFormat,
  MAX_EXPORT_CLAIMS,
  type SellerFormat,
} from "@/lib/marketplace/claim-export";
import { toAycdProfile, type ExportableProfile } from "@/lib/vault/aycd";
import { openCard } from "@/lib/vault/card-secrets";
import { fileResponse } from "@/lib/vault/export-file";
import { toShikariCsv } from "@/lib/vault/shikari";
import { toValorFile } from "@/lib/vault/valor";

/**
 * Buyers' checkout details for the seller's bot, as its profile file.
 *
 *   /api/marketplace/export?batch=<claim batch id>        one claim, from its own page
 *   /api/marketplace/export?batch=<id>&batch=<id>...      several in one file, from Open claims
 *   ...&format=valor | shikari                            that bot's own file instead of AYCD's
 *
 * One profile per win that's still waiting to be ordered and still holds its card. A claim ordered
 * or cancelled since the page loaded is left out rather than refused: it has been checked out, or
 * never will be, and the rest are still wanted.
 *
 * The SELLER's only -- not a full admin's either, like the card reveal: the where carries the
 * seller's own id, so a buyer, an admin, or anyone else gets a 404 for a batch that isn't on their
 * listings, and one slipped in among a seller's own adds nothing to the file.
 *
 * It DECRYPTS, so it's recorded in `vault_exports` before anything is, exactly like the profile
 * exports (scope "marketplace") -- a row per BUYER, so the table can still say whose card left.
 * The win's account email goes in the email field: the seller checks out on that account.
 */
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Each bot's file. AYCD's name leaves the bot out, as it did when it was the only one. */
const FILES: Record<
  SellerFormat,
  { prefix: string; extension: string; type: string; write: (profiles: ExportableProfile[]) => string }
> = {
  aycd: {
    prefix: "okie-marketplace",
    extension: "json",
    type: "application/json",
    write: (profiles) => JSON.stringify(profiles.map(toAycdProfile), null, 2),
  },
  valor: {
    prefix: "okie-marketplace-valor",
    extension: "json",
    type: "application/json",
    write: toValorFile,
  },
  shikari: {
    prefix: "okie-marketplace-shikari",
    extension: "csv",
    type: "text/csv; charset=utf-8",
    write: toShikariCsv,
  },
};

export async function GET(request: Request) {
  const viewer = await requireSeller();
  const params = new URL(request.url).searchParams;
  const batches = [...new Set(params.getAll("batch"))];
  if (batches.length === 0 || !batches.every((batch) => UUID.test(batch))) {
    return new Response("Not found.", { status: 404 });
  }
  if (batches.length > MAX_EXPORT_CLAIMS) {
    return new Response(`Too many claims at once: pick ${MAX_EXPORT_CLAIMS} or fewer.`, { status: 400 });
  }
  const format = params.get("format") ?? DEFAULT_SELLER_FORMAT;
  if (!isSellerFormat(format)) return new Response("Unknown format.", { status: 400 });

  const rows = await prisma.marketClaim.findMany({
    where: {
      batchId: { in: batches },
      status: "CLAIMED",
      cardErasedAt: null,
      listing: { sellerId: viewer.discordUserId },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      listing: { select: { siteKey: true, accountEmail: true } },
      buyer: { select: { username: true, globalName: true } },
    },
  });
  const claims = rows.flatMap(({ cardNumberEnc, cardCvvEnc, ...claim }) =>
    cardNumberEnc && cardCvvEnc ? [{ ...claim, sealed: { cardNumberEnc, cardCvvEnc } }] : [],
  );
  if (claims.length === 0) {
    return new Response(
      batches.length > 1
        ? "Nothing to export: every one of these claims is ordered or cancelled, or isn't on your listings."
        : "Nothing to export: every claim in this batch is ordered or cancelled, or it isn't on your listings.",
      { status: 404 },
    );
  }

  // Counted per buyer and retailer, which is how the table files an export.
  const records = new Map<string, { siteKey: string; targetDiscordId: string; profileCount: number }>();
  for (const { buyerId, listing } of claims) {
    const key = `${buyerId} ${listing.siteKey}`;
    const record = records.get(key);
    if (record) record.profileCount += 1;
    else records.set(key, { siteKey: listing.siteKey, targetDiscordId: buyerId, profileCount: 1 });
  }
  await prisma.vaultExport.createMany({
    data: [...records.values()].map((record) => ({
      ...record,
      actorDiscordId: viewer.discordUserId,
      format,
      scope: "marketplace",
      accountCount: 0,
    })),
  });

  const names = exportNames(claims.map((claim) => claim.buyer.username));
  const profiles: ExportableProfile[] = [];
  for (const [index, claim] of claims.entries()) {
    let card: { number: string; cvv: string };
    try {
      card = openCard(claim.sealed, "market_claim");
    } catch {
      // Named, so a seller exporting several knows whose to untick.
      const buyer = claim.buyer.globalName ?? claim.buyer.username;
      return new Response(`${buyer}'s card couldn't be decrypted. Ask them to change it on their claim.`, {
        status: 500,
      });
    }
    profiles.push({
      id: claim.id,
      siteKey: claim.listing.siteKey,
      name: names[index],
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
    });
  }

  // "juniper", or "target-5-buyers": a file of several says which retailer it's for.
  const buyers = new Set(claims.map((claim) => claim.buyerId)).size;
  const sites = new Set(claims.map((claim) => claim.listing.siteKey));
  const whose =
    buyers === 1
      ? exportHandle(claims[0].buyer.username)
      : [...(sites.size === 1 ? sites : []), `${buyers}-buyers`].join("-");
  const stamp = new Date().toISOString().slice(0, 10);
  const { prefix, extension, type, write } = FILES[format];
  return fileResponse(write(profiles), `${prefix}-${whose}-${stamp}.${extension}`, type);
}
