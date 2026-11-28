import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shiftDate, todayIst } from './common/validation';
import { DEFAULT_MESSAGES } from './modules/configuration/configuration.service';
import { buildSubmission } from './modules/enquiries/submission';
import { PrismaService } from './prisma/prisma.service';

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

@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly log = new Logger('Seed');

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    await this.prisma.configuration.createMany({
      data: Object.entries(DEFAULT_MESSAGES).map(([key, value]) => ({ key, value })),
      skipDuplicates: true,
    });
    if (await this.prisma.call.count()) return;

    const calls: SeedCall[] = resolveSeedDates(JSON.parse(readFileSync(join(__dirname, '..', 'prisma', 'seed', 'demo_calls.json'), 'utf8')));
    for (const c of calls) {
      const created_at = new Date(Date.now() - c.minutes_ago * 60_000);
      const call = await this.prisma.call.create({
        data: {
          room_name: c.room_name,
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
          conversation: { create: c.conversation.map((t, seq) => ({ seq, start_ms: seq * 6000, ...t })) },
        },
      });
      for (const e of c.enquiries) {
        const ai_payload = { ...e.ai_payload, unanswered_questions: c.unanswered_questions, summary: c.summary };
        const enquiry = await this.prisma.enquiry.create({
          data: { call_id: call.id, enquiry_type: e.enquiry_type, category: e.category, ai_payload, created_at },
        });
        if (!e.submitted) continue;
        const submission = buildSubmission({
          enquiry,
          call,
          patient: c.ai_patient_details,
          payload: ai_payload,
          patientEdited: false,
          hospitalName: DEFAULT_MESSAGES.hospital_name,
        });
        await this.prisma.enquiry.update({
          where: { id: enquiry.id },
          data: { status: 'submitted', submitted_at: created_at, submission_payload: submission as Prisma.InputJsonValue },
        });
      }
    }
    this.log.log(`seeded ${calls.length} demo calls`);
  }
}
