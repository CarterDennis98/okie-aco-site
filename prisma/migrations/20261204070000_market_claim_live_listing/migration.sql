-- A listing holds one claim at most that isn't CANCELLED. The claim flow already keeps it so --
-- it moves the listing from ACTIVE to CLAIMED under a row lock -- and this makes the database
-- refuse a second one too. Cancelled claims stay behind as history, so they're left out.
-- CreateIndex
CREATE UNIQUE INDEX "market_claims_live_listing_key" ON "market_claims"("listing_id") WHERE (status <> 'CANCELLED');
