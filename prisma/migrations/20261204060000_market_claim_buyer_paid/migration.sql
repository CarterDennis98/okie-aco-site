-- When the buyer said they'd paid the seller's fee ("Mark paid" on the claim), which DMs the
-- seller to check it arrived. fee_paid_at stays the seller's own word that it did.
ALTER TABLE "market_claims" ADD COLUMN "buyer_paid_at" TIMESTAMPTZ(3);
