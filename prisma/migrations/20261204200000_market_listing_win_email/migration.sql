-- The win email a listing was made from, when Fetch orders found it: a fingerprint of the email's
-- Message-ID, never the email. Null for listings typed in.
ALTER TABLE "market_listings" ADD COLUMN "win_email_key" TEXT;

-- One listing per win email per seller, so a double press can't list a win twice. Postgres keeps
-- NULLs distinct, so listings typed in never collide.
CREATE UNIQUE INDEX "market_listings_seller_id_win_email_key_key" ON "market_listings"("seller_id", "win_email_key");
