-- Premium Bandai accounts, made for members by peacemaker on email accounts he provides, as a
-- second kind of generation request beside the Services team's (lib/auth/staff.ts).
--
-- Every request on file is the Services team's, so `kind` starts at SERVICES and nothing
-- else changes on them. A Bandai request has no email source -- the member brings no emails
-- and nobody makes HMEs -- so that column takes nulls; it is still set on every Services
-- request, which is the only kind that has one.

-- CreateEnum
CREATE TYPE "gen_kind" AS ENUM ('SERVICES', 'BANDAI');

-- AlterTable
ALTER TABLE "gen_requests" ADD COLUMN     "kind" "gen_kind" NOT NULL DEFAULT 'SERVICES',
ADD COLUMN     "bandai_unit_cents" INTEGER NOT NULL DEFAULT 0,
-- Both lists carry passwords: AES-GCM envelopes, with their counts kept in clear.
ADD COLUMN     "bandai_emails_enc" TEXT,
ADD COLUMN     "bandai_emails_delivered" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "bandai_logins_enc" TEXT,
ADD COLUMN     "bandai_logins_delivered" INTEGER NOT NULL DEFAULT 0,
ALTER COLUMN "email_source" DROP NOT NULL;
