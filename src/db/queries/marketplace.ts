import "server-only";

import { prisma } from "@/db/client";
import type { ClaimStatus, ListingStatus } from "@/generated/prisma/enums";
import type { Viewer } from "@/lib/auth/guard";
import { shipTo, type RaffleRef, type ShipTo } from "@/lib/marketplace/address-limit";
import { MARKET_SITES } from "@/lib/marketplace/listing-input";
import { openClaims, type OpenClaim } from "@/lib/marketplace/open-claims";
import { searchTerms } from "@/lib/products/sets";
import { addressTitle } from "@/lib/vault/address-book";
import { isExpired, maskedLabel } from "@/lib/vault/card";

/**
 * Reads for the Marketplace.
 *
 * The market itself is public to every member: what's for sale, by whom, for what fee. A CLAIM
 * is private to its two sides -- the buyer, and the seller whose listing it is -- because it
 * holds the buyer's name, address and card; every claim read carries that predicate, so a
 * guessed id is a missing one. Nothing here selects a card envelope; whether one is still held
 * is answered as a boolean, and the number comes out only through a logged reveal or export.
 */

const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** A member as a page names them: their display name, and their Discord username to find them by. */
type Person = { name: string; username: string | null };

async function peopleOf(ids: readonly string[]): Promise<Map<string, Person>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await prisma.discordMember.findMany({
    where: { discordUserId: { in: unique } },
    select: { discordUserId: true, username: true, globalName: true },
  });
  const found = new Map(
    rows.map((r) => [r.discordUserId, { name: r.globalName ?? r.username, username: r.username }]),
  );
  return new Map(unique.map((id) => [id, found.get(id) ?? { name: id, username: null }]));
}

async function namesOf(ids: readonly string[]): Promise<Map<string, string>> {
  const people = await peopleOf(ids);
  return new Map([...people].map(([id, person]) => [id, person.name]));
}

const LISTING_SELECT = {
  id: true,
  sellerId: true,
  siteKey: true,
  name: true,
  setName: true,
  sku: true,
  url: true,
  imageUrl: true,
  qty: true,
  priceCents: true,
  feeCents: true,
  deadline: true,
  note: true,
  batchId: true,
  status: true,
  createdAt: true,
} as const;

type ListingRow = {
  id: string;
  sellerId: string;
  siteKey: string;
  name: string;
  setName: string | null;
  sku: string | null;
  url: string | null;
  imageUrl: string | null;
  qty: number;
  priceCents: number;
  feeCents: number;
  deadline: Date;
  note: string | null;
  batchId: string;
  status: ListingStatus;
  createdAt: Date;
};

/**
 * Identical wins posted together, shown as one card: "4 available". Keyed on the batch AND the
 * terms, so a batch whose listings were relisted or edited apart never shows one fee for wins
 * that carry another -- and a claim names the exact terms it saw (claimListings).
 */
export type ListingGroup = {
  key: string;
  batchId: string;
  sellerId: string;
  sellerName: string;
  siteKey: string;
  name: string;
  setName: string | null;
  sku: string | null;
  url: string | null;
  imageUrl: string | null;
  qty: number;
  priceCents: number;
  feeCents: number;
  deadline: Date;
  note: string | null;
  createdAt: Date;
  /** The listings in the group, oldest first. */
  listingIds: string[];
  count: number;
};

export function groupKey(row: Pick<ListingRow, "batchId" | "feeCents" | "priceCents" | "qty" | "deadline" | "name">) {
  return [row.batchId, row.feeCents, row.priceCents, row.qty, row.deadline.toISOString(), row.name].join("|");
}

