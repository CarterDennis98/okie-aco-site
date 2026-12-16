-- Topps's SKU page: members sign up for what's being run there, as on Pokémon Center's. The
-- tables are already the ones that hold it; the one thing Topps needs is to post a product
-- before its page is up, so a product's link becomes optional. No existing row changes, and
-- every Target and Pokémon Center product still has to have one (product-input.ts,
-- pkc-input.ts).

-- AlterTable
ALTER TABLE "drop_products" ALTER COLUMN "url" DROP NOT NULL;
