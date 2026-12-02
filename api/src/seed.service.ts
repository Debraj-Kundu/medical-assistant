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
