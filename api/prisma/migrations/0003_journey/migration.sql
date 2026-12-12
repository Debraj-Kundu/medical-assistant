-- AlterTable
ALTER TABLE "call" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'intake',
ADD COLUMN "caller_phone" TEXT,
ADD COLUMN "live_details" JSONB,
ADD COLUMN "doctor_brief" TEXT,
ADD COLUMN "patient_id" TEXT;

-- CreateTable
CREATE TABLE "followup" (
    "id" TEXT NOT NULL,
    "enquiry_id" TEXT,
    "source_call_id" TEXT,
    "patient_name" TEXT,
    "phone" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'phone',
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "due_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "room_name" TEXT,
    "outcome" TEXT,
    "outcome_summary" TEXT,
    "needs_attention" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "followup_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "followup_status_due_at_idx" ON "followup"("status", "due_at");

CREATE TABLE "kb_entry" (
    "id" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "kb_entry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "patient" (
    "id" TEXT NOT NULL,
    "mobile" TEXT NOT NULL,
    "full_name" TEXT,
    "date_of_birth" TEXT,
    "home_hospital" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "patient_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "patient_mobile_key" ON "patient"("mobile");

CREATE TABLE "consent" (
    "id" TEXT NOT NULL,
    "patient_id" TEXT NOT NULL,
    "granted_to" TEXT NOT NULL,
    "granted_via" TEXT NOT NULL,
    "call_room" TEXT,
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    CONSTRAINT "consent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "consent_patient_id_idx" ON "consent"("patient_id");
ALTER TABLE "consent" ADD CONSTRAINT "consent_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "access_log" (
    "id" TEXT NOT NULL,
    "patient_id" TEXT NOT NULL,
    "hospital" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "access_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "access_log_patient_id_idx" ON "access_log"("patient_id");
