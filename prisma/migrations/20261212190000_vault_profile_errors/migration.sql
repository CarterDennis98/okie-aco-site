-- Profile errors: a runner's flag on a profile that only its owner can fix -- the account
-- disabled, the address in a form the retailer refuses -- with an optional note. An open one
-- (cleared_at null) keeps the profile out of every export; it clears when its owner changes the
-- profile, or when a runner clears it. See VaultProfileError in schema.prisma.
--
-- A new table and nothing else: no existing row changes, and nothing is flagged until someone
-- flags it.

-- CreateTable
CREATE TABLE "vault_profile_errors" (
    "id" TEXT NOT NULL,
    "profile_id" TEXT NOT NULL,
    "note" TEXT,
    "flagged_by" TEXT NOT NULL,
    "flagged_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "cleared_at" TIMESTAMPTZ(3),
    "cleared_by" TEXT,

    CONSTRAINT "vault_profile_errors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vault_profile_errors_profile_id_idx" ON "vault_profile_errors"("profile_id");

-- CreateIndex
-- One OPEN error per profile.
CREATE UNIQUE INDEX "vault_profile_errors_open_key" ON "vault_profile_errors"("profile_id") WHERE (cleared_at IS NULL);

-- AddForeignKey
ALTER TABLE "vault_profile_errors" ADD CONSTRAINT "vault_profile_errors_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "vault_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
