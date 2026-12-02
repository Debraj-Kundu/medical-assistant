import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AnalysisTrigger } from './analysis.trigger';
import { CallEndDto } from './dto';

@Injectable()
export class CallsService {
  constructor(private readonly prisma: PrismaService, private readonly analysis: AnalysisTrigger) {}

  async end(dto: CallEndDto) {
    const existing = await this.prisma.call.findUnique({ where: { room_name: dto.room_name }, select: { id: true } });
    if (existing) return existing;
    const started = new Date(dto.started_at);
    const ended = new Date(dto.ended_at);
    const created = await this.prisma.call.create({
      data: {
        room_name: dto.room_name,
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
    this.analysis.kick();
    return created;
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