function groupListings(rows: ListingRow[], names: Map<string, string>): ListingGroup[] {
  const groups = new Map<string, ListingGroup>();
  for (const row of rows) {
    const key = groupKey(row);
    const group = groups.get(key);
    if (group) {
      group.listingIds.push(row.id);
      group.count += 1;
      continue;
    }
    groups.set(key, {
      key,
      batchId: row.batchId,
      sellerId: row.sellerId,
      sellerName: names.get(row.sellerId) ?? row.sellerId,
      siteKey: row.siteKey,
      name: row.name,
      setName: row.setName,
      sku: row.sku,
      url: row.url,
      imageUrl: row.imageUrl,
      qty: row.qty,
      priceCents: row.priceCents,
      feeCents: row.feeCents,
      deadline: row.deadline,
      note: row.note,
      createdAt: row.createdAt,
      listingIds: [row.id],
      count: 1,
    });
  }
  return [...groups.values()];
}

export type MarketFilter = { siteKey?: string; q?: string; sellerId?: string };

function matches(group: ListingGroup, filter: MarketFilter): boolean {
  if (filter.siteKey && group.siteKey !== filter.siteKey) return false;
  if (filter.sellerId && group.sellerId !== filter.sellerId) return false;
  const terms = searchTerms(filter.q ?? "");
  if (terms.length === 0) return true;
  const haystack = fold(`${group.setName ?? ""} ${group.name} ${group.sku ?? ""} ${group.sellerName}`);
  return terms.every((term) => haystack.includes(term));
}

