import { AgentKeyGuard } from '../../common/agent-key.guard';
import {
  BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Injectable, Module, NotFoundException, Param,
  ParseUUIDPipe, Post, Query, UseGuards,
} from '@nestjs/common';
import { last10 } from '../../common/livekit';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfigurationModule, } from '../configuration/configuration.module';
import { ConfigurationService } from '../configuration/configuration.service';

type Json = Record<string, any>;
type CallRow = { id: string; created_at: Date; summary: string | null; doctor_brief: string | null; is_urgent: boolean; red_flag_reason: string | null; p: Json | null };

export const PARTNERS = () =>
  (process.env.PARTNER_HOSPITALS || 'Sunrise Clinic, Bengaluru;CarePoint Hospital, Delhi;City Heart Centre, Pune').split(';').map((s) => s.trim()).filter(Boolean);

const same = (a: string, b: string) => {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return n(a).includes(n(b)) || n(b).includes(n(a));
};
const mask = (m: string) => `******${m.slice(-4)}`;

/**
 * Patient Passport: a patient's Veda history, keyed by mobile number. A returning caller is verified in code
 * (mobile + date of birth) before the bot hears any past detail. A partner hospital sees the file only with the
 * patient's consent, and every look-up is written to the access log.
 */
@Injectable()
export class PatientsService {
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigurationService) {}

  private calls(mobile: string) {
    return this.prisma.$queryRaw<CallRow[]>`
      SELECT id, created_at, summary, doctor_brief, is_urgent, red_flag_reason, COALESCE(patient_details, ai_patient_details) AS p
      FROM call
      WHERE kind IN ('intake', 'callback') AND analysis_status = 'done'
        AND right(regexp_replace(COALESCE(patient_details, ai_patient_details)->>'mobile_number', '\\D', '', 'g'), 10) = ${mobile}
      ORDER BY created_at DESC LIMIT 20`;
  }

  private async log(mobile: string, hospital: string, action: string, allowed: boolean) {
    const patient = await this.prisma.patient.findUnique({ where: { mobile } });
    if (patient) await this.prisma.access_log.create({ data: { patient_id: patient.id, hospital, action, allowed } });
  }

  async verify(mobileRaw: string, dob: string) {
    const mobile = last10(mobileRaw);
    if (mobile.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(dob || '')) return { verified: false };
    const rows = (await this.calls(mobile)).filter((c) => c.p?.date_of_birth === dob);
    if (!rows.length) return { verified: false };
    await this.ensurePatient(mobile, rows[0].p?.full_name ?? null, dob);
    const { hospital_name } = await this.config.all();
    await this.log(mobile, hospital_name, 'voice_verify', true);
    const enquiries = await this.prisma.enquiry.findMany({ where: { call_id: { in: rows.map((r) => r.id) } } });
    return {
      verified: true,
      full_name: rows[0].p?.full_name ?? null,
      visits: rows.slice(0, 5).map((r) => ({
        date: r.created_at.toISOString().slice(0, 10),
        what: enquiries.filter((e) => e.call_id === r.id).map((e) => {
          const d = ((e.final_payload ?? e.ai_payload) as Json).category_details ?? {};
          return [e.category.replace(/_/g, ' '), d.department_or_doctor, d.symptoms].filter(Boolean).join(' – ');
        }).join('; ') || r.summary || 'call',
      })),
    };
  }

  private async ensurePatient(mobile: string, full_name: string | null, date_of_birth: string | null) {
    const { hospital_name } = await this.config.all();
    return this.prisma.patient.upsert({
      where: { mobile },
      create: { mobile, full_name, date_of_birth, home_hospital: hospital_name },
      update: { ...(full_name ? { full_name } : {}), ...(date_of_birth ? { date_of_birth } : {}) },
    });
  }

  async consent(body: Json) {
    const mobile = last10(String(body.mobile ?? ''));
    const hospital = String(body.hospital ?? '').trim();
    if (mobile.length !== 10 || hospital.length < 2 || hospital.length > 120) throw new BadRequestException('mobile and hospital are required');
    const patient = await this.ensurePatient(mobile, body.full_name ? String(body.full_name).slice(0, 100) : null, null);
    const c = await this.prisma.consent.create({
      data: { patient_id: patient.id, granted_to: hospital, granted_via: body.via === 'voice' ? 'voice' : 'staff', call_room: body.call_room ?? null },
    });
    return { ok: true, consent_id: c.id };
  }

  async revoke(id: string) {
    const c = await this.prisma.consent.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('consent not found');
    await this.prisma.consent.update({ where: { id }, data: { revoked_at: new Date() } });
    return { ok: true };
  }

  /** What a partner hospital sees. No active consent: 403, and the denied attempt is logged too. */
  async record(mobileRaw: string, hospital: string) {
    const mobile = last10(mobileRaw);
    if (mobile.length !== 10 || !hospital) throw new BadRequestException('mobile and hospital are required');
    const patient = await this.prisma.patient.findUnique({ where: { mobile }, include: { consents: true } });
    const consent = patient?.consents.find((c) => !c.revoked_at && same(c.granted_to, hospital));
    if (!patient || !consent) {
      if (patient) await this.log(mobile, hospital, 'view_record', false);
      throw new ForbiddenException({ message: 'No consent from this patient for your hospital', consent_required: true });
    }
    await this.log(mobile, hospital, 'view_record', true);
    const rows = await this.calls(mobile);
    const enquiries = await this.prisma.enquiry.findMany({ where: { call_id: { in: rows.map((r) => r.id) } } });
    return {
      patient: { full_name: patient.full_name, date_of_birth: patient.date_of_birth, mobile: mask(mobile), home_hospital: patient.home_hospital },
      consent: { granted_to: consent.granted_to, granted_via: consent.granted_via, granted_at: consent.granted_at },
      visits: rows.map((r) => ({
        date: r.created_at, summary: r.summary, doctor_brief: r.doctor_brief, is_urgent: r.is_urgent, red_flag_reason: r.red_flag_reason,
        enquiries: enquiries.filter((e) => e.call_id === r.id).map((e) => ({
          ref: e.enquiry_ref, category: e.category, details: ((e.final_payload ?? e.ai_payload) as Json).category_details ?? {},
        })),
      })),
    };
  }

  /** Open a file from the consent list: same consent check and access log as typing the mobile. */
  async recordByConsent(id: string) {
    const c = await this.prisma.consent.findUnique({ where: { id }, include: { patient: true } });
    if (!c) throw new BadRequestException('consent not found');
    return { hospital: c.granted_to, ...(await this.record(c.patient.mobile, c.granted_to)) };
  }

  async overview() {
    const [consents, logs] = await Promise.all([
      this.prisma.consent.findMany({ orderBy: { granted_at: 'desc' }, take: 50, include: { patient: true } }),
      this.prisma.access_log.findMany({ orderBy: { at: 'desc' }, take: 50 }),
    ]);
    const names = new Map(consents.map((c) => [c.patient_id, c.patient]));
    return {
      partners: PARTNERS(),
      consents: consents.map((c) => ({
        id: c.id, patient: c.patient.full_name, mobile: mask(c.patient.mobile), granted_to: c.granted_to, granted_via: c.granted_via,
        granted_at: c.granted_at, revoked_at: c.revoked_at,
      })),
      access_log: logs.map((l) => ({ ...l, patient: names.get(l.patient_id)?.full_name ?? null })),
    };
  }
}

@Controller('v1/patients')
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @UseGuards(AgentKeyGuard)
  @Get('verify')
  verify(@Query('mobile') mobile: string, @Query('dob') dob: string) {
    return this.patients.verify(mobile, dob);
  }

  @Post('consent')
  @HttpCode(200)
  consent(@Body() body: Record<string, unknown>) {
    return this.patients.consent(body);
  }

  @Post('consent/:id/revoke')
  @HttpCode(200)
  revoke(@Param('id', ParseUUIDPipe) id: string) {
    return this.patients.revoke(id);
  }

  @Get('record')
  record(@Query('mobile') mobile: string, @Query('hospital') hospital: string) {
    return this.patients.record(mobile, hospital);
  }

  @Get('record/by-consent/:id')
  recordByConsent(@Param('id', ParseUUIDPipe) id: string) {
    return this.patients.recordByConsent(id);
  }

  @Get('overview')
  overview() {
    return this.patients.overview();
  }
}

@Module({ imports: [ConfigurationModule], controllers: [PatientsController], providers: [PatientsService] })
export class PatientsModule {}
