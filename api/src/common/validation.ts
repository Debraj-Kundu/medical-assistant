import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  Max,
  Min,
  IsNumber,
  IsString,
  Length,
  Matches,
  MaxLength,
  registerDecorator,
  validate,
  ValidateIf,
  ValidateNested,
  ValidationError,
} from 'class-validator';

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
  'book_appointment', 'reschedule_appointment', 'cancel_appointment',
  'prescription_copy', 'test_results', 'medical_certificate', 'repeat_prescription', 'billing_insurance', 'registration', 'pharmacy_request',
  'test_prices', 'hospital_timings', 'jobs', 'general_enquiry',
] as const;
export const APPOINTMENT_TYPES = ['opd_consultation', 'review_visit', 'health_checkup', 'lab_or_scan', 'vaccination', 'teleconsultation'];
const DELIVERY = ['whatsapp', 'email', 'sms', 'collect'];
export type Category = (typeof CATEGORIES)[number];

const MOBILE_IN = /^(?:\+?91|0)?[6-9]\d{9}$/;
const NAME = /^[\p{L}\p{M} .'-]+$/u;
const LETTERS_SPACES = /^[\p{L}\p{M} ]+$/u;
const CITY = /^[\p{L}\p{M} .-]+$/u;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const Clean = () =>
  Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const t = value.trim();
    return t === '' ? null : t;
  });

const CleanEach = () =>
  Transform(({ value }) => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)) : value));

// India is one timezone; "today" is the IST calendar date wherever the server runs.
export const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export function shiftDate(iso: string, days = 0, years = 0): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isRealDate(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(`${v}T00:00:00Z`))
    && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
}

function DateBetween(range: () => [string, string], message: string) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      target: target.constructor,
      propertyName,
      options: { message },
      validator: {
        validate(v: unknown) {
          if (!isRealDate(v)) return false;
          const [min, max] = range();
          return v >= min && v <= max;
        },
      },
    });
}

function TimeBetween(min: string, max: string, message: string) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      target: target.constructor,
      propertyName,
      options: { message },
      validator: { validate: (v: unknown) => typeof v === 'string' && HHMM.test(v) && v >= min && v <= max },
    });
}

const Dob = () => DateBetween(() => [shiftDate(todayIst(), 0, -120), todayIst()], 'must be a real date (YYYY-MM-DD), not in the future, age 120 or less');
const FutureDate = () => DateBetween(() => [todayIst(), shiftDate(todayIst(), 365)], 'must be a real date (YYYY-MM-DD) between today and one year from today');
const NearDate = () => DateBetween(() => [shiftDate(todayIst(), -365), shiftDate(todayIst(), 365)], 'must be a real date (YYYY-MM-DD) within a year of today');
const OpdTime = () => TimeBetween('09:00', '21:00', 'must be HH:MM (24-hour) within OPD hours 09:00–21:00');
const AnyTime = () => TimeBetween('00:00', '23:59', 'must be HH:MM (24-hour)');

const Text = (max: number, min = 0) => (target: object, key: string) => {
  Clean()(target, key);
  IsOptional()(target, key);
  IsString()(target, key);
  (min ? Length(min, max, { message: `must be ${min}–${max} characters` }) : MaxLength(max, { message: `must be at most ${max} characters` }))(target, key);
};

const OptionalClean = () => (target: object, key: string) => {
  Clean()(target, key);
  IsOptional()(target, key);
};

/** An optional number from a form: blank means not known (null); "170" becomes 170. */
const Measure = () => (target: object, key: string) => {
  Transform(({ value }) => (value === '' || value === null || value === undefined ? null : typeof value === 'string' ? Number(value) : value))(target, key);
  IsOptional()(target, key);
  IsNumber({}, { message: 'must be a number' })(target, key);
};

export class PatientDetailsDto {
  @Text(100, 2) @Matches(NAME, { message: 'may only contain letters, spaces and . \' -' })
  full_name?: string | null;

  @OptionalClean() @Dob()
  date_of_birth?: string | null;

  @OptionalClean() @IsIn(GENDERS, { message: `must be one of ${GENDERS.join(', ')}` })
  gender?: string | null;

  @Measure() @Min(30, { message: 'must be 30–250 cm' }) @Max(250, { message: 'must be 30–250 cm' })
  height_cm?: number | null;

  @Measure() @Min(1, { message: 'must be 1–300 kg' }) @Max(300, { message: 'must be 1–300 kg' })
  weight_kg?: number | null;

  @Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const s = value.replace(/[\s-]/g, '');
    if (s === '') return null;
    return MOBILE_IN.test(s) ? s.slice(-10) : s;
  })
  @IsOptional()
  @Matches(/^[6-9]\d{9}$/, { message: 'must be a 10-digit Indian mobile number (starts with 6–9)' })
  mobile_number?: string | null;

  @IsOptional() @IsBoolean()
  is_self?: boolean | null;

  @Clean()
  @ValidateIf((o: PatientDetailsDto) => o.is_self === false)
  @IsString({ message: 'is required when the caller is not the patient' })
  @Length(2, 50, { message: 'must be 2–50 characters' })
  @Matches(LETTERS_SPACES, { message: 'may only contain letters and spaces' })
  relationship?: string | null;
}

