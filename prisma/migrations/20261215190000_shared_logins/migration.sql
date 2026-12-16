-- Several profiles on one Topps login. Topps cancels hard down to its limits per account, so
-- members there run one account per address with up to five cards on it -- which until now took
-- five spellings of one Gmail address, because a login could carry only one profile.
--
-- Every other retailer keeps that rule, and keeps it in the database: the unique index on the
-- profile's login is replaced by the same one with Topps left out. The five is counted by the
-- app as a profile is added (profilesPerAccount, lib/sites.ts). No existing row changes: every
-- login on file has one profile at most, so both indexes hold for all of them.

-- CreateIndex
-- First, so no retailer is ever without it.
CREATE UNIQUE INDEX "vault_profiles_one_per_account_key" ON "vault_profiles"("account_id") WHERE (site_key <> 'topps');

-- CreateIndex
CREATE INDEX "vault_profiles_account_id_idx" ON "vault_profiles"("account_id");

-- DropIndex
DROP INDEX "vault_profiles_account_id_key";
