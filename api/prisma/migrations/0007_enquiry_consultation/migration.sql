-- Doctor consultation held through the interpreter for this enquiry: summary, prescriptions and advice from the
-- doctor's own words (status pending -> done | failed).
ALTER TABLE "enquiry" ADD COLUMN "consultation" JSONB;
