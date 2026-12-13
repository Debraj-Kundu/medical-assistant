-- Follow-up check answers (feeling, medicines, new problem, questions for the doctor), so the next follow-up on the
-- same enquiry asks only what is still missing.
ALTER TABLE "followup" ADD COLUMN "answers" JSONB;
CREATE INDEX "followup_enquiry_id_idx" ON "followup"("enquiry_id");
