import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shiftDate, todayIst } from './common/validation';
import { DEFAULT_MESSAGES } from './modules/configuration/configuration.service';
import { buildSubmission } from './modules/enquiries/submission';

type SeedCall = {
  room_name: string;
  minutes_ago: number;
  duration: number;
  language: string;
  is_urgent: boolean;
  red_flag_reason: string | null;
  is_transferred?: boolean;
  transfer_reason?: string | null;
  summary: string;
  unanswered_questions: string[];
  ai_patient_details: Record<string, unknown>;
  conversation: { role: string; content: string; content_en?: string }[];
  enquiries: { enquiry_type: string; category: string; ai_payload: Record<string, any>; submitted?: boolean }[];
};

// "@today+3" / "@today-10" in seed data become real dates, so the demo stays valid on any day.
export function resolveSeedDates<T>(v: T): T {
  if (typeof v === 'string') {
    const m = /^@today([+-]\d+)?$/.exec(v);
    return (m ? shiftDate(todayIst(), Number(m[1] ?? 0)) : v) as T;
  }
  if (Array.isArray(v)) return v.map(resolveSeedDates) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveSeedDates(x)])) as T;
  return v;
}

const HISTORY_DAYS = 180;
const IST_MS = 330 * 60_000;

// Small seeded PRNG so the history is the same on every fresh database.
function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HISTORY_MARKER = '__seed_history_h2_done';
// Sample data for every screen (enquiries of every kind, follow-ups, reminders, reports, camps, schedule updates,
// voice notes, sharing consents). Made-up people; mobiles use the unused 90000 range.
const SAMPLE_MARKER = '__seed_samples_v1_done';
// Enquiries already submitted to the hospital today, so the hospital view has something to show.
const HOSPITAL_MARKER = '__seed_hospital_v1_done';
// Patient Passport look-ups: allowed views by partner hospitals and refused attempts.
const PASSPORT_MARKER = '__seed_passport_v1_done';
// Rows per INSERT. Postgres allows 32,767 bind parameters per statement; these stay well under it.
const CALL_CHUNK = 500;
const LINE_CHUNK = 2000;
const ENQUIRY_CHUNK = 500;

type Planned = {
  call: Prisma.callCreateManyInput & { id: string };
  lines: Omit<Prisma.conversationCreateManyInput, 'call_id'>[];
  enquiries: { id: string; enquiry_type: string; category: string; ai_payload: Record<string, any>; submit: boolean }[];
  patient: Record<string, unknown>;
};

const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));

// Idempotent: every step checks what is already there, so it is safe to run on every deploy or start.
// Run by `npm run seed` (Render build step, docker start), not at API boot, so cold starts stay fast.
// Rows are inserted in bulk (a handful of statements, not thousands), because a remote database turns every
// round trip into tens of milliseconds.
export class Seeder {
  private readonly log = { log: (m: string) => console.log(`[seed] ${m}`) };

  constructor(private readonly prisma: PrismaClient) {}

