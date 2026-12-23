-- What the retailer charges the buyer's card for a claim's order, tax and shipping included
-- (2026-12-23). See MarketClaim.orderTotalCents.
--
-- Null on every claim on file: their confirmations were read before this was kept, and an email
-- is never read twice. A seller can type one in on an order that hasn't been delivered.

-- AlterTable
ALTER TABLE "market_claims" ADD COLUMN     "order_total_cents" INTEGER;
