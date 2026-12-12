-- Order tracking: where a member's ACO order is, read from the retailer's emails in the
-- mailboxes their logins land in (lib/orders/tracking.ts), and the marks that keep those reads
-- -- and the Marketplace's -- from leaning on a mailbox that refused them or asked us to wait.
--
-- New tables and nullable columns only: no existing row changes. Tracking is on for every
-- member until they switch it off (discord_members.order_tracking_off_at stays null).

-- CreateEnum
CREATE TYPE "order_step" AS ENUM ('ORDERED', 'SHIPPED', 'DELIVERED', 'CANCELLED');

-- AlterTable
ALTER TABLE "discord_members" ADD COLUMN     "order_tracking_off_at" TIMESTAMPTZ(3),
ADD COLUMN     "orders_refreshed_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "email_credentials" ADD COLUMN     "orders_checked_at" TIMESTAMPTZ(3),
ADD COLUMN     "orders_read_through" TEXT,
ADD COLUMN     "orders_refused_at" TIMESTAMPTZ(3),
ADD COLUMN     "orders_wait_until" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "seller_mailboxes" ADD COLUMN     "refused_at" TIMESTAMPTZ(3),
ADD COLUMN     "wait_until" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "checkout_orders" (
    "checkout_id" TEXT NOT NULL,
    "step" "order_step" NOT NULL,
    "step_at" TIMESTAMPTZ(3) NOT NULL,
    "latest_kind" TEXT NOT NULL,
    "latest_at" TIMESTAMPTZ(3) NOT NULL,
    "preorder" BOOLEAN NOT NULL DEFAULT false,
    "estimate" TEXT,
    "carrier" TEXT,
    "tracking_number" TEXT,
    "tracking_url" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "checkout_orders_pkey" PRIMARY KEY ("checkout_id")
);

-- CreateTable
CREATE TABLE "checkout_order_emails" (
    "id" TEXT NOT NULL,
    "checkout_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checkout_order_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "checkout_orders_step_idx" ON "checkout_orders"("step");

-- CreateIndex
CREATE UNIQUE INDEX "checkout_order_emails_checkout_id_message_id_key" ON "checkout_order_emails"("checkout_id", "message_id");

-- AddForeignKey
ALTER TABLE "checkout_orders" ADD CONSTRAINT "checkout_orders_checkout_id_fkey" FOREIGN KEY ("checkout_id") REFERENCES "checkouts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkout_order_emails" ADD CONSTRAINT "checkout_order_emails_checkout_id_fkey" FOREIGN KEY ("checkout_id") REFERENCES "checkout_orders"("checkout_id") ON DELETE CASCADE ON UPDATE CASCADE;