  async run() {
    await this.prisma.configuration.createMany({
      data: Object.entries(DEFAULT_MESSAGES).map(([key, value]) => ({ key, value })),
      skipDuplicates: true,
    });
    await this.samples();
    await this.hospitalSamples();
    await this.passportSamples();
    const calls: SeedCall[] = resolveSeedDates(JSON.parse(readFileSync(join(__dirname, '..', 'prisma', 'seed', 'demo_calls.json'), 'utf8')));
    if (!(await this.prisma.call.count())) {
      await this.insertAll(calls.map((c) => this.plan(c, c.room_name, new Date(Date.now() - c.minutes_ago * 60_000), false)));
      this.log.log(`seeded ${calls.length} demo calls`);
    }
    // History for the analytics page: ~6 months of past calls cloned from the demo calls, already submitted.
    // Times of day, call lengths and the call mix are varied so the charts look like real traffic.
    // Prefix bumped to h2- when the shape changed; older h1 history is replaced.
    if (await this.prisma.configuration.findUnique({ where: { key: HISTORY_MARKER } })) return;
    // No marker means no history yet, or an earlier run was interrupted halfway: start the history clean.
    await this.prisma.call.deleteMany({ where: { OR: [{ room_name: { startsWith: 'hist-' } }, { room_name: { startsWith: 'h2-' } }] } });
    const rnd = mulberry32(42);
    const pick = <T>(xs: [T, number][]) => {
      let r = rnd() * xs.reduce((a, [, w]) => a + w, 0);
      for (const [x, w] of xs) if ((r -= w) < 0) return x;
      return xs[0][0];
    };
    // Template mix: bookings dominate, emergencies and transfers are rare.
    const mix = calls.map((c, i): [SeedCall, number] => [c, c.is_urgent || c.is_transferred ? 0.6 : c.enquiries[0].category === 'book_appointment' ? 3 : 1.5 + (i % 2)]);
    // IST hour weights: OPD peaks late morning and early evening.
    const hours: [number, number][] = [[7, 1], [8, 3], [9, 6], [10, 9], [11, 10], [12, 8], [13, 5], [14, 5], [15, 6], [16, 7], [17, 9], [18, 8], [19, 6], [20, 4], [21, 2], [22, 1]];
    const istMidnight = new Date(Date.now() + IST_MS);
    istMidnight.setUTCHours(0, 0, 0, 0);
    const history: Planned[] = [];
    for (let d = 1; d <= HISTORY_DAYS; d++) {
      const day = new Date(istMidnight.getTime() - d * 86_400_000 - IST_MS); // IST midnight, as UTC
      const dow = new Date(day.getTime() + IST_MS).getUTCDay();
      const growth = 1 + (HISTORY_DAYS - d) / HISTORY_DAYS; // traffic doubles over the period
      const perDay = Math.round((dow === 0 ? 1.5 : dow === 6 ? 3 : 4.5) * growth * (0.6 + rnd() * 0.8));
      for (let i = 0; i < perDay; i++) {
        const c = pick(mix);
        const created_at = new Date(day.getTime() + (pick(hours) * 60 + Math.floor(rnd() * 60)) * 60_000);
        history.push(this.plan({ ...c, duration: Math.round(c.duration * (0.5 + rnd() * 1.2)) }, `h2-${d}-${i}`, created_at, true));
      }
    }
    await this.insertAll(history);
    await this.prisma.configuration.upsert({ where: { key: HISTORY_MARKER }, create: { key: HISTORY_MARKER, value: 'done' }, update: { value: 'done' } });
    this.log.log(`seeded ${history.length} history calls over ${HISTORY_DAYS} days`);
  }

