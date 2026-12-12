// Browser-side hints only (instant feedback). The api's common/validation.ts is the authority.
export const STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
  'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana',
  'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi',
  'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry',
];
export const GENDERS = ['male', 'female', 'other', 'prefer_not_to_say'];
export const CATEGORIES = [
  'book_appointment', 'reschedule_appointment', 'cancel_appointment', 'prescription_copy', 'test_results', 'medical_certificate',
  'repeat_prescription', 'billing_insurance', 'registration', 'pharmacy_request', 'test_prices', 'hospital_timings', 'jobs', 'general_enquiry',
];

const BRANCH = ['branch_state', 'branch_city'];
export const CATEGORY_FIELDS: Record<string, string[]> = {
  book_appointment: ['appointment_type', 'symptoms', 'duration', 'department_or_doctor', 'preferred_date', 'preferred_time', ...BRANCH],
  reschedule_appointment: ['existing_date', 'existing_time', 'department_or_doctor', 'new_preferred_date', 'new_preferred_time', 'reason', ...BRANCH],
  cancel_appointment: ['existing_date', 'existing_time', 'department_or_doctor', 'reason', ...BRANCH],
  prescription_copy: ['document', 'department_or_doctor', 'visit_date', 'purpose', 'delivery_mode'],
  test_results: ['tests_asked', 'test_date', 'hospital_id', 'delivery_mode'],
  medical_certificate: ['certificate_type', 'purpose', 'illness_from_date', 'illness_to_date', 'department_or_doctor', 'seen_by_doctor'],
  repeat_prescription: ['medicines', 'department_or_doctor', 'last_prescription_date', 'delivery_mode'],
  billing_insurance: ['question', 'insurer_or_scheme', 'answer_given'],
  registration: ['preferred_language', 'has_abha', 'branch_state', 'branch_city'],
  pharmacy_request: ['medicines', 'has_prescription', 'delivery_mode', 'answer_given'],
  test_prices: ['tests_asked', 'answer_given'],
  hospital_timings: ['asked_about', 'answer_given'],
  jobs: ['role_interested', 'experience', 'answer_given'],
  general_enquiry: ['question', 'answer_given'],
};

export type FieldKind = 'text' | 'long' | 'date' | 'time' | 'state' | 'list' | 'choice';

// Fields the api accepts only as one of these codes (common/validation.ts): shown as a dropdown, never free text.
const DELIVERY = ['whatsapp', 'email', 'sms', 'collect'];
const YES_NO = ['yes', 'no'];
export const CHOICES: Record<string, string[]> = {
  appointment_type: ['opd_consultation', 'review_visit', 'health_checkup', 'lab_or_scan', 'vaccination', 'teleconsultation'],
  document: ['prescription', 'doctor_letter', 'discharge_summary'],
  certificate_type: ['sick_leave', 'fitness', 'other'],
  delivery_mode: DELIVERY, seen_by_doctor: YES_NO, has_abha: YES_NO, has_prescription: YES_NO,
};
// Dates that can be in the past (a visit, a test, an illness). Only new appointment dates must be today or later.
export const futureDate = (key: string) => key === 'preferred_date' || key === 'new_preferred_date';

export function fieldKind(key: string): FieldKind {
  if (key in CHOICES) return 'choice';
  if (key.endsWith('_date')) return 'date';
  if (key.endsWith('_time')) return 'time';
  if (key === 'branch_state') return 'state';
  if (key === 'tests_asked') return 'list';
  if (['symptoms', 'reason', 'question', 'asked_about', 'answer_given', 'medicines', 'purpose'].includes(key)) return 'long';
  return 'text';
}

export function maxLen(key: string) {
  if (key === 'branch_city') return 60;
  if (['department_or_doctor', 'role_interested', 'duration', 'experience'].includes(key)) return 100;
  return 1000;
}

export const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
