import { AgentKeyGuard } from '../../common/agent-key.guard';
import {
  BadRequestException, Body, Controller, Get, HttpCode, Injectable, Logger, Module, NotFoundException, OnModuleDestroy,
  OnModuleInit, Param, ParseUUIDPipe, Post, Query, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import { browserJoin, dispatchAgent, phoneEnabled, toE164 } from '../../common/livekit';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

type Json = Record<string, any>;
const MAX_ATTEMPTS = 3;
const RETRY_MINUTES = Number(process.env.FOLLOWUP_RETRY_MINUTES || 2);

export type FollowupResult = { outcome?: string; summary?: string; needs_attention?: boolean; answers?: Record<string, string | null> } | null;

/** What a follow-up check covers. A follow-up on the same enquiry asks only the ones still unanswered. */
export const CHECKS = ['feeling', 'medicines', 'new_problem', 'doctor_questions'] as const;

const label = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

@Injectable()
export class FollowupsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Followups');
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => this.dispatchDue().catch((e) => this.log.warn(e.message)), 15_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  list(enquiryId?: string) {
    return this.prisma.followup.findMany({ where: enquiryId ? { enquiry_id: enquiryId } : {}, orderBy: { created_at: 'desc' }, take: 200 });
  }

  /** Answers gathered over every earlier follow-up on this enquiry (latest wins), and the checks still missing. */
  async progress(enquiryId: string) {
    const past = await this.prisma.followup.findMany({
      where: { enquiry_id: enquiryId, kind: 'checkup', answers: { not: Prisma.DbNull } }, orderBy: { created_at: 'asc' }, select: { answers: true },
    });
    const answers: Record<string, string> = {};
    for (const f of past) for (const [k, v] of Object.entries((f.answers ?? {}) as Json)) if (v) answers[k] = String(v);
    return { answers, missing: CHECKS.filter((k) => !answers[k]), calls: past.length };
  }

  /** Builds the follow-up from an enquiry (name, mobile, what the visit was for), or from fields given directly. */
  async create(body: Json) {
    const channel = body.channel === 'browser' ? 'browser' : 'phone';
    let name: string | null = body.patient_name ?? null;
    let phone: string | null = body.phone ?? null;
    let reason: string | null = body.reason ?? null;
    let source_call_id: string | null = null;
    // Follow-ups are for registered patients only: started from one of their appointment enquiries.
    if (!body.enquiry_id) throw new BadRequestException({ message: 'Pick a registered patient to follow up' });
    if ((await this.prisma.configuration.findUnique({ where: { key: 'service_status' } }))?.value === 'off') {
      throw new ServiceUnavailableException('Veda is switched off. Turn it on from the side menu to place calls.');
    }
    {
      const e = await this.prisma.enquiry.findUnique({ where: { id: String(body.enquiry_id) }, include: { call: true } });
      if (!e) throw new NotFoundException('enquiry not found');
      const p = (e.call.patient_details ?? e.call.ai_patient_details ?? {}) as Json;
      const d = ((e.final_payload ?? e.ai_payload) as Json).category_details ?? {};
      name ??= p.full_name ?? null;
      phone ??= p.mobile_number ?? e.call.caller_phone ?? null;
      reason ??= [d.symptoms, d.department_or_doctor && `${d.department_or_doctor} visit`].filter(Boolean).join(', ') || e.call.summary || 'recent visit';
      source_call_id = e.call_id;
    }
    const e164 = phone ? toE164(phone) : null;
    if (channel === 'phone' && !e164) throw new BadRequestException({ message: 'A valid mobile number is needed for a phone follow-up' });
    if (channel === 'phone' && !phoneEnabled()) {
      throw new ServiceUnavailableException('Phone line not configured (SIP_OUTBOUND_TRUNK_ID). Use "Test in browser".');
    }
    const delay = Math.max(0, Math.min(Number(body.delay_minutes) || 0, 60 * 24 * 30));
    // A repeat follow-up asks only what earlier ones did not capture; once all is captured it is a fresh full check.
    const prog = await this.progress(String(body.enquiry_id));
    const ask_only = prog.calls && prog.missing.length && prog.missing.length < CHECKS.length ? prog.missing : null;
    const f = await this.prisma.followup.create({
      data: {
        enquiry_id: body.enquiry_id ?? null, source_call_id, patient_name: name, phone: e164 ?? 'browser',
        reason: String(reason ?? 'recent visit').slice(0, 300), channel,
        status: channel === 'browser' ? 'calling' : 'scheduled', due_at: new Date(Date.now() + delay * 60_000),
        attempts: channel === 'browser' ? 1 : 0,
        notice: ask_only ? { ask_only } : undefined,
      },
    });
    if (channel === 'browser') {
      const join = await browserJoin('followup', { mode: 'followup', channel: 'browser', followup: this.brief(f) }, 'patient');
      await this.prisma.followup.update({ where: { id: f.id }, data: { room_name: join.roomName } });
      return { followup: f, join };
    }
    if (!delay) await this.dispatchDue();
    return { followup: f };
  }

  private brief(f: { id: string; patient_name: string | null; reason: string; kind?: string; notice?: unknown }) {
    return { id: f.id, patient_name: f.patient_name, reason: f.reason, kind: f.kind ?? 'checkup', notice: f.notice ?? null };
  }

  /**
   * Patients a follow-up can be started for: everyone who booked, moved or cancelled an appointment through Veda,
   * newest visit per mobile number. The screen gets only the last 4 digits; the call is started by enquiry_id.
   */
  async patients() {
    const rows = await this.prisma.enquiry.findMany({
      where: { category: { in: ['book_appointment', 'reschedule_appointment', 'cancel_appointment'] } },
      orderBy: { created_at: 'desc' }, take: 300, include: { call: true },
    });
    const last = await this.prisma.followup.findMany({
      where: { kind: { not: 'notice' }, enquiry_id: { in: rows.map((e) => e.id) } },
      orderBy: { created_at: 'desc' }, select: { enquiry_id: true, status: true, outcome: true, created_at: true },
    });
    const out = new Map<string, Json>();
    for (const e of rows) {
      const p = (e.call.patient_details ?? e.call.ai_patient_details ?? {}) as Json;
      const d = ((e.final_payload ?? e.ai_payload) as Json)?.category_details ?? {};
      const phone = toE164(p.mobile_number ?? e.call.caller_phone ?? '');
      const key = phone ?? `browser-${e.call_id}`;
      if (out.has(key)) continue;
      const f = last.find((x) => x.enquiry_id === e.id);
      out.set(key, {
        enquiry_id: e.id,
        name: p.full_name ?? null,
        phone_last4: phone ? phone.slice(-4) : null,
        reason: [d.symptoms, d.department_or_doctor].filter(Boolean).join(', ') || label(e.category),
        visit: d.preferred_date ?? d.new_preferred_date ?? d.existing_date ?? null,
        booked_at: e.created_at,
        submitted: e.status === 'submitted',
        last_followup: f ? { status: f.status, outcome: f.outcome, at: f.created_at } : null,
      });
    }
    return [...out.values()].slice(0, 60);
  }

  /** Patients who booked with this doctor, service or department on earlier calls (name + mobile), for the notice list. */
  async opdPatients(doctor: string) {
    const term = doctor.trim().toLowerCase();
    if (term.length < 2) return [];
    const rows = await this.prisma.enquiry.findMany({ orderBy: { created_at: 'desc' }, take: 300, include: { call: true } });
    const out = new Map<string, { name: string | null; phone: string; enquiry_id: string }>();
    for (const e of rows) {
      const d = ((e.final_payload ?? e.ai_payload) as Json)?.category_details ?? {};
      const p = (e.call.patient_details ?? e.call.ai_patient_details ?? {}) as Json;
      const phone = toE164(p.mobile_number ?? e.call.caller_phone ?? '');
      if (!phone || out.has(phone) || !String(d.department_or_doctor ?? '').toLowerCase().includes(term)) continue;
      out.set(phone, { name: p.full_name ?? null, phone, enquiry_id: e.id });
    }
    return [...out.values()].slice(0, 50);
  }

  /**
   * Voice campaigns to registered patients, picked by their appointment enquiry (the screen never sees the numbers):
   * reminder (appointment reminder), report (report ready to collect), camp (health camp invitation).
   * Each patient becomes a "notice" follow-up with notice.campaign set, so dialling, retries, the Live screen,
   * outcomes and the on/off switch work as for schedule updates.
   */
  async campaign(body: Json) {
    const campaign = String(body.campaign ?? '');
    if (!['reminder', 'report', 'camp'].includes(campaign)) throw new BadRequestException({ message: 'Unknown campaign' });
    if ((await this.prisma.configuration.findUnique({ where: { key: 'service_status' } }))?.value === 'off') {
      throw new ServiceUnavailableException('Veda is switched off. Turn it on from the side menu to place calls.');
    }
    const d = Object.fromEntries(Object.entries((body.details ?? {}) as Json).map(([k, v]) => [k, String(v ?? '').trim().slice(0, 160)]));
    if (campaign === 'report' && !d.report) throw new BadRequestException({ message: 'Say which report is ready' });
    if (campaign === 'camp' && (!d.title || !d.when || !d.where)) throw new BadRequestException({ message: 'Give the camp name, day and time, and place' });
    const ids: string[] = Array.isArray(body.enquiry_ids) ? body.enquiry_ids.map(String).slice(0, 100) : [];
    const rows = await this.prisma.enquiry.findMany({ where: { id: { in: ids } }, include: { call: true } });
    const channel = body.channel === 'browser' ? 'browser' : 'phone';
    const people = rows
      .map((e) => {
        const p = (e.call.patient_details ?? e.call.ai_patient_details ?? {}) as Json;
        const c = ((e.final_payload ?? e.ai_payload) as Json)?.category_details ?? {};
        return { enquiry_id: e.id, name: (p.full_name as string) ?? null, phone: channel === 'browser' ? 'browser' : toE164(p.mobile_number ?? e.call.caller_phone ?? ''), c };
      })
      .filter((p) => p.phone);
    if (!people.length) throw new BadRequestException({ message: 'Pick at least one patient with a mobile number' });
    if (channel === 'phone' && !phoneEnabled()) {
      throw new ServiceUnavailableException('Phone line not configured (SIP_OUTBOUND_TRUNK_ID). Use "Test in browser".');
    }
    const script = (c: Json) => {
      if (campaign === 'reminder') {
        const who = d.doctor || c.department_or_doctor;
        const when = d.when || [c.preferred_date ?? c.new_preferred_date, c.preferred_time ?? c.new_preferred_time].filter(Boolean).join(' at ') || 'tomorrow';
        return { intro: 'with a reminder about your appointment', update: `Your appointment${who ? ` with ${who}` : ''} is on ${when}.${d.note ? ` ${d.note}` : ''}`, ask: 'Will you be able to come?' };
      }
      if (campaign === 'report') {
        return { intro: 'about your test report', update: `Your ${d.report} is ready.${d.counter ? ` You can collect it from ${d.counter}.` : ''}`, ask: 'Will you come to collect it, or would you like the doctor to call you about it?' };
      }
      return { intro: 'with an invitation', update: `We are holding a ${d.title} on ${d.when} at ${d.where}.${d.note ? ` ${d.note}` : ''}`, ask: 'Would you like to come? I can note your name.' };
    };
    const batch_id = randomUUID();
    const make = (p: (typeof people)[number]) => {
      const s = script(p.c);
      return { kind: 'notice', batch_id, channel, enquiry_id: p.enquiry_id, patient_name: p.name, reason: s.update.slice(0, 300), notice: { campaign, ...d, ...s } };
    };
    if (channel === 'browser') {
      const f = await this.prisma.followup.create({ data: { ...make(people[0]), phone: 'browser', status: 'calling', attempts: 1 } });
      const join = await browserJoin('notice', { mode: 'followup', channel: 'browser', followup: this.brief(f) }, 'patient');
      await this.prisma.followup.update({ where: { id: f.id }, data: { room_name: join.roomName } });
      return { batch_id, count: 1, join };
    }
    await this.prisma.followup.createMany({ data: people.map((p) => ({ ...make(p), phone: p.phone as string, status: 'scheduled', due_at: new Date() })) });
    await this.dispatchDue();
    return { batch_id, count: people.length };
  }

  /**
   * One schedule change (doctor or service late, not available, timing changed) called out to every booked patient.
   * Each patient becomes a follow-up of kind "notice" in one batch, so retries, the Live screen and outcomes come for free.
   */
  async notify(body: Json) {
    const doctor = String(body.doctor ?? '').trim().slice(0, 80);
    const department = String(body.department ?? '').trim().slice(0, 80);
    const type = ['late', 'absent', 'moved'].includes(body.type) ? String(body.type) : null;
    if (!doctor || !type) throw new BadRequestException({ message: 'Doctor or service, and what changed, are needed' });
    const late = Math.max(5, Math.min(Number(body.delay_minutes) || 30, 300));
    const newTime = String(body.new_time ?? '').trim().slice(0, 40);
    if (type === 'moved' && !newTime) throw new BadRequestException({ message: 'Give the new time' });
    const note = String(body.note ?? '').trim().slice(0, 200);
    const who = department ? `${doctor} (${department})` : doctor;
    const update =
      type === 'late' ? `${who} is running about ${late} minutes late today${newTime ? `; please come by ${newTime}` : ''}.`
      : type === 'absent' ? `${who} is not available today, so today's appointment will not happen.`
      : `${who}'s timing today has moved to ${newTime}.`;
    const ask = type === 'absent' ? 'Would you like to move to another day, or see another doctor?' : 'Will you be able to come at the new time, or would you like to move the appointment?';
    const notice = { type, doctor, department, delay_minutes: type === 'late' ? late : null, new_time: newTime || null, note: note || null, update, ask };

    const channel = body.channel === 'browser' ? 'browser' : 'phone';
    const list: Json[] = Array.isArray(body.patients) ? body.patients.slice(0, 50) : [];
    const patients = list
      .map((p) => ({
        name: String(p?.name ?? '').trim().slice(0, 80) || null,
        phone: channel === 'browser' ? 'browser' : toE164(String(p?.phone ?? '')),
        enquiry_id: typeof p?.enquiry_id === 'string' ? p.enquiry_id : null,
      }))
      .filter((p) => p.phone);
    if (!patients.length) throw new BadRequestException({ message: 'Add at least one patient with a valid mobile number' });
    if (channel === 'phone' && !phoneEnabled()) {
      throw new ServiceUnavailableException('Phone line not configured (SIP_OUTBOUND_TRUNK_ID). Use "Test in browser".');
    }

    const batch_id = randomUUID();
    const base = { kind: 'notice', batch_id, notice, reason: `${update}${note ? ` ${note}` : ''}`.slice(0, 300), channel };
    if (channel === 'browser') {
      const p = patients[0];
      const f = await this.prisma.followup.create({ data: { ...base, patient_name: p.name, enquiry_id: p.enquiry_id, phone: 'browser', status: 'calling', attempts: 1 } });
      const join = await browserJoin('notice', { mode: 'followup', channel: 'browser', followup: this.brief(f) }, 'patient');
      await this.prisma.followup.update({ where: { id: f.id }, data: { room_name: join.roomName } });
      return { batch_id, count: 1, join };
    }
    await this.prisma.followup.createMany({
      data: patients.map((p) => ({ ...base, patient_name: p.name, enquiry_id: p.enquiry_id, phone: p.phone as string, status: 'scheduled', due_at: new Date() })),
    });
    await this.dispatchDue();
    return { batch_id, count: patients.length };
  }

  /** Claims due follow-ups one by one (status guard, so two api instances never double-dial) and starts the agent. */
  async dispatchDue() {
    // A call that never reported back (browser test nobody joined, agent crash) stops showing as "calling".
    await this.prisma.followup.updateMany({
      where: { status: 'calling', updated_at: { lt: new Date(Date.now() - 15 * 60_000) } },
      data: { status: 'failed', needs_attention: true, outcome_summary: 'The call never connected' },
    });
    if (!phoneEnabled()) return;
    // Veda switched off from the side menu: queued calls wait until it is on again.
    const status = await this.prisma.configuration.findUnique({ where: { key: 'service_status' } });
    if (status?.value === 'off') return;
    // Schedule notices first: the patient may be about to leave home.
    const due = await this.prisma.followup.findMany({ where: { status: 'scheduled', due_at: { lte: new Date() } }, orderBy: [{ kind: 'desc' }, { due_at: 'asc' }], take: 5 });
    for (const f of due) {
      const { count } = await this.prisma.followup.updateMany({
        where: { id: f.id, status: 'scheduled' }, data: { status: 'calling', attempts: { increment: 1 } },
      });
      if (!count) continue;
      try {
        const room = await dispatchAgent('followup', { mode: 'followup', channel: 'phone', phone: f.phone, followup: this.brief(f) });
        await this.prisma.followup.update({ where: { id: f.id }, data: { room_name: room } });
      } catch (e) {
        this.log.warn(`dispatch failed for ${f.id}: ${(e as Error).message}`);
        await this.prisma.followup.update({ where: { id: f.id }, data: { status: 'failed', outcome_summary: 'could not start the call' } });
      }
    }
  }

  async attempt(id: string, status: string) {
    const f = await this.prisma.followup.findUnique({ where: { id } });
    if (!f) throw new NotFoundException('follow-up not found');
    if (status !== 'no_answer') throw new BadRequestException('unknown status');
    const retry = f.attempts < MAX_ATTEMPTS;
    await this.prisma.followup.update({
      where: { id },
      data: retry
        ? { status: 'scheduled', due_at: new Date(Date.now() + RETRY_MINUTES * 60_000), outcome_summary: `No answer (try ${f.attempts} of ${MAX_ATTEMPTS})` }
        : { status: 'no_answer', needs_attention: true, outcome_summary: `No answer after ${MAX_ATTEMPTS} tries` },
    });
    return { ok: true, retry };
  }

  /** Called when the follow-up call row is saved. */
  async complete(id: string, result: FollowupResult, urgent: boolean, redFlag: string | null) {
    const f = await this.prisma.followup.findUnique({ where: { id } });
    if (!f) return;
    const outcome = urgent ? 'emergency' : result?.outcome ?? 'incomplete';
    await this.prisma.followup.update({
      where: { id },
      data: {
        status: outcome === 'call_later' ? 'call_later' : 'completed',
        outcome,
        answers: result?.answers ? (Object.fromEntries(CHECKS.map((k) => [k, result.answers?.[k] || null])) as Prisma.InputJsonValue) : undefined,
        outcome_summary: urgent ? `Red flag: ${redFlag ?? 'emergency'}` : result?.summary ?? 'The call ended before the check-in finished.',
        needs_attention: urgent || !!result?.needs_attention || outcome === 'incomplete',
      },
    });
  }
}

