import { BadRequestException, Injectable } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../../prisma/prisma.service';

// Docker sets CONFIGURATIONS_DIR. Elsewhere (local dev, Render checkout) the repo's configurations/ folder is found relative to the build.
const CONFIG_DIR =
  process.env.CONFIGURATIONS_DIR ||
  [join(__dirname, '..', '..', '..', '..', 'configurations'), join(process.cwd(), '..', 'configurations'), join(process.cwd(), 'configurations')].find((d) =>
    existsSync(join(d, 'messages.json')),
  ) ||
  join(__dirname, '..', '..', '..', '..', 'configurations');
export const DEFAULT_MESSAGES: Record<string, string> = JSON.parse(readFileSync(join(CONFIG_DIR, 'messages.json'), 'utf8'));

const ELEVEN_MODELS = ['eleven_flash_v2_5', 'eleven_turbo_v2_5', 'eleven_multilingual_v2'];
// Provider API keys set in Settings > Voice. Blank: the agent uses the key in .env. Never sent back to the browser in full.
export const SECRETS = ['sarvam_api_key', 'cartesia_api_key', 'elevenlabs_api_key', 'openai_api_key'];
const MASK = '••••';
/** What the browser sees for a saved key: only its last 4 characters. */
const masked = (v: string) => (v ? MASK + v.slice(-4) : '');
// Settings that may be left blank (blank ElevenLabs voice: the agent uses ELEVEN_VOICE_ID).
const OPTIONAL = ['elevenlabs_voice', ...SECRETS];
const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer'];
const LANGS = ['en', 'hi', 'bn', 'gu', 'kn', 'ml', 'mr', 'pa', 'ta', 'te', 'ur', 'od'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ELEVEN_ID = /^[A-Za-z0-9]{10,40}$/;
/** A provider order: comma-separated, known names, each at most once, at least one. Providers left out are switched off. */
function orderOk(v: string, known: string[]) {
  const list = v.split(',').map((x) => x.trim());
  return list.length > 0 && list.every((x) => known.includes(x)) && new Set(list).size === list.length;
}
/** A per-language voice map: a JSON object of known language code -> voice, each voice passing the provider's check. */
function voiceMapOk(v: string, ok: (voice: string) => boolean) {
  try {
    const m = JSON.parse(v);
    return m && typeof m === 'object' && !Array.isArray(m) && Object.entries(m).every(([k, x]) => LANGS.includes(k) && typeof x === 'string' && ok(x));
  } catch {
    return false;
  }
}

@Injectable()
export class ConfigurationService {
  constructor(private readonly prisma: PrismaService) {}

  async all(): Promise<Record<string, string>> {
    const rows = await this.prisma.configuration.findMany();
    return { ...DEFAULT_MESSAGES, ...Object.fromEntries(rows.filter((r) => r.key in DEFAULT_MESSAGES).map((r) => [r.key, r.value])) };
  }

  /** Settings for the dashboard: API keys shown only as their last 4 characters. */
  async forBrowser(): Promise<Record<string, string>> {
    const all = await this.all();
    for (const k of SECRETS) all[k] = masked(all[k]);
    return all;
  }

  async update(body: unknown) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new BadRequestException({ errors: { body: 'must be an object' } });
    const errors: Record<string, string> = {};
    const entries = Object.entries(body).map(([k, v]) => {
      if (!(k in DEFAULT_MESSAGES)) errors[k] = 'unknown configuration key';
      else if (typeof v !== 'string' || (!v.trim() && !OPTIONAL.includes(k))) errors[k] = 'must not be empty';
      else if (k === 'service_status' && !['on', 'off'].includes(v.trim())) errors[k] = 'must be on or off';
      else if (k === 'stt_order' && !orderOk(v, ['sarvam', 'openai'])) errors[k] = 'turn on at least one of sarvam, openai (each once)';
      else if (k === 'tts_order' && !orderOk(v, ['cartesia', 'elevenlabs', 'sarvam', 'openai'])) errors[k] = 'turn on at least one of cartesia, elevenlabs, sarvam, openai (each once)';
      else if (k === 'elevenlabs_model' && !ELEVEN_MODELS.includes(v.trim())) errors[k] = `must be one of ${ELEVEN_MODELS.join(', ')}`;
      else if (k === 'elevenlabs_voice' && v.trim() && !ELEVEN_ID.test(v.trim())) errors[k] = 'an ElevenLabs voice ID is letters and numbers, like 21m00Tcm4TlvDq8ikWAM';
      else if (k === 'cartesia_voices' && !voiceMapOk(v, (x) => UUID.test(x))) errors[k] = 'each language needs a Cartesia voice ID (like 1a2b3c4d-...)';
      else if (k === 'elevenlabs_voices' && !voiceMapOk(v, (x) => ELEVEN_ID.test(x))) errors[k] = 'an ElevenLabs voice ID is letters and numbers, like 21m00Tcm4TlvDq8ikWAM';
      else if (k === 'sarvam_voices' && !voiceMapOk(v, (x) => /^[a-z]{2,20}$/.test(x))) errors[k] = 'pick a Sarvam speaker for each language';
      else if (k === 'openai_voices' && !voiceMapOk(v, (x) => OPENAI_VOICES.includes(x))) errors[k] = `each language must use one of ${OPENAI_VOICES.join(', ')}`;
      else if (k === 'sarvam_speaker' && !/^[a-z]{2,20}$/.test(v.trim())) errors[k] = 'pick a Sarvam speaker';
      else if (k === 'openai_voice' && !OPENAI_VOICES.includes(v.trim())) errors[k] = `must be one of ${OPENAI_VOICES.join(', ')}`;
      else if (SECRETS.includes(k) && !/^[\w\-.:,]*$/.test(v.trim()) && !v.startsWith(MASK)) errors[k] = 'a key is letters, numbers, - and _ (several keys: comma separated)';
      else if (v.length > 2000) errors[k] = 'must be at most 2000 characters';
      return [k, typeof v === 'string' ? v.trim() : ''] as const;
    });
    if (Object.keys(errors).length) throw new BadRequestException({ message: 'Validation failed', errors });
    // A key still showing its mask was not changed: keep the saved one.
    const changed = entries.filter(([key, value]) => !(SECRETS.includes(key) && value.startsWith(MASK)));
    await this.prisma.$transaction(
      changed.map(([key, value]) => this.prisma.configuration.upsert({ where: { key }, create: { key, value }, update: { value } })),
    );
    return this.forBrowser();
  }
}
