-- A listing's set, copied from the SKU list when the seller picks the product there: "ETB" means
-- nothing without "30th Celebration" in front of it.
ALTER TABLE "market_listings" ADD COLUMN "set_name" TEXT;

-- Listings already made from the SKU list take their product's set. Only local and test databases
-- have any: in production this table arrives in the same deploy, empty.
UPDATE "market_listings" AS l
SET "set_name" = p."set_name"
FROM "drop_products" AS p
WHERE p."site_key" = l."site_key" AND p."sku" = l."sku" AND l."set_name" IS NULL;
