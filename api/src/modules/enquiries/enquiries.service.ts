import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { completenessErrors, validateEdit } from '../../common/validation';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfigurationService } from '../configuration/configuration.service';
import { ListQueryDto } from './dto';
import { dictate } from './dictate';
import { summariseConsultation } from './consultation';
import { buildSubmission, EnquiryPayload } from './submission';
import { ageOf } from '../insights/analytics';

type Json = Record<string, any>;
const FIELDS: Record<string, string[]> = {
  book_appointment: ['appointment_type', 'symptoms', 'duration', 'department_or_doctor', 'preferred_date', 'preferred_time', 'branch_state', 'branch_city'],
  reschedule_appointment: ['existing_date', 'existing_time', 'department_or_doctor', 'new_preferred_date', 'new_preferred_time', 'reason', 'branch_state', 'branch_city'],
  cancel_appointment: ['existing_date', 'existing_time', 'department_or_doctor', 'reason', 'branch_state', 'branch_city'],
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
const json = (v: unknown) => v as Prisma.InputJsonValue;
type InboxRow = {
  call_id: string; enquiry_id: string | null; enquiry_ref: string | null; patient_name: string | null; mobile_number: string | null;
  category: string | null; enquiry_type: string | null; branch_state: string | null; branch_city: string | null;
  is_urgent: boolean; language: string | null; status: string; created_at: Date;
  gender: string | null; age: number | null; channel: 'phone' | 'web'; repeat: boolean; edited: boolean; transferred: boolean; department: string | null;
  section: 'inbox' | 'submitted' | 'transferred' | 'disconnected'; missing: string[];
};

@Injectable()
export class EnquiriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigurationService,
  ) {}

  // ponytail: builds the inbox in memory from the latest 500 calls; move filters into SQL past that.
  async list(q: ListQueryDto) {
    const calls = await this.prisma.call.findMany({
      where: { kind: { in: ['intake', 'callback'] } },
      orderBy: [{ is_urgent: 'desc' }, { created_at: 'desc' }],
      take: 500,
      include: { enquiries: { orderBy: [{ created_at: 'asc' }, { enquiry_ref: 'asc' }] } },
    });
    // A repeat caller: an earlier call in this list came from the same number (last 10 digits).
    const num = (c: (typeof calls)[number]) => String(c.caller_phone || ((c.patient_details ?? c.ai_patient_details ?? {}) as Json).mobile_number || '').replace(/\D/g, '').slice(-10);
    const firstSeen = new Map<string, Date>();
    for (const c of calls) { const n = num(c); if (n.length === 10 && (!firstSeen.has(n) || c.created_at < firstSeen.get(n)!)) firstSeen.set(n, c.created_at); }
    const perCall = await Promise.all(calls.map(async (c): Promise<InboxRow[]> => {
      const patient = (c.patient_details ?? c.ai_patient_details ?? {}) as Json;
      const n = num(c);
      const base = {
        gender: patient.gender ?? null,
        age: ageOf(patient.date_of_birth, c.created_at),
        channel: (c.caller_phone || c.room_name.startsWith('call-') ? 'phone' : 'web') as 'phone' | 'web',
        repeat: n.length === 10 && firstSeen.get(n)! < c.created_at,
        transferred: c.is_transferred,
        call_id: c.id,
        patient_name: patient.full_name ?? null,
        mobile_number: patient.mobile_number ?? null,
        is_urgent: c.is_urgent,
        language: c.language,
        created_at: c.created_at,
      };
      if (c.analysis_status !== 'done' || !c.enquiries.length) {
        // Transferred calls go to Transferred at once. Otherwise: still analysing shows in the Inbox until it settles,
        // and a failed analysis is incomplete, so Disconnected.
        const failed = c.analysis_status === 'failed';
        return [{
          ...base, edited: false, department: null, enquiry_id: null, enquiry_ref: null, category: null, enquiry_type: null, branch_state: null, branch_city: null,
          status: failed ? 'failed' : 'analysing', section: c.is_transferred ? 'transferred' : failed ? 'disconnected' : 'inbox', missing: [],
        }];
      }
      return Promise.all(c.enquiries.map(async (e): Promise<InboxRow> => {
        const payload = (e.final_payload ?? e.ai_payload) as Json;
        const details = payload.category_details ?? {};
        const status = e.status === 'submitted' ? 'submitted' : e.is_edited || c.patient_details ? 'edited' : 'ready';
        const missing = e.status === 'submitted' ? [] : Object.keys(await completenessErrors(e.category, patient, payload, c.is_transferred));
        return {
          ...base,
          edited: e.is_edited || !!c.patient_details,
          enquiry_id: e.id,
          enquiry_ref: e.enquiry_ref,
          category: e.category,
          enquiry_type: e.enquiry_type,
          branch_state: details.branch_state ?? null,
          branch_city: details.branch_city ?? null,
          department: details.department_or_doctor ?? null,
          status,
          section: e.status === 'submitted' ? 'submitted' : c.is_transferred ? 'transferred' : missing.length ? 'disconnected' : 'inbox',
          missing,
        };
      }));
    }));
    const rows = perCall.flat();
    const search = q.search?.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!q.status || r.status === q.status) &&
        (!q.section || r.section === q.section) &&
        (!q.category || r.category === q.category) &&
        (q.urgent === undefined || r.is_urgent === (q.urgent === 'true')) &&
        (!search || `${r.patient_name ?? ''} ${r.mobile_number ?? ''}`.toLowerCase().includes(search)),
    );
  }

  private async load(id: string) {
    const enquiry = await this.prisma.enquiry.findUnique({ where: { id }, include: { call: true } });
    if (!enquiry) throw new NotFoundException('enquiry not found');
    return enquiry;
  }

  async edit(id: string, body: unknown) {
    const enquiry = await this.load(id);
    if (enquiry.status === 'submitted') throw new ConflictException('a submitted enquiry can no longer be edited');
    const { value, errors } = await validateEdit(enquiry.category, body);
    if (errors) throw new BadRequestException({ message: 'Validation failed', errors });

    const { patient_details, ...rest } = value!;
    const current = (enquiry.final_payload ?? enquiry.ai_payload) as EnquiryPayload;
    await this.prisma.$transaction([
      ...(patient_details
        ? [this.prisma.call.update({ where: { id: enquiry.call_id }, data: { patient_details: json(patient_details) } })]
        : []),
      this.prisma.enquiry.update({
        where: { id },
        data: { final_payload: json({ ...current, ...rest }), is_edited: true },
      }),
    ]);
    return { ok: true };
  }

  async submit(id: string) {
    const enquiry = await this.load(id);
    if (enquiry.status === 'submitted') throw new ConflictException('already submitted');
    const call = enquiry.call;
    const patient = (call.patient_details ?? call.ai_patient_details ?? {}) as Json;
    const payload = (enquiry.final_payload ?? enquiry.ai_payload) as EnquiryPayload;

    const missing = await completenessErrors(enquiry.category, patient, payload, call.is_transferred);
    if (Object.keys(missing).length) throw new BadRequestException({ message: 'Complete these fields before submitting', errors: missing });
    const { value } = await validateEdit(enquiry.category, { patient_details: patient, ...payload });

    const { patient_details, ...cleanPayload } = value!;
    const { hospital_name } = await this.config.all();
    const submission = buildSubmission({
      enquiry,
      call,
      patient: patient_details as Json,
      payload: cleanPayload,
      patientEdited: call.patient_details !== null,
      hospitalName: hospital_name,
    });
    const { count } = await this.prisma.enquiry.updateMany({
      where: { id, status: { not: 'submitted' } },
      data: { status: 'submitted', submitted_at: new Date(), submission_payload: json(submission) },
    });
    if (!count) throw new ConflictException('already submitted');
    return submission;
  }

  async dictate(id: string, body: Record<string, unknown>) {
    const enquiry = await this.load(id);
    if (enquiry.status === 'submitted') throw new ConflictException('a submitted enquiry can no longer be edited');
    return dictate(enquiry.category, FIELDS[enquiry.category] ?? [], body);
  }

  /**
   * The doctor ended an interpreter session held for this enquiry. Marks it pending at once (the screen goes back to the
   * enquiry straight away), then writes the doctor's note in the background once the agent has saved the session.
   */
  async consult(id: string, body: Record<string, unknown>) {
    await this.load(id);
    const room = typeof body?.room_name === 'string' ? body.room_name : '';
    if (!/^interp-[0-9a-f-]{36}$/.test(room)) throw new BadRequestException('room_name of an interpreter session is required');
    const lang = (v: unknown) => (typeof v === 'string' && /^[a-z]{2}$/.test(v) ? v : null);
    const doctor = lang(body.doctor_language) ?? 'en';
    const patient = lang(body.patient_language) ?? 'hi';
    const base = { room_name: room, doctor_language: doctor, patient_language: patient };
    await this.setConsultation(id, { status: 'pending', ...base });
    void this.writeConsultation(id, base);
    return { status: 'pending' };
  }

  private async writeConsultation(id: string, base: { room_name: string; doctor_language: string; patient_language: string }) {
    try {
      // The agent saves the session (with its lines) a few seconds after the doctor leaves the room.
      let call = null;
      for (let i = 0; i < 30 && !call; i++) {
        call = await this.prisma.call.findUnique({ where: { room_name: base.room_name }, include: { conversation: { orderBy: { seq: 'asc' } } } });
        if (!call) await new Promise((r) => setTimeout(r, 2000));
      }
      if (!call) throw new Error('The session was not saved. Try the consultation again.');
      if (!call.conversation.length) throw new Error('Nothing was said in the session.');
      const note = await summariseConsultation(call.conversation, LANG_NAMES[base.doctor_language] ?? base.doctor_language, LANG_NAMES[base.patient_language] ?? base.patient_language);
      await this.setConsultation(id, { status: 'done', ...base, call_id: call.id, duration: call.duration, ...note, created_at: new Date().toISOString() });
    } catch (e) {
      await this.setConsultation(id, { status: 'failed', ...base, error: (e as Error).message }).catch(() => undefined);
    }
  }

  private setConsultation(id: string, value: Record<string, unknown>) {
    return this.prisma.enquiry.update({ where: { id }, data: { consultation: value as Prisma.InputJsonValue } });
  }
}

const LANG_NAMES: Record<string, string> = {
  en: 'English', hi: 'Hindi', bn: 'Bengali', ta: 'Tamil', te: 'Telugu', kn: 'Kannada', ml: 'Malayalam', mr: 'Marathi', gu: 'Gujarati', pa: 'Punjabi', od: 'Odia',
};
