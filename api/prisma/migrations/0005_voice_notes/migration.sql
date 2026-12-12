-- Voice notes: a doctor or nurse dictates (Wispr Flow), the clean text is kept against a patient's enquiry.
CREATE TABLE "voice_note" (
    "id" TEXT NOT NULL,
    "enquiry_id" TEXT,
    "patient_name" TEXT,
    "author" TEXT NOT NULL DEFAULT 'Staff',
    "text" TEXT NOT NULL,
    "engine" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "voice_note_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "voice_note_enquiry_id_idx" ON "voice_note"("enquiry_id");
