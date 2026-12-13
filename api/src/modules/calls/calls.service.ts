import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { last10 } from '../../common/livekit';
import { PrismaService } from '../../prisma/prisma.service';
import { FollowupsService } from '../followups/followups.module';
import { AnalysisTrigger } from './analysis.trigger';
import { CallEndDto } from './dto';

/** What an enquiry was about, as a phrase Veda can say: "your knee pain", "the staff nurse job", "the price of a CBC test". */
function topic(category: string, d: Record<string, any>): string | undefined {
  const s = (v: unknown) => (Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v.trim() : '');
  const dept = s(d.department_or_doctor);
  switch (category) {
    case 'book_appointment': return s(d.symptoms) ? `your ${s(d.symptoms)}` : dept ? `your ${dept} appointment` : undefined;
    case 'reschedule_appointment': return `moving your ${dept ? dept + ' ' : ''}appointment`;
    case 'cancel_appointment': return `cancelling your ${dept ? dept + ' ' : ''}appointment`;
    case 'prescription_copy': return d.document === 'discharge_summary' ? 'a copy of your discharge summary' : d.document === 'doctor_letter' ? "a doctor's letter" : 'a copy of your prescription';
    case 'test_results': return s(d.tests_asked) ? `your ${s(d.tests_asked)} report` : 'your test report';
    case 'medical_certificate': return d.certificate_type === 'fitness' ? 'a fitness certificate' : 'a medical certificate';
    case 'repeat_prescription': return s(d.medicines) ? `a repeat prescription for ${s(d.medicines)}` : 'a repeat prescription';
    case 'registration': return 'registering as a new patient';
    case 'pharmacy_request': return s(d.medicines) ? `${s(d.medicines)} from the pharmacy` : 'the pharmacy';
    case 'billing_insurance': return s(d.question) || 'your bill or insurance';
    case 'test_prices': return s(d.tests_asked) ? `the price of ${s(d.tests_asked)}` : 'test prices';
    case 'hospital_timings': return s(d.asked_about) ? `the timings for ${s(d.asked_about)}` : 'hospital timings';
    case 'jobs': return s(d.role_interested) ? `the ${s(d.role_interested)} job` : 'a job at the hospital';
    default: return s(d.question) || undefined;
  }
}

