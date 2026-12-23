-- A raffle's set (2026-12-23): "30th Celebration", over a name like "ETB" that says little alone.
-- See Raffle.setName.
--
-- Every raffle on file whose product is on the product list, retired ones included, takes its
-- set. The rest have none until an admin types one in.

-- AlterTable
ALTER TABLE "raffles" ADD COLUMN     "set_name" TEXT;

UPDATE "raffles" r
SET "set_name" = p."set_name"
FROM "drop_products" p
WHERE p."site_key" = r."site_key" AND p."sku" = r."sku" AND p."set_name" <> '';
