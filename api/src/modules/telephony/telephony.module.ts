import { Body, Controller, ForbiddenException, Header, HttpCode, Logger, Module, Post, Query } from '@nestjs/common';
import { dispatchAgent, phoneEnabled, toE164 } from '../../common/livekit';

const HANG_UP = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup reason="rejected"/></Response>';
const recent = new Map<string, number>();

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
}

@Module({ controllers: [TelephonyController] })
export class TelephonyModule {}
