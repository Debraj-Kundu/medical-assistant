import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { analytics } from './analytics';
import { PrismaService } from '../../prisma/prisma.service';

const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'do', 'does', 'you', 'your', 'i', 'my', 'of', 'for', 'to', 'in', 'at', 'on', 'can', 'what', 'how', 'there', 'and', 'or', 'it', 'have', 'has', 'any', 'be']);
const words = (s: string) => new Set(s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)));
function similar(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return false;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / Math.min(a.size, b.size) >= 0.6;
}

@Injectable()
export class InsightsService {
  constructor(private readonly prisma: PrismaService) {}

  knowledge() {
    return this.prisma.kb_entry.findMany({ orderBy: { created_at: 'asc' }, select: { id: true, question: true, answer: true, created_at: true } });
  }

  async addKnowledge(body: Record<string, unknown>) {
    const question = String(body.question ?? '').trim();
    const answer = String(body.answer ?? '').trim();
    if (question.length < 3 || question.length > 500 || answer.length < 2 || answer.length > 2000) {
      throw new BadRequestException({ message: 'Validation failed', errors: { answer: 'question 3–500 and answer 2–2000 characters' } });
    }
    return this.prisma.kb_entry.create({ data: { question, answer } });
  }

  async removeKnowledge(id: string) {
    await this.prisma.kb_entry.deleteMany({ where: { id } });
    return { ok: true };
  }

  analytics(range: string) {
    return analytics(this.prisma, range);
  }

  async insights() {
    const [calls, kb, followups] = await Promise.all([
      this.prisma.call.findMany({
        where: { kind: { in: ['intake', 'callback'] } },
        select: { id: true, created_at: true, duration: true, language: true, is_urgent: true, is_transferred: true, analysis_status: true, unanswered_questions: true },
        orderBy: { created_at: 'desc' }, take: 2000,
      }),
      this.prisma.kb_entry.findMany(),
      this.prisma.followup.groupBy({ by: ['status', 'needs_attention'], _count: true }),
    ]);

    // Knowledge gaps: unanswered questions grouped by meaning (word overlap), most asked first.
    const known = kb.map((k) => words(k.question));
    const groups: { question: string; count: number; last_asked: Date; w: Set<string>; answered: boolean }[] = [];
    for (const c of calls) {
      for (const q of (Array.isArray(c.unanswered_questions) ? c.unanswered_questions : []) as string[]) {
        if (typeof q !== 'string' || !q.trim()) continue;
        const w = words(q);
        const g = groups.find((x) => similar(x.w, w));
        if (g) {
          g.count++;
          if (c.created_at > g.last_asked) g.last_asked = c.created_at;
        } else groups.push({ question: q.trim(), count: 1, last_asked: c.created_at, w, answered: known.some((k) => similar(k, w)) });
      }
    }

    const total = calls.length;
    const resolved = calls.filter((c) => !c.is_transferred && c.analysis_status !== 'failed');
    const seconds = calls.reduce((s, c) => s + (c.duration ?? 0), 0);
    const costPerMin = Number(process.env.COST_PER_MINUTE_INR || 0);
    const languages: Record<string, number> = {};
    for (const c of calls) languages[c.language ?? 'unknown'] = (languages[c.language ?? 'unknown'] ?? 0) + 1;
    const fu = (pred: (s: string, n: boolean) => boolean) => followups.filter((f) => pred(f.status, f.needs_attention)).reduce((s, f) => s + f._count, 0);

    return {
      metrics: {
        calls: total,
        handled_by_ai_pct: total ? Math.round((resolved.length / total) * 100) : 0,
        transferred: calls.filter((c) => c.is_transferred).length,
        urgent_caught: calls.filter((c) => c.is_urgent).length,
        avg_call_seconds: total ? Math.round(seconds / total) : 0,
        // Staff phone time the bot took over: the length of every call it finished without a human.
        staff_minutes_saved: Math.round(resolved.reduce((s, c) => s + (c.duration ?? 0), 0) / 60),
        ai_minutes: Math.round(seconds / 60),
        cost_per_call_inr: costPerMin && total ? Math.round(((seconds / 60) * costPerMin * 100) / total) / 100 : null,
        languages,
        followups_done: fu((s) => s === 'completed'),
        followups_need_attention: fu((_, n) => n),
      },
      gaps: groups
        .sort((a, b) => Number(a.answered) - Number(b.answered) || b.count - a.count)
        .slice(0, 50)
        .map(({ w, ...g }) => g),
    };
  }
}

@Controller('v1')
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @Get('insights')
  get() {
    return this.insights.insights();
  }

  @Get('insights/analytics')
  analytics(@Query('range') range = '30d') {
    return this.insights.analytics(range);
  }

  @Get('knowledge')
  knowledge() {
    return this.insights.knowledge();
  }

  @Post('knowledge')
  @HttpCode(200)
  add(@Body() body: Record<string, unknown>) {
    return this.insights.addKnowledge(body);
  }

  @Delete('knowledge/:id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.insights.removeKnowledge(id);
  }
}

@Module({ controllers: [InsightsController], providers: [InsightsService] })
export class InsightsModule {}
