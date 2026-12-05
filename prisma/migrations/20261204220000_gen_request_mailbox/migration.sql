-- The inbox a generation request's verification codes are read from: one of the member's saved
-- app passwords, by address. Null on requests sent before the form asked for one.
ALTER TABLE "gen_requests" ADD COLUMN "mailbox_email" TEXT;
