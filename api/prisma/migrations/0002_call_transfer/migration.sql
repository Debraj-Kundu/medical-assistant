-- AlterTable
ALTER TABLE "call" ADD COLUMN "is_transferred" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "transfer_reason" TEXT;
