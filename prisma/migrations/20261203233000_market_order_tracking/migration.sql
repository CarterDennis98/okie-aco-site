-- Order emails, as the real ones read: Target's preorders and the date an order is due, and how
-- far each seller's inbox has been read.
ALTER TABLE "market_claims" ADD COLUMN "preorder" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "market_claims" ADD COLUMN "estimate" TEXT;
ALTER TABLE "seller_mailboxes" ADD COLUMN "read_through" TEXT;
