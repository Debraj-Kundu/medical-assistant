-- CreateSequence
CREATE SEQUENCE "enquiry_ref_seq";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "call" (
    "id" TEXT NOT NULL,
    "room_name" TEXT NOT NULL,
    "started_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "duration" INTEGER,
    "language" TEXT,
    "recording_url" TEXT,
    "ai_patient_details" JSONB,
    "patient_details" JSONB,
    "summary" TEXT,
    "is_urgent" BOOLEAN NOT NULL DEFAULT false,
    "red_flag_reason" TEXT,
    "unanswered_questions" JSONB,
    "analysis_status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_at" TIMESTAMP(3),
    "analysis_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation" (
    "id" SERIAL NOT NULL,
    "call_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "content_en" TEXT,
    "start_ms" INTEGER,

    CONSTRAINT "conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enquiry" (
    "id" TEXT NOT NULL,
    "enquiry_ref" TEXT NOT NULL DEFAULT ('ENQ-'::text || lpad((nextval('enquiry_ref_seq'::regclass))::text, 6, '0'::text)),
    "call_id" TEXT NOT NULL,
    "enquiry_type" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "ai_payload" JSONB NOT NULL,
    "final_payload" JSONB,
    "is_edited" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'new',
    "submission_payload" JSONB,
    "submitted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enquiry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "configuration" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "configuration_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "call_room_name_key" ON "call"("room_name");

-- CreateIndex
CREATE INDEX "call_analysis_status_created_at_idx" ON "call"("analysis_status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_call_id_seq_key" ON "conversation"("call_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "enquiry_enquiry_ref_key" ON "enquiry"("enquiry_ref");

-- CreateIndex
CREATE INDEX "enquiry_call_id_idx" ON "enquiry"("call_id");

-- AddForeignKey
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "call"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enquiry" ADD CONSTRAINT "enquiry_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "call"("id") ON DELETE CASCADE ON UPDATE CASCADE;