class BranchDto {
  @OptionalClean() @IsIn(STATES, { message: 'must be an Indian state or union territory' })
  branch_state?: string | null;

  @Text(60, 2) @Matches(CITY, { message: 'may only contain letters, spaces, . and -' })
  branch_city?: string | null;
}

export class BookAppointmentDto extends BranchDto {
  @OptionalClean() @IsIn(APPOINTMENT_TYPES, { message: `must be one of ${APPOINTMENT_TYPES.join(', ')}` }) appointment_type?: string | null;
  @Text(1000) symptoms?: string | null;
  @Text(100) duration?: string | null;
  @Text(100, 2) department_or_doctor?: string | null;
  @OptionalClean() @FutureDate() preferred_date?: string | null;
  @OptionalClean() @OpdTime() preferred_time?: string | null;
}

export class RescheduleAppointmentDto extends BranchDto {
  @OptionalClean() @NearDate() existing_date?: string | null;
  @OptionalClean() @AnyTime() existing_time?: string | null;
  @Text(100, 2) department_or_doctor?: string | null;
  @OptionalClean() @FutureDate() new_preferred_date?: string | null;
  @OptionalClean() @OpdTime() new_preferred_time?: string | null;
  @Text(1000) reason?: string | null;
}

export class CancelAppointmentDto extends BranchDto {
  @OptionalClean() @NearDate() existing_date?: string | null;
  @OptionalClean() @AnyTime() existing_time?: string | null;
  @Text(100, 2) department_or_doctor?: string | null;
  @Text(1000) reason?: string | null;
}

export class PrescriptionCopyDto {
  @OptionalClean() @IsIn(['prescription', 'doctor_letter', 'discharge_summary']) document?: string | null;
  @Text(100, 2) department_or_doctor?: string | null;
  @OptionalClean() @NearDate() visit_date?: string | null;
  @Text(300) purpose?: string | null;
  @OptionalClean() @IsIn(DELIVERY) delivery_mode?: string | null;
}

export class TestResultsDto {
  @CleanEach() @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @Length(2, 100, { each: true }) tests_asked?: string[] | null;
  @OptionalClean() @NearDate() test_date?: string | null;
  @Text(40) hospital_id?: string | null;
  @OptionalClean() @IsIn(DELIVERY) delivery_mode?: string | null;
}

export class MedicalCertificateDto {
  @OptionalClean() @IsIn(['sick_leave', 'fitness', 'other']) certificate_type?: string | null;
  @Text(300) purpose?: string | null;
  @OptionalClean() @NearDate() illness_from_date?: string | null;
  @OptionalClean() @NearDate() illness_to_date?: string | null;
  @Text(100, 2) department_or_doctor?: string | null;
  @OptionalClean() @IsIn(['yes', 'no']) seen_by_doctor?: string | null;
}

export class RepeatPrescriptionDto {
  @Text(1000, 2) medicines?: string | null;
  @Text(100, 2) department_or_doctor?: string | null;
  @OptionalClean() @NearDate() last_prescription_date?: string | null;
  @OptionalClean() @IsIn(DELIVERY) delivery_mode?: string | null;
}

export class BillingInsuranceDto {
  @Text(1000) question?: string | null;
  @Text(100) insurer_or_scheme?: string | null;
  @Text(1000) answer_given?: string | null;
}

export class RegistrationDto extends BranchDto {
  @Text(40) preferred_language?: string | null;
  @OptionalClean() @IsIn(['yes', 'no']) has_abha?: string | null;
}

export class PharmacyRequestDto {
  @Text(1000, 2) medicines?: string | null;
  @OptionalClean() @IsIn(['yes', 'no']) has_prescription?: string | null;
  @OptionalClean() @IsIn(DELIVERY) delivery_mode?: string | null;
  @Text(1000) answer_given?: string | null;
}

export class TestPricesDto {
  @CleanEach() @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20)
  @IsString({ each: true }) @Length(2, 100, { each: true, message: 'each test must be 2–100 characters' })
  tests_asked?: string[] | null;
  @Text(1000) answer_given?: string | null;
}

export class HospitalTimingsDto {
  @Text(1000) asked_about?: string | null;
  @Text(1000) answer_given?: string | null;
}

export class JobsDto {
  @Text(100, 2) role_interested?: string | null;
  @Text(100) experience?: string | null;
  @Text(1000) answer_given?: string | null;
}

export class GeneralEnquiryDto {
  @Text(1000) question?: string | null;
  @Text(1000) answer_given?: string | null;
}

export const CATEGORY_DTOS: Record<Category, new () => object> = {
  book_appointment: BookAppointmentDto,
  reschedule_appointment: RescheduleAppointmentDto,
  cancel_appointment: CancelAppointmentDto,
  prescription_copy: PrescriptionCopyDto,
  test_results: TestResultsDto,
  medical_certificate: MedicalCertificateDto,
  repeat_prescription: RepeatPrescriptionDto,
  billing_insurance: BillingInsuranceDto,
  registration: RegistrationDto,
  pharmacy_request: PharmacyRequestDto,
  test_prices: TestPricesDto,
  hospital_timings: HospitalTimingsDto,
  jobs: JobsDto,
  general_enquiry: GeneralEnquiryDto,
};

