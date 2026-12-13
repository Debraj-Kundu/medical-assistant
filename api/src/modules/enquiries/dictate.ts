import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { todayIst } from '../../common/validation';

const log = new Logger('Dictate');
const WISPR_URL = 'https://platform-api.wisprflow.ai/api/v1/dash/api';
const PATIENT_KEYS = ['full_name', 'date_of_birth', 'gender', 'height_cm', 'weight_kg', 'mobile_number', 'is_self', 'relationship'];

export type DictateResult = { transcript: string; engine: 'wispr' | 'openai'; patch: Record<string, unknown>; note: string | null };

/** Wispr Flow first (clean, formatted dictation); OpenAI transcription if Wispr is not set up or fails. */
export async function transcribe(wavBase64: string, hints: string[]): Promise<{ text: string; engine: 'wispr' | 'openai' }> {
  if (process.env.WISPR_API_KEY) {
    try {
      const r = await fetch(WISPR_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.WISPR_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audio: wavBase64,
          language: [],
          context: { app: { type: 'other', name: 'Veda staff inbox' }, dictionary_context: hints.slice(0, 50) },
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok) throw new Error(`Wispr ${r.status}: ${(await r.text()).slice(0, 200)}`);
      const body = (await r.json()) as { text?: string };
      if (body.text?.trim()) return { text: body.text.trim(), engine: 'wispr' };
      throw new Error('Wispr returned no text');
    } catch (e) {
      log.warn(`Wispr failed, falling back to OpenAI: ${(e as Error).message}`);
    }
  }
  if (!process.env.OPENAI_API_KEY) throw new ServiceUnavailableException('No speech-to-text key set (WISPR_API_KEY or OPENAI_API_KEY)');
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(wavBase64, 'base64')], { type: 'audio/wav' }), 'dictation.wav');
  form.append('model', 'gpt-4o-transcribe');
  form.append('prompt', `Hospital front-desk correction. Names and terms: ${hints.join(', ')}`);
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: form, signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new ServiceUnavailableException(`Transcription failed (${r.status})`);
  return { text: (((await r.json()) as { text?: string }).text ?? '').trim(), engine: 'openai' };
}

/** The model sometimes nests ({"patient_details": {"height_cm": 170}}) or drops the group ("height_cm"): accept both, keep
 *  only allowed keys, so a correctly heard change is not lost as "no field changes found". */
export function normalisePatch(raw: unknown, keys: string[]): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const [k, v] of Object.entries((raw as Record<string, unknown>) ?? {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && (k === 'patient_details' || k === 'category_details')) {
      for (const [f, fv] of Object.entries(v as Record<string, unknown>)) flat[`${k}.${f}`] = fv;
    } else flat[k] = v;
  }
  const full = (k: string) => (keys.includes(k) ? k : keys.find((x) => x.endsWith(`.${k}`)));
  return Object.fromEntries(Object.entries(flat).flatMap(([k, v]) => { const f = full(k); return f ? [[f, v]] : []; }));
}

/** Turns "mobile is 98765 43210, move it to next Monday 5 pm" into a field patch. Saving still runs every 6A rule. */
async function toPatch(text: string, category: string, fields: string[], current: Record<string, unknown>) {
  if (!process.env.OPENAI_API_KEY) return { patch: {}, note: 'OPENAI_API_KEY not set: transcript only' };
  const today = new Date(`${todayIst()}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const keys = [...PATIENT_KEYS.map((k) => `patient_details.${k}`), ...fields.map((k) => `category_details.${k}`), 'summary'];
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      model: process.env.DICTATE_MODEL || 'gpt-4.1-mini',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: `A hospital staff member dictated corrections to a "${category}" enquiry form. Today is ${today} (India).
Return JSON {"patch": {<key>: <new value>}, "note": <short English note or null>}.
Only these keys: ${keys.join(', ')}. Include only fields the staff member asked to change.
Formats: dates YYYY-MM-DD (resolve "next Monday" from today), times HH:MM 24-hour, mobile_number digits only,
gender one of male/female/other/prefer_not_to_say, height_cm and weight_kg numbers (convert feet/pounds), is_self true/false, tests_asked a list of strings.
If something is unclear, leave it out and say so in note.`,
        },
        { role: 'user', content: `Current values: ${JSON.stringify(current)}\n\nDictation: ${text}` },
      ],
    }),
  });
  if (!r.ok) throw new ServiceUnavailableException(`Could not understand the dictation (${r.status})`);
  const out = JSON.parse(((await r.json()) as any).choices?.[0]?.message?.content ?? '{}');
  const patch = normalisePatch(out.patch, keys);
  return { patch, note: typeof out.note === 'string' ? out.note : null };
}

export async function dictate(category: string, fields: string[], body: Record<string, any>): Promise<DictateResult> {
  const audio = typeof body?.audio === 'string' ? body.audio : '';
  if (!audio || audio.length > 14_000_000) throw new BadRequestException('audio (base64 16 kHz WAV, under 10 MB) is required');
  const current = typeof body.current === 'object' && body.current ? body.current : {};
  const hints = Object.values(current).filter((v): v is string => typeof v === 'string' && v.length > 1 && v.length < 60);
  const { text, engine } = await transcribe(audio, hints);
  if (!text) return { transcript: '', engine, patch: {}, note: 'Nothing was heard. Try again.' };
  return { transcript: text, engine, ...(await toPatch(text, category, fields, current)) };
}
