export type EnquiryPayload = {
  category_details?: Record<string, unknown>;
  additional_questions?: { question?: string | null; answer?: string | null }[];
  unanswered_questions?: string[];
  summary?: string | null;
};

export type SubmissionInput = {
  enquiry: { enquiry_ref: string; call_id: string; enquiry_type: string; category: string; is_edited: boolean };
  call: { is_urgent: boolean; red_flag_reason: string | null; language: string | null; recording_url: string | null; created_at: Date };
  patient: Record<string, unknown> | null;
  payload: EnquiryPayload;
  patientEdited: boolean;
  hospitalName: string;
};

const PATIENT_KEYS = ['full_name', 'date_of_birth', 'gender', 'height_cm', 'weight_kg', 'mobile_number', 'is_self', 'relationship'];

export function buildSubmission(i: SubmissionInput) {
  const patient = Object.fromEntries(PATIENT_KEYS.map((k) => [k, i.patient?.[k] ?? null]));
  if (patient.is_self === null) patient.is_self = true;
  return {
    submission_payload: {
      enquiry_id: i.enquiry.enquiry_ref,
      call_id: i.enquiry.call_id,
      consultation_tool: 'default',
      hospital_name: i.hospitalName,
      enquiry_type: i.enquiry.enquiry_type,
      enquiry_category: i.enquiry.category,
      is_urgent: i.call.is_urgent,
      red_flag_reason: i.call.red_flag_reason,
      is_edited: i.enquiry.is_edited || i.patientEdited,
      patient_details: patient,
      category_details: i.payload.category_details ?? {},
      additional_questions: (i.payload.additional_questions ?? []).map((q) => ({ question: q.question ?? '', answer: q.answer ?? '' })),
      unanswered_questions: i.payload.unanswered_questions ?? [],
      conversation_summary: i.payload.summary ?? '',
      language: i.call.language ?? 'en',
      recording_url: i.call.recording_url,
      created_at: i.call.created_at.toISOString(),
    },
  };
}