  /** One-time sample data so every screen and filter has something to show. Safe to run again: it checks a marker. */
  private async samples() {
    if (await this.prisma.configuration.findUnique({ where: { key: SAMPLE_MARKER } })) return;
    const rnd = mulberry32(7);
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
    const H = 3_600_000, D = 24 * H, now = Date.now();
    const phone = (i: number) => `90000${String(10000 + i * 137).slice(-5)}`;
    const people: [string, 'male' | 'female', string][] = [
      ['Anil Kumar', 'male', '1979-04-11'], ['Priya Nair', 'female', '1990-09-23'], ['Mohammed Irfan', 'male', '1985-01-30'],
      ['Lakshmi Devi', 'female', '1958-12-05'], ['Arjun Reddy', 'male', '2001-07-17'], ['Sunita Sharma', 'female', '1969-03-08'],
      ['Ravi Shankar', 'male', '1952-10-21'], ['Meena Kumari', 'female', '2015-05-14'], ['Suresh Patil', 'male', '1974-08-02'],
      ['Fatima Begum', 'female', '1983-02-19'], ['Karthik Iyer', 'male', '1995-11-27'], ['Divya Menon', 'female', '1998-06-09'],
      ['Gurpreet Singh', 'male', '1966-01-15'], ['Ananya Das', 'female', '2009-04-03'], ['Vikram Joshi', 'male', '1988-12-12'],
      ['Kavita Rao', 'female', '1945-07-29'],
    ];
    const branches: [string, string][] = [['Karnataka', 'Bengaluru'], ['Maharashtra', 'Pune'], ['Maharashtra', 'Mumbai'], ['Tamil Nadu', 'Chennai'],
      ['Telangana', 'Hyderabad'], ['Delhi', 'New Delhi'], ['West Bengal', 'Kolkata'], ['Kerala', 'Kochi']];
    const depts: [string, string][] = [['Cardiology', 'Chest pain on climbing stairs'], ['Orthopaedics', 'Knee pain'], ['General Medicine', 'Fever and body ache'],
      ['Dermatology', 'Skin rash'], ['Paediatrics', 'Cough and cold'], ['ENT', 'Ear pain'], ['Gynaecology', 'Irregular periods'], ['Neurology', 'Frequent headaches']];
    const langs = ['en', 'hi', 'mixed', 'ta', 'te', 'kn', 'ml', 'bn', 'mr', 'gu', 'pa'] as const;
    const cats = ['book_appointment', 'book_appointment', 'book_appointment', 'reschedule_appointment', 'cancel_appointment', 'test_results', 'billing_insurance', 'hospital_timings'];

    // ~30 inbound calls over the last 3 weeks: every language, branch, gender and age group; some repeat callers,
    // some missing details, some transferred, a few urgent; most still waiting in the Inbox.
    const planned: Planned[] = [];
    for (let i = 0; i < 30; i++) {
      const [name, gender, dob] = people[(i % 22) % people.length]; // a repeat caller (same number) is the same person
      const [state, city] = branches[i % branches.length];
      const [dept, symptom] = depts[(i * 3) % depts.length];
      const category = cats[i % cats.length];
      const lang = langs[i % langs.length];
      const missingDob = i % 7 === 3;
      const details: Record<string, unknown> = category === 'book_appointment'
        ? { symptoms: symptom, duration: `${2 + (i % 5)} days`, department_or_doctor: dept, preferred_date: shiftDate(todayIst(), 1 + (i % 6)), preferred_time: ['10:00', '11:30', '16:00', '18:00'][i % 4], branch_state: state, branch_city: city }
        : category === 'reschedule_appointment'
          ? { existing_date: shiftDate(todayIst(), 1), department_or_doctor: dept, new_preferred_date: shiftDate(todayIst(), 4), branch_state: state, branch_city: city }
          : category === 'cancel_appointment'
            ? { existing_date: shiftDate(todayIst(), 2), department_or_doctor: dept, reason: 'Feeling better', branch_state: state, branch_city: city }
            : category === 'test_results' ? { tests_asked: 'CBC and thyroid profile', test_date: shiftDate(todayIst(), -3), delivery_mode: 'whatsapp' }
              : category === 'billing_insurance' ? { question: 'Is cashless treatment available?', insurer_or_scheme: 'Star Health', answer_given: 'Yes, at the insurance desk' }
                : {};
      const urgent = i % 11 === 5;
      const transferred = i % 9 === 4;
      const created = new Date(now - (i < 6 ? i * 2 * H + 20 * 60_000 : (i - 5) * 0.7 * D));
      const p = planned.length;
      planned.push(this.plan({
        room_name: '', minutes_ago: 0, duration: 70 + Math.round(rnd() * 200), language: lang, is_urgent: urgent,
        red_flag_reason: urgent ? 'Severe chest pain with sweating' : null, is_transferred: transferred,
        transfer_reason: transferred ? 'Caller asked to speak to a person' : null,
        summary: `${name} called about ${category.replace(/_/g, ' ')}${category === 'book_appointment' ? ` with ${dept} at the ${city} branch` : ''}.`,
        unanswered_questions: i % 6 === 2 ? ['Is there parking for two-wheelers?'] : [],
        ai_patient_details: { full_name: name, gender, date_of_birth: missingDob ? null : dob, mobile_number: phone(i % 22), is_self: i % 4 !== 1, relationship: i % 4 === 1 ? 'son' : null },
        conversation: [
          { role: 'assistant', content: 'Namaste! I am Veda, the virtual assistant of Veda Medical Hospital. How can I help you today?' },
          { role: 'user', content: category === 'book_appointment' ? `I need an appointment. ${symptom}.` : `I am calling about ${category.replace(/_/g, ' ')}.` },
          { role: 'assistant', content: 'Sure, I can help with that. May I have your full name and mobile number?' },
          { role: 'user', content: `${name}, ${phone(i % 22)}.` },
        ],
        enquiries: [{ enquiry_type: ['book_appointment', 'reschedule_appointment', 'cancel_appointment'].includes(category) ? 'medical' : 'administrative', category, ai_payload: { category_details: details }, submitted: i % 5 === 4 }],
      }, `sample-${i}`, created, false));
      // Phone calls carry the caller's number (repeat callers share one); others came from the website.
      if (i % 3 !== 2) planned[p].call.caller_phone = `+91${phone(i % 22)}`;
    }
    await this.insertAll(planned);

    // Outreach: follow-ups, the three campaigns and schedule updates, with every status and answer.
    const fu: Prisma.followupCreateManyInput[] = [];
    const add = (i: number, kind: string, extra: Partial<Prisma.followupCreateManyInput>) => {
      const [name] = people[i % people.length];
      const created = new Date(now - (i % 12) * 1.5 * D - (i % 5) * H);
      fu.push({ patient_name: name, phone: `+91${phone(i)}`, kind, channel: i % 6 === 5 ? 'browser' : 'phone', created_at: created, due_at: created, updated_at: created, reason: '', ...extra });
    };
    const checkup: [string, string, string, boolean, number][] = [
      ['completed', 'recovering', 'Feeling much better, taking medicines on time.', false, 1],
      ['completed', 'not_improving', 'Still has fever after 4 days; wants the doctor to call.', true, 1],
      ['completed', 'recovering', 'Pain reduced. No new problems.', false, 2],
      ['call_later', 'call_later', 'Patient was driving; asked to call in the evening.', false, 1],
      ['no_answer', '', 'No answer after 3 tries', true, 3],
      ['scheduled', '', 'No answer (try 1 of 3)', false, 1],
      ['completed', 'wrong_person', 'The number belongs to someone else.', true, 1],
      ['completed', 'recovering', 'Stitches healing well.', false, 1],
    ];
    for (let i = 0; i < 12; i++) {
      const [status, outcome, summary, att, tries] = checkup[i % checkup.length];
      add(i, 'checkup', { reason: `${depts[i % depts.length][1]}, ${depts[i % depts.length][0]}`, status, outcome: outcome || null, outcome_summary: summary, needs_attention: att, attempts: tries });
    }
    const campaigns: Record<string, { reason: string; rows: [string, string, string, boolean][] }> = {
      reminder: { reason: 'Appointment reminder', rows: [['completed', 'will_come', 'Will come as booked.', false], ['completed', 'reschedule', 'Wants Saturday morning instead.', true], ['completed', 'cancel', 'Going out of town; cancel.', true], ['call_later', 'call_later', 'Busy, call later.', false], ['no_answer', '', 'No answer after 3 tries', true], ['completed', 'will_come', 'Will come with old reports.', false]] },
      report: { reason: 'Report ready', rows: [['completed', 'will_collect', 'Will collect tomorrow.', false], ['completed', 'wants_doctor_call', 'Worried about sugar level; wants the doctor to call.', true], ['completed', 'will_collect', 'Will send a family member.', false], ['scheduled', '', 'No answer (try 1 of 3)', false]] },
      camp: { reason: 'Free eye check-up camp', rows: [['completed', 'will_attend', 'Coming with 2 family members.', false], ['completed', 'not_interested', 'Not interested this time.', false], ['completed', 'will_attend', 'Will attend.', false], ['call_later', 'call_later', 'Call on Sunday.', false], ['no_answer', '', 'No answer after 3 tries', true]] },
    };
    let n = 20;
    for (const [campaign, c] of Object.entries(campaigns)) {
      const batch = randomUUID();
      for (const [status, outcome, summary, att] of c.rows) {
        add(n++, 'notice', { reason: c.reason, batch_id: batch, status, outcome: outcome || null, outcome_summary: summary, needs_attention: att, attempts: status === 'no_answer' ? 3 : 1,
          notice: { campaign, type: 'moved', doctor: '', department: '', delay_minutes: null, new_time: null, note: null, update: c.reason, ask: '' } });
      }
    }
    const updates: [string, string, 'late' | 'absent' | 'moved', number | null, string | null][] = [
      ['Dr. Mehta', 'Orthopaedics', 'late', 45, null], ['Dr. Fernandes', 'Cardiology', 'absent', null, null], ['MRI scan', 'Radiology', 'moved', null, '4:30 pm']];
    const answers: [string, string, string, boolean][] = [['completed', 'will_come', 'Will come at the new time.', false], ['completed', 'reschedule', 'Wants a new date next week.', true], ['completed', 'cancel', 'Cancelled.', false], ['no_answer', '', 'No answer after 3 tries', true]];
    for (const [doctor, department, type, delay, time] of updates) {
      const batch = randomUUID();
      for (const [status, outcome, summary, att] of answers) {
        add(n++, 'notice', { reason: `${doctor} schedule update`, batch_id: batch, status, outcome: outcome || null, outcome_summary: summary, needs_attention: att, attempts: status === 'no_answer' ? 3 : 1,
          notice: { type, doctor, department, delay_minutes: delay, new_time: time, note: null, update: '', ask: '' } });
      }
    }
    await this.prisma.followup.createMany({ data: fu });

    // Voice notes from doctors and nurses.
    const notes = [
      ['Dr. Rao', 'BP 150/95. Started on amlodipine 5 mg once daily. Review in 2 weeks with home BP readings.'],
      ['Sister Mary', 'Ward round: patient comfortable, took breakfast, drip removed at 9 am.'],
      ['Dr. Khan', 'Knee X-ray shows mild arthritis. Advised physiotherapy 3 times a week and weight loss.'],
      ['Dr. Rao', 'Fever settled. Continue paracetamol only if temperature is above 100 F.'],
      ['Nurse Priya', 'Called patient: taking medicines on time, no side effects.'],
      ['Dr. Iyer', 'Discharge advice: soft diet for 3 days, dressing change on alternate days.'],
    ];
    await this.prisma.voice_note.createMany({ data: notes.map(([author, text], i) => ({
      author, text, patient_name: i === 1 ? null : people[i * 2][0], engine: i % 2 ? 'openai' : 'wispr', created_at: new Date(now - i * 0.9 * D) })) });

    // Patient Passport: registered patients and sharing consents (one withdrawn).
    for (let i = 0; i < 4; i++) {
      const [full_name, , date_of_birth] = people[i];
      const pt = await this.prisma.patient.upsert({ where: { mobile: phone(i) }, update: {}, create: { mobile: phone(i), full_name, date_of_birth, home_hospital: DEFAULT_MESSAGES.hospital_name } });
      await this.prisma.consent.create({ data: { patient_id: pt.id, granted_to: ['Sunrise Clinic, Bengaluru', 'CarePoint Hospital, Delhi', 'City Heart Centre, Pune', 'Sunrise Clinic, Bengaluru'][i],
        granted_via: i === 1 ? 'staff' : 'voice', granted_at: new Date(now - (i + 1) * 2 * D), revoked_at: i === 3 ? new Date(now - D) : null } });
    }

    await this.prisma.configuration.upsert({ where: { key: SAMPLE_MARKER }, create: { key: SAMPLE_MARKER, value: 'done' }, update: { value: 'done' } });
    this.log.log(`seeded samples: ${planned.length} enquiry calls, ${fu.length} outreach calls, ${notes.length} notes, 4 consents`);
  }

