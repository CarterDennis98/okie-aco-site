-- Raffles have no dates (2026-12-23): one is listed until an admin takes it down, and members
-- can enter or withdraw all that time. Every raffle on file, past its due date or not, is an
-- active one from here.
--
-- The two columns are only made optional, not dropped: the release running while this goes in
-- still reads them. Nothing does after that, so a later migration can drop them.

-- DropIndex
DROP INDEX "raffles_site_key_due_at_idx";

-- AlterTable
ALTER TABLE "raffles" ALTER COLUMN "starts_at" DROP NOT NULL,
ALTER COLUMN "due_at" DROP NOT NULL;
