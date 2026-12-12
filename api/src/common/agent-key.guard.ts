import { CanActivate, ExecutionContext, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';

/**
 * Routes only the voice agent calls (saving a call, live updates, patient verification, follow-up attempts).
 * The agent sends AGENT_API_KEY in the x-agent-key header. With no key set (local dev) the routes stay open,
 * with one warning in the log.
 */
@Injectable()
export class AgentKeyGuard implements CanActivate {
  private static warned = false;
  private readonly log = new Logger('AgentKeyGuard');

  canActivate(ctx: ExecutionContext): boolean {
    const key = process.env.AGENT_API_KEY;
    if (!key) {
      if (!AgentKeyGuard.warned) this.log.warn('AGENT_API_KEY is not set: agent-only routes are open');
      AgentKeyGuard.warned = true;
      return true;
    }
    const given = Buffer.from(String(ctx.switchToHttp().getRequest().headers['x-agent-key'] ?? ''));
    const want = Buffer.from(key);
    if (given.length !== want.length || !timingSafeEqual(given, want)) throw new UnauthorizedException('agent key required');
    return true;
  }
}