@Controller('v1/followups')
export class FollowupsController {
  constructor(private readonly followups: FollowupsService) {}

  @Get()
  list(@Query('enquiry_id') enquiryId?: string) {
    return this.followups.list(enquiryId);
  }

  @Get('progress')
  progress(@Query('enquiry_id') enquiryId = '') {
    return this.followups.progress(enquiryId);
  }

  @Post()
  @HttpCode(200)
  create(@Body() body: Record<string, unknown>) {
    return this.followups.create(body);
  }

  @Get('patients')
  patients() {
    return this.followups.patients();
  }

  @Get('opd-patients')
  opdPatients(@Query('doctor') doctor = '') {
    return this.followups.opdPatients(doctor);
  }

  @Post('campaign')
  @HttpCode(200)
  campaign(@Body() body: Record<string, unknown>) {
    return this.followups.campaign(body);
  }

  @Post('notify')
  @HttpCode(200)
  notify(@Body() body: Record<string, unknown>) {
    return this.followups.notify(body);
  }

  @UseGuards(AgentKeyGuard)
  @Post(':id/attempt')
  @HttpCode(200)
  attempt(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>) {
    return this.followups.attempt(id, String(body.status));
  }
}

@Module({ controllers: [FollowupsController], providers: [FollowupsService], exports: [FollowupsService] })
export class FollowupsModule {}