  /** About a dozen enquiries submitted to the hospital earlier today, across branches, languages and departments. */
  private async hospitalSamples() {
    if (await this.prisma.configuration.findUnique({ where: { key: HOSPITAL_MARKER } })) return;
    const now = Date.now();
    const rows: [string, 'male' | 'female', string, string, string, string, string, string, boolean][] = [
      // name, gender, dob, language, state, city, department, symptom, urgent
      ['Rohit Malhotra', 'male', '1984-02-10', 'hi', 'Delhi', 'New Delhi', 'Cardiology', 'Chest tightness while walking', true],
      ['Shalini Gupta', 'female', '1991-06-21', 'en', 'Karnataka', 'Bengaluru', 'Dermatology', 'Itchy rash on arms', false],
      ['Venkatesh Rao', 'male', '1960-09-03', 'te', 'Telangana', 'Hyderabad', 'Orthopaedics', 'Lower back pain', false],
      ['Nandini Pillai', 'female', '1978-12-15', 'ml', 'Kerala', 'Kochi', 'Gynaecology', 'Irregular periods', false],
      ['Sanjay Deshmukh', 'male', '1970-04-28', 'mr', 'Maharashtra', 'Pune', 'General Medicine', 'Fever for 3 days', false],
      ['Aarav Shah', 'male', '2016-08-08', 'gu', 'Maharashtra', 'Mumbai', 'Paediatrics', 'Cough and cold', false],
      ['Rupa Banerjee', 'female', '1955-01-19', 'bn', 'West Bengal', 'Kolkata', 'Neurology', 'Frequent headaches', false],
      ['Selvi Murugan', 'female', '1987-03-30', 'ta', 'Tamil Nadu', 'Chennai', 'ENT', 'Ear pain', false],
      ['Harpreet Kaur', 'female', '1993-11-11', 'pa', 'Delhi', 'New Delhi', 'General Medicine', 'Body ache and weakness', false],
      ['Imran Sheikh', 'male', '1981-07-07', 'mixed', 'Karnataka', 'Bengaluru', 'Cardiology', 'High BP readings', false],
      ['Deepa Hegde', 'female', '1968-05-25', 'kn', 'Karnataka', 'Bengaluru', 'Orthopaedics', 'Knee pain', false],
      ['Manoj Tiwari', 'male', '1949-10-02', 'hi', 'Maharashtra', 'Pune', 'Cardiology', 'Breathless on stairs', true],
    ];
    const planned = rows.map(([name, gender, dob, language, state, city, dept, symptom, urgent], i) => {
      const mobile = `90001${String(10000 + i * 211).slice(-5)}`;
      const it = this.plan({
        room_name: '', minutes_ago: 0, duration: 90 + i * 13, language, is_urgent: urgent, red_flag_reason: urgent ? `${symptom}; advised to go to emergency now` : null,
        summary: `${name} booked ${dept} at the ${city} branch for: ${symptom.toLowerCase()}.`, unanswered_questions: [],
        ai_patient_details: { full_name: name, gender, date_of_birth: dob, mobile_number: mobile, is_self: i % 3 !== 0, relationship: i % 3 === 0 ? 'daughter' : null },
        conversation: [
          { role: 'assistant', content: 'Namaste! I am Veda, the virtual assistant of Veda Medical Hospital. How can I help you today?' },
          { role: 'user', content: `I need an appointment. ${symptom}.` },
          { role: 'assistant', content: `I have booked ${dept} for you at our ${city} branch. You will get a confirmation shortly.` },
        ],
        enquiries: [{ enquiry_type: 'medical', category: 'book_appointment', submitted: true, ai_payload: { category_details: {
          appointment_type: 'opd_consultation', symptoms: symptom, duration: `${1 + (i % 6)} days`, department_or_doctor: dept, preferred_date: shiftDate(todayIst(), 1 + (i % 4)),
          preferred_time: ['09:30', '11:00', '15:30', '17:00'][i % 4], branch_state: state, branch_city: city } } }],
      }, `hosp-${i}`, new Date(now - (i + 1) * 12 * 60_000), false);
      if (i % 4 !== 3) it.call.caller_phone = `+91${mobile}`;
      return it;
    });
    await this.insertAll(planned);
    await this.prisma.configuration.upsert({ where: { key: HOSPITAL_MARKER }, create: { key: HOSPITAL_MARKER, value: 'done' }, update: { value: 'done' } });
    this.log.log(`seeded ${planned.length} enquiries submitted to the hospital today`);
  }

