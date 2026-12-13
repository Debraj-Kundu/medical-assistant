import { AgentKeyGuard } from '../../common/agent-key.guard';
import { BadRequestException, Body, Controller, Get, HttpCode, Injectable, Module, Param, Post, UseGuards } from '@nestjs/common';

type LiveCall = {
  room: string;
  kind: string;
  details: Record<string, unknown>;
  lines: { role: string; text: string }[];
  flags: Record<string, unknown>;
  ended: boolean;
  started_at: string;
  updated_at: number;
};

// ponytail: in-memory, one api instance. Live state is throwaway: the call row is the record.
@Injectable()
export class LiveService {
  private calls = new Map<string, LiveCall>();

  update(room: string, body: Record<string, any>) {
    const prev = this.calls.get(room);
    this.calls.set(room, {
      room,
      kind: String(body.kind ?? prev?.kind ?? 'intake'),
      details: typeof body.details === 'object' && body.details ? body.details : {},
      lines: Array.isArray(body.lines) ? body.lines.slice(-12) : [],
      flags: typeof body.flags === 'object' && body.flags ? body.flags : {},
      ended: !!body.ended,
      started_at: prev?.started_at ?? new Date().toISOString(),
      updated_at: Date.now(),
    });
  }

  active() {
    const now = Date.now();
    for (const [room, c] of this.calls) {
      // Ended calls stay visible for a minute; silent ones drop after 10 minutes.
      if ((c.ended && now - c.updated_at > 60_000) || now - c.updated_at > 600_000) this.calls.delete(room);
    }
    return [...this.calls.values()].sort((a, b) => b.started_at.localeCompare(a.started_at));
  }
}

@Controller('v1/live')
export class LiveController {
  constructor(private readonly live: LiveService) {}

  @Get()
  list() {
    return this.live.active();
  }

  @UseGuards(AgentKeyGuard)
  @Post(':room')
  @HttpCode(200)
  update(@Param('room') room: string, @Body() body: Record<string, unknown>) {
    // Phone rooms carry the caller's +91 number, hence the "+".
    if (!/^[\w+-]{1,200}$/.test(room)) throw new BadRequestException('bad room');
    this.live.update(room, body);
    return { ok: true };
  }
}

@Module({ controllers: [LiveController], providers: [LiveService] })
export class LiveModule {}