@Injectable()
export class CallsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly followups: FollowupsService,
    private readonly analysis: AnalysisTrigger,
  ) {}

  async end(dto: CallEndDto) {
    const existing = await this.prisma.call.findUnique({ where: { room_name: dto.room_name }, select: { id: true } });
    if (existing) return existing;
    const started = new Date(dto.started_at);
    const ended = new Date(dto.ended_at);
    const kind = dto.kind ?? 'intake';
    const call = await this.prisma.call.create({
      data: {
        room_name: dto.room_name,
        kind,
        caller_phone: dto.caller_phone ?? null,
        live_details: (dto.live_details ?? undefined) as Prisma.InputJsonValue | undefined,
        // Follow-up and interpreter calls are not enquiries: the analysis worker skips them.
        analysis_status: kind === 'intake' || kind === 'callback' ? 'pending' : 'done',
        started_at: started,
        ended_at: ended,
        duration: Math.max(0, Math.round((ended.getTime() - started.getTime()) / 1000)),
        recording_url: dto.recording_url ?? null,
        is_urgent: dto.is_urgent ?? false,
        red_flag_reason: dto.red_flag_reason ?? null,
        is_transferred: dto.is_transferred ?? false,
        transfer_reason: dto.transfer_reason ?? null,
        conversation: { create: dto.transcript.map((t, seq) => ({ seq, role: t.role, content: t.content, start_ms: t.start_ms })) },
      },
      select: { id: true },
    });
    if (kind === 'intake' || kind === 'callback') this.analysis.kick();
    if (dto.followup_id) await this.followups.complete(dto.followup_id, dto.followup_result ?? null, !!dto.is_urgent, dto.red_flag_reason ?? null);
    return call;
  }

  /**
   * Caller ID for the voice agent: this number's intake calls in the last 7 days, with the latest one's patient and
   * issue, so Veda can greet a returning caller by name and ask if it is the same problem.
   */
  async recent(phoneRaw: string, days = 7) {
    const phone = last10(phoneRaw);
    if (phone.length !== 10) return { calls_this_week: 0 };
    const since = new Date(Date.now() - Math.max(1, Math.min(days, 180)) * 24 * 3600 * 1000);
    const calls = (
      await this.prisma.call.findMany({
        where: { created_at: { gte: since }, kind: { in: ['intake', 'callback'] } },
        orderBy: { created_at: 'desc' },
        select: { created_at: true, caller_phone: true, summary: true, language: true, patient_details: true, ai_patient_details: true, live_details: true, enquiries: { select: { enquiry_type: true, category: true, ai_payload: true, final_payload: true } } },
      })
    ).filter((c) => {
      // Phone calls match on caller ID. Web calls have none, so they match on the mobile number the caller gave and
      // Veda read back; otherwise a web call would be ignored and an older phone call's topic greeted instead.
      const said = (x: unknown) => last10(String((x as Record<string, unknown> | null)?.mobile_number ?? ''));
      return last10(c.caller_phone) === phone || said(c.patient_details) === phone || said(c.ai_patient_details) === phone;
    });
    if (!calls.length) return { calls_this_week: 0 };
    // Short or unfinished calls often hold no name or issue, so take each fact from the latest call this week that has it.
    const pick = (...v: unknown[]) => v.find((x) => typeof x === 'string' && x.trim()) as string | undefined;
    const facts = calls.map((c) => {
      const live = (c.live_details ?? {}) as Record<string, any>;
      const patient = { ...live, ...((c.ai_patient_details ?? {}) as Record<string, any>), ...((c.patient_details ?? {}) as Record<string, any>) };
      const asks = c.enquiries.map((e) => ({ category: e.category, d: (((e.final_payload ?? e.ai_payload) as Record<string, any>)?.category_details ?? {}) as Record<string, any> }));
      const booking = asks.find((a) => a.d.symptoms || a.d.department_or_doctor)?.d ?? {};
      const issue = pick(...asks.map((a) => topic(a.category, a.d)), live.symptoms && `your ${live.symptoms}`, live.reason);
      return { c, live, patient, issue, department: pick(booking.department_or_doctor, live.department_or_doctor) };
    });
    const first = <T>(f: (x: (typeof facts)[number]) => T | undefined | null) => facts.map(f).find((v) => v !== undefined && v !== null && v !== '');
    const named = facts.find((x) => pick(x.patient.full_name)) ?? facts[0];
    const p = named.patient;
    const spoken = first((x) => pick(x.live.spoken_language));
    const label = first((x) => x.c.language);
    return {
      calls_this_week: calls.length,
      last_call_at: calls[0].created_at,
      patient: {
        full_name: pick(p.full_name) ?? null,
        date_of_birth: pick(p.date_of_birth) ?? null,
        gender: pick(p.gender) ?? null,
        is_self: typeof p.is_self === 'boolean' ? p.is_self : null,
        relationship: pick(p.relationship) ?? null,
      },
      issue: first((x) => x.issue) ?? null,
      department: first((x) => x.department) ?? null,
      enquiry_types: [...new Set(calls.flatMap((c) => c.enquiries.map((e) => e.enquiry_type)))],
      summary: first((x) => x.c.summary) ?? null,
      // The language Veda last spoke with them (saved at hang-up), else the analysis' label; "mixed" = Hinglish.
      language: spoken ?? (label === 'mixed' ? 'hi' : label) ?? 'en',
      language_style: !spoken && label === 'mixed' ? 'mixed' : null,
    };
  }

  async get(id: string) {
    const call = await this.prisma.call.findUnique({
      where: { id },
      include: { conversation: { orderBy: { seq: 'asc' } }, enquiries: { orderBy: [{ created_at: 'asc' }, { enquiry_ref: 'asc' }] } },
    });
    if (!call) throw new NotFoundException('call not found');
    return call;
  }

  async retry(id: string) {
    const { count } = await this.prisma.call.updateMany({
      where: { id, analysis_status: 'failed' },
      data: { analysis_status: 'pending', attempts: 0, analysis_error: null, locked_at: null },
    });
    if (!count) throw new ConflictException('only a failed analysis can be retried');
    this.analysis.kick();
    return { ok: true };
  }
}
