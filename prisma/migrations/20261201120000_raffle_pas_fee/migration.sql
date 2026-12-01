-- The PAS fee per unit on a raffle win, which an admin sets on each raffle and Live Raffles
-- shows beside it. See Raffle.pasFeeCents. One new nullable column: every raffle listed before
-- this has no fee listed, and nothing else changes.

-- AlterTable
ALTER TABLE "raffles" ADD COLUMN "pas_fee_cents" INTEGER;
