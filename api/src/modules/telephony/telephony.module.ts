import { Body, Controller, ForbiddenException, Header, HttpCode, Logger, Module, Post, Query, UseGuards } from '@nestjs/common';
import { AgentKeyGuard } from '../../common/agent-key.guard';
import { dispatchAgent, phoneEnabled, toE164 } from '../../common/livekit';

const HANG_UP = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup reason="rejected"/></Response>';
const recent = new Map<string, number>();
const silentRecent = new Map<string, number>();

/**
 * "Missed call" line: Plivo's answer URL for the missed-call number. We reject the call (so the patient pays nothing)
 * and Veda calls them straight back through the LiveKit SIP trunk.
 */
@Controller('v1/telephony')
export class TelephonyController {
  private readonly log = new Logger('Telephony');

  @Post('plivo/missed-call')
  @HttpCode(200)
  @Header('Content-Type', 'application/xml')
  async missedCall(@Body() body: Record<string, string>, @Query('key') key?: string) {
    if (process.env.PLIVO_WEBHOOK_KEY && key !== process.env.PLIVO_WEBHOOK_KEY) throw new ForbiddenException();
    const phone = toE164(body?.From ?? '');
    if (!phone || !phoneEnabled()) return HANG_UP;
    // One call-back per number per 2 minutes, so repeated rings don't start several calls.
    const now = Date.now();
    if (now - (recent.get(phone) ?? 0) < 120_000) return HANG_UP;
    recent.set(phone, now);
    setTimeout(() => {
      dispatchAgent('callback', { mode: 'callback', channel: 'phone', phone })
        .catch((e) => this.log.warn(`call-back dispatch failed: ${e.message}`));
    }, Number(process.env.CALLBACK_DELAY_MS || 4000));
    return HANG_UP;
  }

  /**
   * The agent could not hear the caller after three check-ins: ring them straight back once.
   * At most one such call-back per number in 10 minutes, so a dead line never loops.
   */
  @UseGuards(AgentKeyGuard)
  @Post('silence-callback')
  @HttpCode(200)
  silenceCallback(@Body() body: { phone?: string; name?: string | null; language?: string | null }) {
    const phone = toE164(String(body?.phone ?? ''));
    if (!phone || !phoneEnabled()) return { ok: false, reason: 'phone calls not set up' };
    const now = Date.now();
    if (now - (silentRecent.get(phone) ?? 0) < 600_000) return { ok: false, reason: 'already called back' };
    silentRecent.set(phone, now);
    const name = typeof body.name === 'string' ? body.name.slice(0, 80) : null;
    const language = typeof body.language === 'string' ? body.language.slice(0, 8) : null;
    setTimeout(() => {
      dispatchAgent('callback', { mode: 'callback', channel: 'phone', phone, reason: 'silence', name, language })
        .catch((e) => this.log.warn(`silence call-back dispatch failed: ${e.message}`));
    }, Number(process.env.CALLBACK_DELAY_MS || 4000));
    return { ok: true };
  }
}

@Module({ controllers: [TelephonyController] })
export class TelephonyModule {}