  /** Access log entries for the Patient Passport: partner hospitals opening files, and refused attempts. */
  private async passportSamples() {
    if (await this.prisma.configuration.findUnique({ where: { key: PASSPORT_MARKER } })) return;
    const consents = await this.prisma.consent.findMany({ orderBy: { granted_at: 'asc' } });
    if (!consents.length) return;
    const now = Date.now(), H = 3_600_000;
    const partners = ['Sunrise Clinic, Bengaluru', 'CarePoint Hospital, Delhi', 'City Heart Centre, Pune'];
    const data: Prisma.access_logCreateManyInput[] = [];
    consents.forEach((c, i) => {
      const at = (h: number) => new Date(now - (i * 5 + h) * H);
      if (c.revoked_at) {
        // Withdrawn: the hospital's next look-up is refused.
        data.push({ patient_id: c.patient_id, hospital: c.granted_to, action: 'view_record', allowed: false, at: at(1) });
      } else {
        // Active: the hospital with consent opens the file; a hospital without consent is refused.
        data.push({ patient_id: c.patient_id, hospital: c.granted_to, action: 'view_record', allowed: true, at: at(2) });
        data.push({ patient_id: c.patient_id, hospital: partners.find((p) => p !== c.granted_to)!, action: 'view_record', allowed: false, at: at(1) });
      }
    });
    await this.prisma.access_log.createMany({ data });
    await this.prisma.configuration.upsert({ where: { key: PASSPORT_MARKER }, create: { key: PASSPORT_MARKER, value: 'done' }, update: { value: 'done' } });
    this.log.log(`seeded ${data.length} passport look-ups`);
  }

