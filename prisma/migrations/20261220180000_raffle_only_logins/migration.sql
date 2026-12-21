-- Raffle-only logins (2026-12-20): a Target login entered in raffles and nothing else -- an email
-- and a password, no address or card -- now that Shikari can enter a drawing with an account
-- alone. See VaultAccount.raffleOnly and RaffleEntryAccount.
--
-- Every login on file stays what it was (raffle_only false): on a retailer that takes profiles,
-- a login with no profile is still one waiting to be finished. The new table starts empty.

-- AlterTable
ALTER TABLE "vault_accounts" ADD COLUMN     "raffle_only" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "raffle_entry_accounts" (
    "entry_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,

    CONSTRAINT "raffle_entry_accounts_pkey" PRIMARY KEY ("entry_id","account_id")
);

-- CreateIndex
CREATE INDEX "raffle_entry_accounts_account_id_idx" ON "raffle_entry_accounts"("account_id");

-- AddForeignKey
ALTER TABLE "raffle_entry_accounts" ADD CONSTRAINT "raffle_entry_accounts_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "raffle_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raffle_entry_accounts" ADD CONSTRAINT "raffle_entry_accounts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "vault_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
