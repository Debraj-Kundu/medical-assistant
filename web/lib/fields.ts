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
  'book_appointment', 'reschedule_appointment', 'cancel_appointment', 'test_prices', 'hospital_timings', 'jobs', 'general_enquiry',
];

const BRANCH = ['branch_state', 'branch_city'];
export const CATEGORY_FIELDS: Record<string, string[]> = {
  book_appointment: ['symptoms', 'duration', 'department_or_doctor', 'preferred_date', 'preferred_time', ...BRANCH],
  reschedule_appointment: ['existing_date', 'existing_time', 'department_or_doctor', 'new_preferred_date', 'new_preferred_time', 'reason', ...BRANCH],
  cancel_appointment: ['existing_date', 'existing_time', 'department_or_doctor', 'reason', ...BRANCH],
  test_prices: ['tests_asked', 'answer_given'],
  hospital_timings: ['asked_about', 'answer_given'],
  jobs: ['role_interested', 'experience', 'answer_given'],
  general_enquiry: ['question', 'answer_given'],
};

export type FieldKind = 'text' | 'long' | 'date' | 'time' | 'state' | 'list';

export function fieldKind(key: string): FieldKind {
  if (key.endsWith('_date')) return 'date';
  if (key.endsWith('_time')) return 'time';
  if (key === 'branch_state') return 'state';
  if (key === 'tests_asked') return 'list';
  if (['symptoms', 'reason', 'question', 'asked_about', 'answer_given'].includes(key)) return 'long';
  return 'text';
}

export function maxLen(key: string) {
  if (key === 'branch_city') return 60;
  if (['department_or_doctor', 'role_interested', 'duration', 'experience'].includes(key)) return 100;
  return 1000;
}

export const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
