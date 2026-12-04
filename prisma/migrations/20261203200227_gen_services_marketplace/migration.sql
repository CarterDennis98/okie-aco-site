-- CreateEnum
CREATE TYPE "gen_email_source" AS ENUM ('HME', 'OWN');

-- CreateEnum
CREATE TYPE "gen_status" AS ENUM ('OPEN', 'CLAIMED', 'PAID', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "gen_special_kind" AS ENUM ('BUNDLE_PRICE', 'PERCENT_OFF', 'AMOUNT_OFF');

-- CreateEnum
CREATE TYPE "listing_status" AS ENUM ('ACTIVE', 'CLAIMED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "claim_status" AS ENUM ('CLAIMED', 'ORDERED', 'SHIPPED', 'DELIVERED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "vault_entity" ADD VALUE 'GEN_REQUEST';
ALTER TYPE "vault_entity" ADD VALUE 'MARKET_CLAIM';
ALTER TYPE "vault_entity" ADD VALUE 'SELLER_MAILBOX';

-- CreateTable
CREATE TABLE "staff_payments" (
    "discord_user_id" TEXT NOT NULL,
    "handles" JSONB NOT NULL,
    "note" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_payments_pkey" PRIMARY KEY ("discord_user_id")
);

-- CreateTable
CREATE TABLE "discord_dms" (
    "id" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "status" "delivery_status" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "message_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "discord_dms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gen_pricing" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "hme_cents" INTEGER NOT NULL,
    "target_cents" INTEGER NOT NULL,
    "pkc_cents" INTEGER NOT NULL,
    "max_emails" INTEGER NOT NULL,
    "updated_by" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gen_pricing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gen_specials" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "requires_hme" BOOLEAN NOT NULL,
    "requires_target" BOOLEAN NOT NULL,
    "requires_pkc" BOOLEAN NOT NULL,
    "min_emails" INTEGER NOT NULL,
    "kind" "gen_special_kind" NOT NULL,
    "value" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gen_specials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gen_requests" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "discord_user_id" TEXT NOT NULL,
    "email_source" "gen_email_source" NOT NULL,
    "email_count" INTEGER NOT NULL,
    "own_emails" TEXT,
    "wants_target" BOOLEAN NOT NULL,
    "wants_pkc" BOOLEAN NOT NULL,
    "note" TEXT,
    "hme_unit_cents" INTEGER NOT NULL,
    "target_unit_cents" INTEGER NOT NULL,
    "pkc_unit_cents" INTEGER NOT NULL,
    "subtotal_cents" INTEGER NOT NULL,
    "discount_cents" INTEGER NOT NULL DEFAULT 0,
    "total_cents" INTEGER NOT NULL,
    "special_name" TEXT,
    "status" "gen_status" NOT NULL DEFAULT 'OPEN',
    "claimed_by" TEXT,
    "claimed_at" TIMESTAMPTZ(3),
    "paid_at" TIMESTAMPTZ(3),
    "paid_marked_by" TEXT,
    "completed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by" TEXT,
    "cancel_reason" TEXT,
    "hme_emails" TEXT,
    "hme_delivered" INTEGER NOT NULL DEFAULT 0,
    "target_accounts_enc" TEXT,
    "target_delivered" INTEGER NOT NULL DEFAULT 0,
    "pkc_done_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gen_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_listings" (
    "id" TEXT NOT NULL,
    "seller_id" TEXT NOT NULL,
    "site_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "url" TEXT,
    "image_url" TEXT,
    "qty" INTEGER NOT NULL,
    "price_cents" INTEGER NOT NULL,
    "fee_cents" INTEGER NOT NULL,
    "deadline" TIMESTAMPTZ(3) NOT NULL,
    "note" TEXT,
    "account_email" TEXT,
    "batch_id" TEXT NOT NULL,
    "status" "listing_status" NOT NULL DEFAULT 'ACTIVE',
    "deadline_warned_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "market_listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_claims" (
    "id" TEXT NOT NULL,
    "listing_id" TEXT NOT NULL,
    "buyer_id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "fee_cents" INTEGER NOT NULL,
    "fee_paid_at" TIMESTAMPTZ(3),
    "fee_paid_marked_by" TEXT,
    "source_kind" TEXT NOT NULL,
    "source_label" TEXT NOT NULL,
    "email" TEXT,
    "first_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "phone" TEXT,
    "ship_line1" TEXT NOT NULL,
    "ship_line2" TEXT,
    "ship_city" TEXT NOT NULL,
    "ship_state" TEXT NOT NULL,
    "ship_postal_code" TEXT NOT NULL,
    "ship_country" TEXT NOT NULL DEFAULT 'US',
    "same_billing_and_shipping" BOOLEAN NOT NULL DEFAULT true,
    "bill_first_name" TEXT,
    "bill_last_name" TEXT,
    "bill_line1" TEXT,
    "bill_line2" TEXT,
    "bill_city" TEXT,
    "bill_state" TEXT,
    "bill_postal_code" TEXT,
    "bill_country" TEXT,
    "card_brand" TEXT NOT NULL,
    "card_last4" TEXT NOT NULL,
    "card_exp_month" TEXT NOT NULL,
    "card_exp_year" TEXT NOT NULL,
    "card_number_enc" TEXT,
    "card_cvv_enc" TEXT,
    "card_erased_at" TIMESTAMPTZ(3),
    "status" "claim_status" NOT NULL DEFAULT 'CLAIMED',
    "order_number" TEXT,
    "ordered_at" TIMESTAMPTZ(3),
    "shipped_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT,
    "carrier" TEXT,
    "tracking_number" TEXT,
    "tracking_url" TEXT,
    "last_checked_at" TIMESTAMPTZ(3),
    "check_note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "market_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_claim_events" (
    "id" TEXT NOT NULL,
    "claim_id" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "detail" TEXT,
    "source" TEXT NOT NULL,
    "email_message_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_claim_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seller_mailboxes" (
    "id" TEXT NOT NULL,
    "seller_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "app_password_enc" TEXT NOT NULL,
    "imap_host" TEXT NOT NULL,
    "imap_port" INTEGER NOT NULL DEFAULT 993,
    "verified_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "last_checked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "seller_mailboxes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "discord_dms_entity_id_kind_idx" ON "discord_dms"("entity_id", "kind");

-- CreateIndex
CREATE INDEX "discord_dms_recipient_id_created_at_idx" ON "discord_dms"("recipient_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "gen_requests_number_key" ON "gen_requests"("number");

-- CreateIndex
CREATE INDEX "gen_requests_status_created_at_idx" ON "gen_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "gen_requests_discord_user_id_created_at_idx" ON "gen_requests"("discord_user_id", "created_at");

-- CreateIndex
CREATE INDEX "gen_requests_claimed_by_status_idx" ON "gen_requests"("claimed_by", "status");

-- CreateIndex
CREATE INDEX "market_listings_status_deadline_idx" ON "market_listings"("status", "deadline");

-- CreateIndex
CREATE INDEX "market_listings_seller_id_created_at_idx" ON "market_listings"("seller_id", "created_at");

-- CreateIndex
CREATE INDEX "market_listings_batch_id_idx" ON "market_listings"("batch_id");

-- CreateIndex
CREATE INDEX "market_claims_listing_id_idx" ON "market_claims"("listing_id");

-- CreateIndex
CREATE INDEX "market_claims_buyer_id_created_at_idx" ON "market_claims"("buyer_id", "created_at");

-- CreateIndex
CREATE INDEX "market_claims_batch_id_idx" ON "market_claims"("batch_id");

-- CreateIndex
CREATE INDEX "market_claims_status_last_checked_at_idx" ON "market_claims"("status", "last_checked_at");

-- CreateIndex
CREATE INDEX "market_claim_events_claim_id_at_idx" ON "market_claim_events"("claim_id", "at");

-- CreateIndex
CREATE UNIQUE INDEX "market_claim_events_claim_id_email_message_id_key" ON "market_claim_events"("claim_id", "email_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "seller_mailboxes_seller_id_email_key" ON "seller_mailboxes"("seller_id", "email");

-- AddForeignKey
ALTER TABLE "gen_requests" ADD CONSTRAINT "gen_requests_discord_user_id_fkey" FOREIGN KEY ("discord_user_id") REFERENCES "discord_members"("discord_user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_listings" ADD CONSTRAINT "market_listings_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "discord_members"("discord_user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_claims" ADD CONSTRAINT "market_claims_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "market_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_claims" ADD CONSTRAINT "market_claims_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "discord_members"("discord_user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_claim_events" ADD CONSTRAINT "market_claim_events_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "market_claims"("id") ON DELETE CASCADE ON UPDATE CASCADE;