export class QaPairDto {
  @Text(1000) question?: string | null;
  @Text(1000) answer?: string | null;
}

export class EnquiryEditDto {
  @IsOptional() @ValidateNested() @Type(() => PatientDetailsDto)
  patient_details?: PatientDetailsDto;

  @IsOptional() @IsObject()
  category_details?: Record<string, unknown>;

  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => QaPairDto)
  additional_questions?: QaPairDto[];

  @CleanEach() @IsOptional() @IsArray() @ArrayMaxSize(30)
  @IsString({ each: true }) @MaxLength(1000, { each: true, message: 'each question must be at most 1000 characters' })
  unanswered_questions?: string[];

  @Text(2000) summary?: string | null;
}

export type FieldErrors = Record<string, string>;

export function flattenErrors(errors: ValidationError[], prefix = ''): FieldErrors {
  const out: FieldErrors = {};
  for (const e of errors) {
    const key = prefix + e.property;
    if (e.constraints) out[key] = Object.values(e.constraints)[0];
    if (e.children?.length) Object.assign(out, flattenErrors(e.children, `${key}.`));
  }
  return out;
}

const OPTS = { whitelist: true, forbidNonWhitelisted: true };
const plain = <T>(o: T): T => JSON.parse(JSON.stringify(o));

export async function validateEdit(category: string, body: unknown): Promise<{ value?: EnquiryEditDto; errors?: FieldErrors }> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { errors: { body: 'must be an object' } };
  const edit = plainToInstance(EnquiryEditDto, body);
  const errors = flattenErrors(await validate(edit, OPTS));

  const dto = CATEGORY_DTOS[category as Category];
  if (edit.category_details && !errors.category_details) {
    if (!dto) return { errors: { category: `unknown category ${category}` } };
    const details = plainToInstance(dto, edit.category_details);
    Object.assign(errors, flattenErrors(await validate(details, OPTS), 'category_details.'));
    edit.category_details = details as Record<string, unknown>;
  }
  if (Object.keys(errors).length) return { errors };

  const value = plain(edit);
  if (value.patient_details?.is_self === true) value.patient_details.relationship = null;
  return { value };
}

// Appointments and records need the date of birth: records are released only to the verified patient.
const APPOINTMENT = ['book_appointment', 'reschedule_appointment', 'cancel_appointment', 'registration', 'prescription_copy', 'test_results', 'medical_certificate', 'repeat_prescription'];
export const REQUIRED_DETAILS: Record<Category, string[]> = {
  book_appointment: ['symptoms', 'preferred_date', 'preferred_time', 'branch_state', 'branch_city'],
  reschedule_appointment: ['existing_date', 'new_preferred_date', 'branch_state', 'branch_city'],
  cancel_appointment: ['existing_date', 'branch_state', 'branch_city'],
  prescription_copy: ['document', 'department_or_doctor'],
  test_results: ['tests_asked'],
  medical_certificate: ['certificate_type', 'illness_from_date'],
  repeat_prescription: ['medicines', 'department_or_doctor'],
  billing_insurance: ['question'],
  registration: ['branch_state', 'branch_city'],
  pharmacy_request: ['medicines'],
  test_prices: ['tests_asked'],
  hospital_timings: ['asked_about'],
  jobs: ['role_interested'],
  general_enquiry: ['question'],
};

const empty = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);

// Rule errors plus missing required details. Empty = the enquiry is complete and can be submitted (Inbox);
// anything else keeps it in Disconnected. A transferred call was handed to a human, so the bot's job is done:
// only rule errors count, not missing details.
export async function completenessErrors(
  category: string,
  patient: Record<string, unknown> | null,
  payload: { category_details?: Record<string, unknown> } & Record<string, unknown>,
  transferred = false,
): Promise<FieldErrors> {
  const errors: FieldErrors = { ...(await validateEdit(category, { patient_details: patient ?? {}, ...payload })).errors };
  if (transferred) return errors;
  const p = patient ?? {};
  const d = payload.category_details ?? {};
  const patientKeys = ['full_name', 'mobile_number', ...(APPOINTMENT.includes(category) ? ['date_of_birth'] : [])];
  for (const k of patientKeys) if (empty(p[k])) errors[`patient_details.${k}`] ??= 'required to submit';
  // Symptoms are asked only for a consultation, not for a check-up package, a test or a vaccination.
  const notNeeded = category === 'book_appointment' && d.appointment_type && d.appointment_type !== 'opd_consultation' ? ['symptoms'] : [];
  for (const k of REQUIRED_DETAILS[category as Category] ?? []) if (!notNeeded.includes(k) && empty(d[k])) errors[`category_details.${k}`] ??= 'required to submit';
  return errors;
}
