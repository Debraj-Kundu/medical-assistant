import { Controller, Headers, HttpCode, Injectable, Logger, Post, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';

const RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 30_000];
const RUN_TIMEOUT_MS = 20 * 60_000;

// Wakes the post_analysis service (a Render free web service that sleeps when idle) and tells it to drain the queue.
// Best effort: if every attempt fails, the call stays 'pending' and the next kick, or the Retry button, picks it up.
@Injectable()
export class AnalysisTrigger {
  private readonly log = new Logger('AnalysisTrigger');

  get enabled() {
    return Boolean(process.env.ANALYSIS_URL);
  }

  kick(): void {
    if (this.enabled) void this.attempt(0);
  }

  private async attempt(n: number): Promise<void> {
    const url = `${process.env.ANALYSIS_URL!.replace(/\/+$/, '')}/run`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.ANALYSIS_TOKEN ?? ''}` },
        signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
      });
      // 502/503/504 come back while a sleeping Render service is still starting.
      if (res.status >= 502 && res.status <= 504) throw new Error(`analysis service answered ${res.status}`);
      if (!res.ok) this.log.warn(`analysis /run answered ${res.status}`);
    } catch (e) {
      if (n >= RETRY_DELAYS_MS.length) return this.log.warn(`analysis service unreachable, giving up: ${(e as Error).message}`);
      this.log.warn(`analysis kick failed (${(e as Error).message}), retrying in ${RETRY_DELAYS_MS[n] / 1000}s`);
      setTimeout(() => void this.attempt(n + 1), RETRY_DELAYS_MS[n]);
    }
  }
}

@Controller('v1/internal/analysis')
export class AnalysisController {
  constructor(private readonly trigger: AnalysisTrigger) {}

  // Manual recovery: curl -X POST -H "Authorization: Bearer $ANALYSIS_TOKEN" https://<api>/v1/internal/analysis/kick
  @Post('kick')
  @HttpCode(202)
  kick(@Headers('authorization') auth?: string) {
    const token = process.env.ANALYSIS_TOKEN;
    if (!this.trigger.enabled || !token) throw new ServiceUnavailableException('analysis service not configured');
    const given = Buffer.from((auth ?? '').replace(/^Bearer\s+/i, ''));
    const want = Buffer.from(token);
    if (given.length !== want.length || !timingSafeEqual(given, want)) throw new UnauthorizedException();
    this.trigger.kick();
    return { ok: true };
  }
}
