-- Where each claim's copy came from -- a profile, or an address and a card from the address book
-- -- so the buyer's later edits reach it: saving that profile, address or card re-copies it onto
-- every claim of theirs the seller hasn't ordered yet (lib/marketplace/claim-refresh.ts). Deleting
-- it unhooks the claim and leaves the copy as it was.
--
-- And when the buyer last picked what the seller checks out with, which the 14-day card erase
-- (api/bot/tick) now counts from instead of the claim's own age: a card picked again after an
-- erase was erased again within the hour.

-- AlterTable
ALTER TABLE "market_claims" ADD COLUMN     "checkout_chosen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "source_address_id" TEXT,
ADD COLUMN     "source_card_id" TEXT,
ADD COLUMN     "source_profile_id" TEXT;

-- CreateIndex
CREATE INDEX "market_claims_source_profile_id_idx" ON "market_claims"("source_profile_id");

-- CreateIndex
CREATE INDEX "market_claims_source_address_id_idx" ON "market_claims"("source_address_id");

-- CreateIndex
CREATE INDEX "market_claims_source_card_id_idx" ON "market_claims"("source_card_id");

-- AddForeignKey
ALTER TABLE "market_claims" ADD CONSTRAINT "market_claims_source_profile_id_fkey" FOREIGN KEY ("source_profile_id") REFERENCES "vault_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_claims" ADD CONSTRAINT "market_claims_source_address_id_fkey" FOREIGN KEY ("source_address_id") REFERENCES "saved_addresses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_claims" ADD CONSTRAINT "market_claims_source_card_id_fkey" FOREIGN KEY ("source_card_id") REFERENCES "saved_cards"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Claims made before today: picked when they were made, or when the buyer last changed what they
-- check out with -- not when this column was added.
UPDATE "market_claims" c
SET "checkout_chosen_at" = GREATEST(
  c."created_at",
  COALESCE(
    (SELECT max(e."at") FROM "market_claim_events" e WHERE e."claim_id" = c."id" AND e."kind" = 'card_changed'),
    c."created_at"
  )
);

-- Open claims made before today, linked to where their copy came from wherever that can be told
-- for certain. Nothing is copied here: a link only means the buyer's next save carries over. A
-- claim that can't be told stays unlinked, and the buyer can pick its profile again on the claim.
--
-- From a profile: the buyer's own profile with the login email the claim copied. An email is
-- unique per retailer, so it settles it unless the buyer uses one email at two retailers -- then
-- the profile's name, which ends the claim's label ("Target · carter - 2"), has to as well.
WITH candidates AS (
  SELECT
    c."id" AS claim_id,
    p."id" AS profile_id,
    right(c."source_label", length(p."name") + 3) = ' ' || chr(183) || ' ' || p."name" AS named
  FROM "market_claims" c
  JOIN "vault_profiles" p ON p."discord_user_id" = c."buyer_id"
  JOIN "vault_accounts" a ON a."id" = p."account_id"
  WHERE c."status" = 'CLAIMED'
    AND c."source_kind" = 'profile'
    AND a."email" = c."email"
),
picked AS (
  SELECT
    claim_id,
    CASE
      WHEN count(*) = 1 THEN min(profile_id)
      WHEN count(*) FILTER (WHERE named) = 1 THEN min(profile_id) FILTER (WHERE named)
    END AS profile_id
  FROM candidates
  GROUP BY claim_id
)
UPDATE "market_claims" c
SET "source_profile_id" = picked.profile_id
FROM picked
WHERE c."id" = picked.claim_id
  AND picked.profile_id IS NOT NULL;

-- From the address book: the one saved address holding exactly the address the claim copied, and
-- the one saved card with its brand, last four and expiry. Both, or neither.
WITH addresses AS (
  SELECT c."id" AS claim_id, min(s."id") AS address_id, count(*) AS n
  FROM "market_claims" c
  JOIN "saved_addresses" s ON s."discord_user_id" = c."buyer_id"
  WHERE c."status" = 'CLAIMED'
    AND c."source_kind" = 'address_book'
    AND s."first_name" = c."first_name"
    AND s."last_name" = c."last_name"
    AND s."phone" IS NOT DISTINCT FROM c."phone"
    AND s."ship_line1" = c."ship_line1"
    AND s."ship_line2" IS NOT DISTINCT FROM c."ship_line2"
    AND s."ship_city" = c."ship_city"
    AND s."ship_state" = c."ship_state"
    AND s."ship_postal_code" = c."ship_postal_code"
    AND s."ship_country" = c."ship_country"
    AND s."same_billing_and_shipping" = c."same_billing_and_shipping"
    AND s."bill_first_name" IS NOT DISTINCT FROM c."bill_first_name"
    AND s."bill_last_name" IS NOT DISTINCT FROM c."bill_last_name"
    AND s."bill_line1" IS NOT DISTINCT FROM c."bill_line1"
    AND s."bill_line2" IS NOT DISTINCT FROM c."bill_line2"
    AND s."bill_city" IS NOT DISTINCT FROM c."bill_city"
    AND s."bill_state" IS NOT DISTINCT FROM c."bill_state"
    AND s."bill_postal_code" IS NOT DISTINCT FROM c."bill_postal_code"
    AND s."bill_country" IS NOT DISTINCT FROM c."bill_country"
  GROUP BY c."id"
),
cards AS (
  SELECT c."id" AS claim_id, min(k."id") AS card_id, count(*) AS n
  FROM "market_claims" c
  JOIN "saved_cards" k ON k."discord_user_id" = c."buyer_id"
  WHERE c."status" = 'CLAIMED'
    AND c."source_kind" = 'address_book'
    AND k."card_brand" = c."card_brand"
    AND k."card_last4" = c."card_last4"
    AND k."card_exp_month" = c."card_exp_month"
    AND k."card_exp_year" = c."card_exp_year"
  GROUP BY c."id"
)
UPDATE "market_claims" c
SET "source_address_id" = a.address_id, "source_card_id" = k.card_id
FROM addresses a
JOIN cards k ON k.claim_id = a.claim_id
WHERE c."id" = a.claim_id
  AND a.n = 1
  AND k.n = 1;