  private plan(c: SeedCall, room_name: string, created_at: Date, submitAll: boolean): Planned {
    const id = randomUUID();
    return {
      call: {
        id,
        room_name,
        started_at: new Date(created_at.getTime() - c.duration * 1000),
        ended_at: created_at,
        duration: c.duration,
        language: c.language,
        ai_patient_details: c.ai_patient_details as Prisma.InputJsonValue,
        summary: c.summary,
        is_urgent: c.is_urgent,
        red_flag_reason: c.red_flag_reason,
        is_transferred: c.is_transferred ?? false,
        transfer_reason: c.transfer_reason ?? null,
        unanswered_questions: c.unanswered_questions,
        analysis_status: 'done',
        created_at,
      },
      lines: c.conversation.map((t, seq) => ({ seq, start_ms: seq * 6000, ...t })),
      enquiries: c.enquiries.map((e) => ({
        id: randomUUID(),
        enquiry_type: e.enquiry_type,
        category: e.category,
        ai_payload: { ...e.ai_payload, unanswered_questions: c.unanswered_questions, summary: c.summary },
        submit: submitAll || Boolean(e.submitted),
      })),
      patient: c.ai_patient_details,
    };
  }

  private async insertAll(items: Planned[]) {
    const total = items.reduce((n, it) => n + it.enquiries.length, 0);
    // Reserve enquiry numbers from the same sequence the column default uses, in one round trip.
    const refs = total
      ? (await this.prisma.$queryRaw<{ n: bigint }[]>`SELECT nextval('enquiry_ref_seq') AS n FROM generate_series(1, ${total}::int)`).map((r) => `ENQ-${String(r.n).padStart(6, '0')}`)
      : [];

    const enquiryRows: Prisma.enquiryCreateManyInput[] = [];
    let next = 0;
    for (const it of items) {
      for (const e of it.enquiries) {
        const enquiry_ref = refs[next++];
        const row: Prisma.enquiryCreateManyInput = {
          id: e.id,
          enquiry_ref,
          call_id: it.call.id,
          enquiry_type: e.enquiry_type,
          category: e.category,
          ai_payload: e.ai_payload as Prisma.InputJsonValue,
          created_at: it.call.created_at,
        };
        if (e.submit) {
          const submission = buildSubmission({
            enquiry: { enquiry_ref, call_id: it.call.id, enquiry_type: e.enquiry_type, category: e.category, is_edited: false },
            call: { is_urgent: it.call.is_urgent!, red_flag_reason: it.call.red_flag_reason ?? null, language: it.call.language ?? null, recording_url: null, created_at: it.call.created_at as Date },
            patient: it.patient,
            payload: e.ai_payload,
            patientEdited: false,
            hospitalName: DEFAULT_MESSAGES.hospital_name,
          });
          Object.assign(row, { status: 'submitted', submitted_at: it.call.created_at, submission_payload: submission as Prisma.InputJsonValue });
        }
        enquiryRows.push(row);
      }
    }

    for (const part of chunks(items.map((it) => it.call), CALL_CHUNK)) await this.prisma.call.createMany({ data: part });
    const lineRows = items.flatMap((it) => it.lines.map((l) => ({ ...l, call_id: it.call.id })));
    for (const part of chunks(lineRows, LINE_CHUNK)) await this.prisma.conversation.createMany({ data: part });
    for (const part of chunks(enquiryRows, ENQUIRY_CHUNK)) await this.prisma.enquiry.createMany({ data: part });
  }
}
