-- OPD notices (doctor late, doctor absent, OPD time moved) reuse the follow-up calling queue.
ALTER TABLE "followup" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'checkup',
ADD COLUMN "batch_id" TEXT,
ADD COLUMN "notice" JSONB;

CREATE INDEX "followup_batch_id_idx" ON "followup"("batch_id");
