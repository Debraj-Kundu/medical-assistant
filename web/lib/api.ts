export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export type FieldErrors = Record<string, string>;

export class ApiError extends Error {
  constructor(public status: number, public body: { message?: string | string[]; errors?: FieldErrors } | null) {
    super(Array.isArray(body?.message) ? body!.message.join(', ') : body?.message || `Request failed (${status})`);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { ...init, headers: { 'content-type': 'application/json' }, cache: 'no-store' });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export type Row = {
  call_id: string;
  enquiry_id: string | null;
  enquiry_ref: string | null;
  patient_name: string | null;
  mobile_number: string | null;
  category: string | null;
  enquiry_type: string | null;
  branch_state: string | null;
  branch_city: string | null;
  is_urgent: boolean;
  language: string | null;
  status: 'analysing' | 'failed' | 'ready' | 'edited' | 'submitted';
  section: Section;
  missing: string[];
  created_at: string;
  gender: string | null;
  age: number | null;
  channel: 'phone' | 'web';
  repeat: boolean;
  edited: boolean;
  transferred: boolean;
  department: string | null;
};

export type Section = 'inbox' | 'submitted' | 'transferred' | 'disconnected';

export type Patient = {
  full_name?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
  height_cm?: number | null;
  weight_kg?: number | null;
  mobile_number?: string | null;
  is_self?: boolean | null;
  relationship?: string | null;
};

export type Payload = {
  category_details?: Record<string, unknown>;
  additional_questions?: { question?: string | null; answer?: string | null }[];
  unanswered_questions?: string[];
  summary?: string | null;
};

export type Enquiry = {
  id: string;
  enquiry_ref: string;
  enquiry_type: string;
  category: string;
  ai_payload: Payload;
  final_payload: Payload | null;
  is_edited: boolean;
  status: 'new' | 'submitted';
  submission_payload: { submission_payload: Record<string, any> } | null;
  submitted_at: string | null;
  consultation: Consultation | null;
};

export type Prescription = { medicine: string; dose: string | null; frequency: string | null; duration: string | null; instructions: string | null };
export type Consultation = {
  status: 'pending' | 'done' | 'failed';
  room_name: string;
  doctor_language: string;
  patient_language: string;
  error?: string;
  duration?: number | null;
  created_at?: string;
  summary?: string;
  complaints?: string[];
  findings?: string | null;
  prescriptions?: Prescription[];
  advice?: string[];
  tests?: string[];
  follow_up?: string | null;
};

export type Call = {
  id: string;
  room_name: string;
  duration: number | null;
  language: string | null;
  recording_url: string | null;
  ai_patient_details: Patient | null;
  patient_details: Patient | null;
  summary: string | null;
  is_urgent: boolean;
  red_flag_reason: string | null;
  is_transferred: boolean;
  transfer_reason: string | null;
  analysis_status: 'pending' | 'processing' | 'done' | 'failed';
  kind: string;
  caller_phone: string | null;
  doctor_brief: string | null;
  live_details: Record<string, unknown> | null;
  attempts: number;
  analysis_error: string | null;
  created_at: string;
  conversation: { seq: number; role: string; content: string; content_en: string | null; start_ms: number | null }[];
  enquiries: Enquiry[];
};

export function timeAgo(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const label = (s: string | null | undefined) => (s ? s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '—');

export type Join = { serverUrl: string; roomName: string; participantToken: string };

export type Followup = {
  id: string; enquiry_id: string | null; patient_name: string | null; phone: string; reason: string; channel: string;
  status: string; attempts: number; due_at: string; outcome: string | null; outcome_summary: string | null;
  needs_attention: boolean; created_at: string; room_name?: string | null;
  kind?: string; batch_id?: string | null;
  notice?: { campaign?: 'reminder' | 'report' | 'camp'; intro?: string; type: 'late' | 'absent' | 'moved'; doctor: string; department: string; delay_minutes: number | null; new_time: string | null; note: string | null; update: string; ask: string } | null;
};

export type LiveCall = {
  room: string; kind: string; details: Record<string, any>; lines: { role: string; text: string }[];
  flags: Record<string, any>; ended: boolean; started_at: string;
};