/** What's for sale: open listings, soonest deadline first. */
export async function getMarket(filter: MarketFilter = {}, now: Date = new Date()): Promise<ListingGroup[]> {
  const rows = await prisma.marketListing.findMany({
    where: { status: "ACTIVE", deadline: { gt: now } },
    orderBy: [{ deadline: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: LISTING_SELECT,
  });
  const names = await namesOf(rows.map((r) => r.sellerId));
  return groupListings(rows, names).filter((group) => matches(group, filter));
}

/** The sellers with something for sale, for the seller filter. */
export async function getMarketSellers(now: Date = new Date()): Promise<{ id: string; name: string }[]> {
  const rows = await prisma.marketListing.findMany({
    where: { status: "ACTIVE", deadline: { gt: now } },
    distinct: ["sellerId"],
    select: { sellerId: true },
  });
  const names = await namesOf(rows.map((r) => r.sellerId));
  return [...names.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The archive: wins that closed unclaimed, and ones their seller took down. The last 60 days,
 * newest deadline first.
 */
export async function getArchive(filter: MarketFilter = {}, now: Date = new Date()): Promise<ListingGroup[]> {
  const since = new Date(now.getTime() - 60 * 86_400_000);
  const rows = await prisma.marketListing.findMany({
    where: {
      deadline: { gt: since },
      OR: [{ status: "WITHDRAWN" }, { status: "ACTIVE", deadline: { lte: now } }],
    },
    orderBy: [{ deadline: "desc" }, { createdAt: "asc" }, { id: "asc" }],
    take: 500,
    select: LISTING_SELECT,
  });
  const names = await namesOf(rows.map((r) => r.sellerId));
  return groupListings(rows, names).filter((group) => matches(group, filter));
}

// ---------------------------------------------------------------------------------------------
// A seller's own

export type SellerListing = {
  id: string;
  accountEmail: string | null;
  status: ListingStatus;
  deadline: Date;
  /** The claim holding it, when one does. */
  claim: {
    id: string;
    batchId: string;
    buyerName: string;
    status: ClaimStatus;
    feeCents: number;
    feePaid: boolean;
    /** The buyer said they'd paid it ("Mark paid"), and the seller hasn't confirmed it yet. */
    buyerPaid: boolean;
  } | null;
};

export type SellerBatch = {
  batchId: string;
  siteKey: string;
  name: string;
  setName: string | null;
  sku: string | null;
  url: string | null;
  imageUrl: string | null;
  qty: number;
  priceCents: number;
  feeCents: number;
  deadline: Date;
  note: string | null;
  createdAt: Date;
  listings: SellerListing[];
};

/**
 * Everything a seller has listed in the last 60 days, a batch at a time, with each win's state
 * and who holds it. The terms shown are the batch's newest listing's -- an edit changes every
 * unclaimed one together.
 */
export async function getSellerBatches(sellerId: string, now: Date = new Date()): Promise<SellerBatch[]> {
  const since = new Date(now.getTime() - 60 * 86_400_000);
  const rows = await prisma.marketListing.findMany({
    where: { sellerId, OR: [{ createdAt: { gt: since } }, { status: { in: ["ACTIVE", "CLAIMED"] } }] },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 500,
    select: {
      ...LISTING_SELECT,
      accountEmail: true,
      updatedAt: true,
      claims: {
        where: { status: { not: "CANCELLED" } },
        select: {
          id: true,
          batchId: true,
          buyerId: true,
          status: true,
          feeCents: true,
          feePaidAt: true,
          buyerPaidAt: true,
        },
        take: 1,
      },
    },
  });
  const names = await namesOf(rows.flatMap((r) => r.claims.map((c) => c.buyerId)));

  const batches = new Map<string, SellerBatch>();
  // When each batch's shown terms were last changed: the newest listing's speak for it.
  const newest = new Map<string, Date>();
  for (const row of rows) {
    const claim = row.claims[0];
    const listing: SellerListing = {
      id: row.id,
      accountEmail: row.accountEmail,
      status: row.status,
      deadline: row.deadline,
      claim: claim
        ? {
            id: claim.id,
            batchId: claim.batchId,
            buyerName: names.get(claim.buyerId) ?? claim.buyerId,
            status: claim.status,
            feeCents: claim.feeCents,
            feePaid: Boolean(claim.feePaidAt),
            buyerPaid: Boolean(claim.buyerPaidAt) && !claim.feePaidAt,
          }
        : null,
    };
    const batch = batches.get(row.batchId);
    if (!batch) {
      batches.set(row.batchId, {
        batchId: row.batchId,
        siteKey: row.siteKey,
        name: row.name,
        setName: row.setName,
        sku: row.sku,
        url: row.url,
        imageUrl: row.imageUrl,
        qty: row.qty,
        priceCents: row.priceCents,
        feeCents: row.feeCents,
        deadline: row.deadline,
        note: row.note,
        createdAt: row.createdAt,
        listings: [listing],
      });
      newest.set(row.batchId, row.updatedAt);
      continue;
    }
    batch.listings.push(listing);
    if (row.updatedAt > (newest.get(row.batchId) ?? row.updatedAt)) {
      newest.set(row.batchId, row.updatedAt);
      Object.assign(batch, {
        name: row.name,
        setName: row.setName,
        sku: row.sku,
        url: row.url,
        imageUrl: row.imageUrl,
        qty: row.qty,
        priceCents: row.priceCents,
        feeCents: row.feeCents,
        deadline: row.deadline,
        note: row.note,
      });
    }
  }
  return [...batches.values()].map((batch) => {
    // Oldest win first inside a batch, the order they were typed in.
    batch.listings.reverse();
    return batch;
  });
}

// ---------------------------------------------------------------------------------------------
// Claims

const CLAIM_SELECT = {
  id: true,
  batchId: true,
  buyerId: true,
  feeCents: true,
  feePaidAt: true,
  buyerPaidAt: true,
  status: true,
  orderNumber: true,
  orderedAt: true,
  shippedAt: true,
  deliveredAt: true,
  cancelledAt: true,
  cancelReason: true,
  carrier: true,
  trackingNumber: true,
  trackingUrl: true,
  preorder: true,
  estimate: true,
  lastCheckedAt: true,
  checkNote: true,
  sourceLabel: true,
  sourceProfileId: true,
  sourceAddressId: true,
  sourceCardId: true,
  cardBrand: true,
  cardLast4: true,
  cardErasedAt: true,
  createdAt: true,
  listing: {
    select: {
      id: true,
      sellerId: true,
      siteKey: true,
      name: true,
      setName: true,
      sku: true,
      url: true,
      imageUrl: true,
      qty: true,
      priceCents: true,
      accountEmail: true,
      batchId: true,
      deadline: true,
    },
  },
} as const;

export type ClaimRow = {
  id: string;
  batchId: string;
  buyerId: string;
  buyerName: string;
  sellerId: string;
  sellerName: string;
  feeCents: number;
  /** The seller's word that the fee arrived. */
  feePaidAt: Date | null;
  /** The buyer's word that they sent it ("Mark paid"). */
  buyerPaidAt: Date | null;
  status: ClaimStatus;
  orderNumber: string | null;
  orderedAt: Date | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  /** Target called it a preorder in its emails. */
  preorder: boolean;
  /** When it's due, as the latest order email put it: "Arrives Thu, Nov 12". */
  estimate: string | null;
  lastCheckedAt: Date | null;
  checkNote: string | null;
  sourceLabel: string;
  /** "Visa ···· 4242" */
  cardLabel: string;
  /** False once the seller has ordered, or the claim was cancelled: the number is gone. */
  cardHeld: boolean;
  /**
   * The buyer's edits to what it was copied from reach it until it's ordered (claim-refresh.ts).
   * False for a claim from before that whose source couldn't be told, or once it's deleted.
   * Where it came from stays on the server: it's the buyer's vault, not the seller's business.
   */
  followsSource: boolean;
  createdAt: Date;
  listing: {
    id: string;
    siteKey: string;
    name: string;
    setName: string | null;
    sku: string | null;
    url: string | null;
    imageUrl: string | null;
    qty: number;
    priceCents: number;
    /** The seller's own account it was won on. Null for the buyer: it's the seller's. */
    accountEmail: string | null;
    /** The listing's "claim and pay by": the raffle's own deadline, so the fee is due by then. */
    deadline: Date;
  };
};

type RawClaim = {
  id: string;
  batchId: string;
  buyerId: string;
  feeCents: number;
  feePaidAt: Date | null;
  buyerPaidAt: Date | null;
  status: ClaimStatus;
  orderNumber: string | null;
  orderedAt: Date | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  /** Target called it a preorder in its emails. */
  preorder: boolean;
  /** When it's due, as the latest order email put it: "Arrives Thu, Nov 12". */
  estimate: string | null;
  lastCheckedAt: Date | null;
  checkNote: string | null;
  sourceLabel: string;
  sourceProfileId: string | null;
  sourceAddressId: string | null;
  sourceCardId: string | null;
  cardBrand: string;
  cardLast4: string;
  cardErasedAt: Date | null;
  createdAt: Date;
  listing: {
    id: string;
    sellerId: string;
    siteKey: string;
    name: string;
    setName: string | null;
    sku: string | null;
    url: string | null;
    imageUrl: string | null;
    qty: number;
    priceCents: number;
    accountEmail: string | null;
    batchId: string;
    deadline: Date;
  };
};

function toClaimRow(raw: RawClaim, names: Map<string, string>, viewerId: string, isAdmin: boolean): ClaimRow {
  const { listing, cardBrand, cardLast4, cardErasedAt, sourceProfileId, sourceAddressId, sourceCardId, ...rest } = raw;
  const sellerSide = listing.sellerId === viewerId || isAdmin;
  return {
    ...rest,
    buyerName: names.get(raw.buyerId) ?? raw.buyerId,
    sellerId: listing.sellerId,
    sellerName: names.get(listing.sellerId) ?? listing.sellerId,
    cardLabel: maskedLabel(cardBrand, cardLast4),
    cardHeld: !cardErasedAt,
    // An address-book copy needs both halves to follow: claim-refresh.ts reads them together.
    followsSource: Boolean(sourceProfileId || (sourceAddressId && sourceCardId)),
    listing: {
      id: listing.id,
      siteKey: listing.siteKey,
      name: listing.name,
      setName: listing.setName,
      sku: listing.sku,
      url: listing.url,
      imageUrl: listing.imageUrl,
      qty: listing.qty,
      priceCents: listing.priceCents,
      accountEmail: sellerSide ? listing.accountEmail : null,
      deadline: listing.deadline,
    },
  };
}

/** A buyer's claims, newest first. */
export async function getBuyerClaims(buyerId: string): Promise<ClaimRow[]> {
  const rows = await prisma.marketClaim.findMany({
    where: { buyerId },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 200,
    select: CLAIM_SELECT,
  });
  const names = await namesOf(rows.flatMap((r) => [r.buyerId, r.listing.sellerId]));
  return rows.map((row) => toClaimRow(row, names, buyerId, false));
}

/** A claim as the operator's All claims tab lists it: who, what, and when -- no checkout details. */
export type OverseenClaimRow = {
  id: string;
  batchId: string;
  buyerId: string;
  buyerName: string;
  sellerId: string;
  sellerName: string;
  status: ClaimStatus;
  feeCents: number;
  createdAt: Date;
  buyerPaidAt: Date | null;
  feePaidAt: Date | null;
  orderedAt: Date | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  deadline: Date;
  listing: { siteKey: string; name: string; setName: string | null; qty: number };
};

/**
 * Everyone's claims, newest first, for the operator's All claims tab (the page checks who's
 * asking). Never the card, address or account: only enough to follow how each one is going.
 */
export async function getAllClaims(take = 1000): Promise<OverseenClaimRow[]> {
  const rows = await prisma.marketClaim.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take,
    select: {
      id: true,
      batchId: true,
      buyerId: true,
      status: true,
      feeCents: true,
      createdAt: true,
      buyerPaidAt: true,
      feePaidAt: true,
      orderedAt: true,
      shippedAt: true,
      deliveredAt: true,
      cancelledAt: true,
      cancelReason: true,
      listing: { select: { sellerId: true, siteKey: true, name: true, setName: true, qty: true, deadline: true } },
    },
  });
  const names = await namesOf(rows.flatMap((row) => [row.buyerId, row.listing.sellerId]));
  return rows.map(({ listing, ...row }) => ({
    ...row,
    buyerName: names.get(row.buyerId) ?? row.buyerId,
    sellerId: listing.sellerId,
    sellerName: names.get(listing.sellerId) ?? listing.sellerId,
    deadline: listing.deadline,
    listing: { siteKey: listing.siteKey, name: listing.name, setName: listing.setName, qty: listing.qty },
  }));
}

/** Claims still waiting on the seller's order with their raffle's deadline gone, for the operator's tab. */
export async function getOverdueClaimCount(now: Date): Promise<number> {
  return prisma.marketClaim.count({ where: { status: "CLAIMED", listing: { deadline: { lte: now } } } });
}

/**
 * A seller's claims still waiting to be ordered, a row per purchase, for their Selling tab's Open
 * claims: who bought what, and whether their fee is in. No checkout details -- those are on each
 * claim's page, and in the export.
 */
export async function getOpenClaims(sellerId: string, now: Date = new Date()): Promise<OpenClaim[]> {
  const rows = await prisma.marketClaim.findMany({
    where: { status: "CLAIMED", listing: { sellerId } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      batchId: true,
      buyerId: true,
      feePaidAt: true,
      buyerPaidAt: true,
      cardErasedAt: true,
      buyer: { select: { username: true, globalName: true } },
      listing: { select: { siteKey: true, name: true, setName: true, qty: true, deadline: true } },
    },
  });
  return openClaims(rows, now);
}

/** How many of a seller's claims still need them: unpaid fees, or paid and not yet ordered. */
export async function getSellerTodoCount(sellerId: string): Promise<number> {
  return prisma.marketClaim.count({
    where: { status: "CLAIMED", listing: { sellerId } },
  });
}

/** Claims made together, for their page: the buyer's, the seller's, or any for a full admin. */
export type ClaimBatch = {
  batchId: string;
  buyerId: string;
  buyerName: string;
  /** Their Discord username, for the other side to find them by. Null without a member row. */
  buyerUsername: string | null;
  sellerId: string;
  sellerName: string;
  sellerUsername: string | null;
  viewerIs: "buyer" | "seller" | "admin";
  claims: ClaimRow[];
  /**
   * The checkout details the buyer chose, as the seller needs them: one entry per different set
   * (a buyer can pick a profile per win), with the wins each is for, in win order. Cancelled
   * wins left out. Seller and admin only; null for the buyer.
   */
  checkouts: ClaimCheckoutGroup[] | null;
  events: { claimId: string; at: Date; kind: string; detail: string | null; source: string }[];
};

export type ClaimCheckoutGroup = {
  /** The claims (wins) checked out with it, in the page's order. */
  claimIds: string[];
  sourceLabel: string;
  checkout: ClaimCheckout;
};

export type ClaimCheckout = {
  email: string | null;
  firstName: string;
  lastName: string;
  phone: string | null;
  shipLine1: string;
  shipLine2: string | null;
  shipCity: string;
  shipState: string;
  shipPostalCode: string;
  shipCountry: string;
  sameBillingAndShipping: boolean;
  billFirstName: string | null;
  billLastName: string | null;
  billLine1: string | null;
  billLine2: string | null;
  billCity: string | null;
  billState: string | null;
  billPostalCode: string | null;
  billCountry: string | null;
  cardBrand: string;
  cardLast4: string;
  cardExpMonth: string;
  cardExpYear: string;
};

export async function getClaimBatchFor(
  batchId: string,
  viewer: Pick<Viewer, "discordUserId" | "isAdmin">,
): Promise<ClaimBatch | null> {
  const rows = await prisma.marketClaim.findMany({
    where: viewer.isAdmin
      ? { batchId }
      : {
          batchId,
          OR: [{ buyerId: viewer.discordUserId }, { listing: { sellerId: viewer.discordUserId } }],
        },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      ...CLAIM_SELECT,
      email: true,
      firstName: true,
      lastName: true,
      phone: true,
      shipLine1: true,
      shipLine2: true,
      shipCity: true,
      shipState: true,
      shipPostalCode: true,
      shipCountry: true,
      sameBillingAndShipping: true,
      billFirstName: true,
      billLastName: true,
      billLine1: true,
      billLine2: true,
      billCity: true,
      billState: true,
      billPostalCode: true,
      billCountry: true,
      cardExpMonth: true,
      cardExpYear: true,
      events: { orderBy: { at: "asc" }, select: { claimId: true, at: true, kind: true, detail: true, source: true } },
    },
  });
  if (rows.length === 0) return null;

  const first = rows[0];
  const sellerId = first.listing.sellerId;
  const viewerIs =
    first.buyerId === viewer.discordUserId ? "buyer" : sellerId === viewer.discordUserId ? "seller" : "admin";
  const people = await peopleOf([first.buyerId, sellerId]);
  const names = new Map([...people].map(([id, person]) => [id, person.name]));

  // Each claim holds its own copy -- a profile per win, or one for all -- so wins with the same
  // details are shown once, and wins with different ones apart.
  const groups = new Map<string, ClaimCheckoutGroup>();
  if (viewerIs !== "buyer") {
    for (const row of rows) {
      if (row.status === "CANCELLED") continue;
      const checkout: ClaimCheckout = {
        email: row.email,
        firstName: row.firstName,
        lastName: row.lastName,
        phone: row.phone,
        shipLine1: row.shipLine1,
        shipLine2: row.shipLine2,
        shipCity: row.shipCity,
        shipState: row.shipState,
        shipPostalCode: row.shipPostalCode,
        shipCountry: row.shipCountry,
        sameBillingAndShipping: row.sameBillingAndShipping,
        billFirstName: row.billFirstName,
        billLastName: row.billLastName,
        billLine1: row.billLine1,
        billLine2: row.billLine2,
        billCity: row.billCity,
        billState: row.billState,
        billPostalCode: row.billPostalCode,
        billCountry: row.billCountry,
        cardBrand: row.cardBrand,
        cardLast4: row.cardLast4,
        cardExpMonth: row.cardExpMonth,
        cardExpYear: row.cardExpYear,
      };
      const key = JSON.stringify([row.sourceLabel, checkout]);
      const group = groups.get(key);
      if (group) group.claimIds.push(row.id);
      else groups.set(key, { claimIds: [row.id], sourceLabel: row.sourceLabel, checkout });
    }
  }

  return {
    batchId,
    buyerId: first.buyerId,
    buyerName: names.get(first.buyerId) ?? first.buyerId,
    buyerUsername: people.get(first.buyerId)?.username ?? null,
    sellerId,
    sellerName: names.get(sellerId) ?? sellerId,
    sellerUsername: people.get(sellerId)?.username ?? null,
    viewerIs,
    claims: rows.map((row) => toClaimRow(row, names, viewer.discordUserId, viewer.isAdmin)),
    checkouts: viewerIs === "buyer" ? null : [...groups.values()],
    events: rows.flatMap((row) => row.events).sort((a, b) => a.at.getTime() - b.at.getTime()),
  };
}

// ---------------------------------------------------------------------------------------------
// What a buyer can check out with

export type CheckoutChoice =
  | {
      kind: "profile";
      id: string;
      siteKey: string;
      label: string;
      detail: string;
      /** Where it ships, for the per-address warning (address-limit.ts). */
      ship: ShipTo;
      cardLabel: string;
      cardExpired: boolean;
      active: boolean;
    }
  | { kind: "address"; id: string; label: string; detail: string; ship: ShipTo }
  | { kind: "card"; id: string; label: string; cardExpired: boolean };

/** The buyer's profiles, and their address book's addresses and cards, as the claim dialog lists them. */
export async function getCheckoutChoices(discordUserId: string): Promise<CheckoutChoice[]> {
  const [profiles, addresses, cards] = await Promise.all([
    prisma.vaultProfile.findMany({
      where: { discordUserId },
      orderBy: [{ siteKey: "asc" }, { name: "asc" }],
      select: {
        id: true,
        siteKey: true,
        name: true,
        active: true,
        firstName: true,
        lastName: true,
        shipLine1: true,
        shipLine2: true,
        shipCity: true,
        shipState: true,
        shipPostalCode: true,
        cardBrand: true,
        cardLast4: true,
        cardExpMonth: true,
        cardExpYear: true,
      },
    }),
    prisma.savedAddress.findMany({
      where: { discordUserId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        label: true,
        firstName: true,
        lastName: true,
        shipLine1: true,
        shipLine2: true,
        shipCity: true,
        shipState: true,
        shipPostalCode: true,
      },
    }),
    prisma.savedCard.findMany({
      where: { discordUserId },
      orderBy: { createdAt: "asc" },
      select: { id: true, label: true, cardBrand: true, cardLast4: true, cardExpMonth: true, cardExpYear: true },
    }),
  ]);
  return [
    ...profiles.map(
      (p): CheckoutChoice => ({
        kind: "profile",
        id: p.id,
        siteKey: p.siteKey,
        label: p.name,
        detail: `${p.firstName} ${p.lastName} · ${p.shipLine1}, ${p.shipCity}, ${p.shipState}`,
        ship: shipTo(p),
        cardLabel: maskedLabel(p.cardBrand, p.cardLast4),
        cardExpired: isExpired(p.cardExpMonth, p.cardExpYear),
        active: p.active,
      }),
    ),
    ...addresses.map(
      (a): CheckoutChoice => ({
        kind: "address",
        id: a.id,
        label: addressTitle(a),
        detail: `${a.firstName} ${a.lastName} · ${a.shipLine1}, ${a.shipCity}, ${a.shipState}`,
        ship: shipTo(a),
      }),
    ),
    ...cards.map(
      (c): CheckoutChoice => ({
        kind: "card",
        id: c.id,
        label: c.label ? `${c.label} · ${maskedLabel(c.cardBrand, c.cardLast4)}` : maskedLabel(c.cardBrand, c.cardLast4),
        cardExpired: isExpired(c.cardExpMonth, c.cardExpYear),
      }),
    ),
  ];
}

/** A buyer's claimed win, as the per-address warning counts it: what it is, and where it ships. */
export type Shipment = RaffleRef & ShipTo & { claimId: string };

/**
 * The buyer's wins not cancelled, on listings closing at or after `since`: what each is and
 * where it ships, for the per-address warning (address-limit.ts) to count.
 */
export async function getBuyerShipments(buyerId: string, since: Date): Promise<Shipment[]> {
  const rows = await prisma.marketClaim.findMany({
    where: { buyerId, status: { not: "CANCELLED" }, listing: { deadline: { gte: since } } },
    select: {
      id: true,
      shipLine1: true,
      shipLine2: true,
      shipCity: true,
      shipState: true,
      shipPostalCode: true,
      listing: { select: { siteKey: true, sku: true, name: true, deadline: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  return rows.map((row) => ({ claimId: row.id, ...row.listing, ...shipTo(row) }));
}

// ---------------------------------------------------------------------------------------------
// Products a seller can pick from

export type ProductChoice = {
  siteKey: string;
  name: string;
  /** Its set on the SKU list -- "30th Celebration". A raffle has one only if its SKU is there too. */
  setName: string | null;
  sku: string;
  url: string;
  imageUrl: string | null;
  priceCents: number | null;
  /** Where it came from: the SKU list, or a raffle. */
  from: "sku" | "raffle";
};

/**
 * The listing form's product search: the SKU list and Live Raffles on the Marketplace's
 * retailers, newest raffles first. Free text is always allowed besides.
 */
export async function getProductChoices(now: Date = new Date()): Promise<ProductChoice[]> {
  const recent = new Date(now.getTime() - 45 * 86_400_000);
  const sites = MARKET_SITES.map((site) => site.key);
  const [raffles, products] = await Promise.all([
    prisma.raffle.findMany({
      where: { siteKey: { in: sites }, dueAt: { gt: recent } },
      orderBy: { dueAt: "desc" },
      select: { siteKey: true, name: true, sku: true, url: true, imageUrl: true, priceCents: true },
    }),
    prisma.dropProduct.findMany({
      where: { siteKey: { in: sites } },
      orderBy: [{ active: "desc" }, { createdAt: "desc" }],
      take: 1000,
      select: { siteKey: true, name: true, setName: true, sku: true, url: true, imageUrl: true, priceCents: true },
    }),
  ]);
  // A raffle names no set; one for a product on the SKU list takes that product's.
  const setOf = new Map(products.map((p) => [`${p.siteKey}:${p.sku}`, p.setName]));
  const seen = new Set<string>();
  const choices: ProductChoice[] = [];
  for (const [from, rows] of [
    ["raffle", raffles.map((row) => ({ ...row, setName: setOf.get(`${row.siteKey}:${row.sku}`) ?? null }))],
    ["sku", products],
  ] as const) {
    for (const row of rows) {
      const key = `${row.siteKey}:${row.sku}`;
      if (seen.has(key)) continue;
      seen.add(key);
      choices.push({ ...row, url: row.url ?? "", from });
    }
  }
  return choices;
}

// ---------------------------------------------------------------------------------------------
// Order-tracking mailboxes

export type SellerMailboxRow = {
  id: string;
  email: string;
  imapHost: string;
  verifiedAt: Date | null;
  lastCheckedAt: Date | null;
  lastError: string | null;
};

/** A seller's connected inboxes, oldest first -- never a password. */
export async function getSellerMailboxes(sellerId: string): Promise<SellerMailboxRow[]> {
  return prisma.sellerMailbox.findMany({
    where: { sellerId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, email: true, imapHost: true, verifiedAt: true, lastCheckedAt: true, lastError: true },
  });
}

/**
 * What a claim page says about its seller's inboxes: whether any is connected, when they were
 * last read (together, so the latest), and whether one is failing.
 */
export function mailboxStatus(rows: SellerMailboxRow[]): { lastCheckedAt: Date | null; failing: boolean } | null {
  if (rows.length === 0) return null;
  const times = rows.map((r) => r.lastCheckedAt?.getTime() ?? 0).filter((t) => t > 0);
  return {
    lastCheckedAt: times.length ? new Date(Math.max(...times)) : null,
    failing: rows.some((r) => r.lastError),
  };
}
