'use client';

import { useEffect, useState } from 'react';
import { api, ApiError, FieldErrors, label } from '@/lib/api';
import { PageHeader, Skeleton } from '@/components/ui';
import { toast } from '@/components/Toast';

const TABS = {
  Identity: ['bot_name', 'hospital_name'],
  Messages: ['greeting_message', 'emergency_message', 'off_topic_message', 'unknown_answer_message', 'submission_message', 'closing_message'],
  Voice: ['stt_order', 'tts_order'],
};

// Voice IDs. Sarvam and OpenAI offer named voices; Cartesia and ElevenLabs use voice IDs.
const SARVAM_SPEAKERS = {
  Female: ['priya', 'ritu', 'pooja', 'simran', 'kavya', 'ishita', 'shreya', 'neha', 'roopa', 'suhani', 'rupali', 'tanya', 'shruti', 'kavitha', 'amelia', 'sophia'],
  Male: ['shubh', 'rahul', 'amit', 'ratan', 'rohan', 'dev', 'manan', 'sumit', 'aditya', 'kabir', 'varun', 'aayan', 'ashutosh', 'advait'],
};
const ELEVEN_MODELS = [
  { value: 'eleven_flash_v2_5', label: 'Flash v2.5: fastest, best for calls' },
  { value: 'eleven_turbo_v2_5', label: 'Turbo v2.5: fast, a little richer' },
  { value: 'eleven_multilingual_v2', label: 'Multilingual v2: best quality, slower' },
];
const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer'];
const LANGS: [string, string][] = [['en', 'English'], ['hi', 'Hindi'], ['bn', 'Bengali'], ['ta', 'Tamil'], ['te', 'Telugu'], ['kn', 'Kannada'],
  ['ml', 'Malayalam'], ['mr', 'Marathi'], ['gu', 'Gujarati'], ['pa', 'Punjabi'], ['ur', 'Urdu'], ['od', 'Odia']];
// One column per provider in the voice table. "map" holds the per-language voices; "def" the voice for languages left blank.
const COLS = [
  { key: 'cartesia', name: 'Cartesia', map: 'cartesia_voices', def: null, kind: 'id', noLang: ['od'] },
  { key: 'sarvam', name: 'Sarvam', map: 'sarvam_voices', def: 'sarvam_speaker', kind: 'sarvam', noLang: [] },
  { key: 'elevenlabs', name: 'ElevenLabs', map: 'elevenlabs_voices', def: 'elevenlabs_voice', kind: 'id', noLang: ['od'] },
  { key: 'openai', name: 'OpenAI', map: 'openai_voices', def: 'openai_voice', kind: 'openai', noLang: [] },
] as const;
const ELEVEN_ID = /^[A-Za-z0-9]{10,40}$/;
// API keys. The server sends back only "••••" + the last 4 characters; leaving that untouched keeps the saved key.
const KEYS = [
  { key: 'sarvam_api_key', name: 'Sarvam', env: 'SARVAM_API_KEY', note: 'Speech to text and voice.' },
  { key: 'cartesia_api_key', name: 'Cartesia', env: 'CARTESIA_API_KEY', note: 'Voice.' },
  { key: 'elevenlabs_api_key', name: 'ElevenLabs', env: 'ELEVEN_API_KEY', note: 'Voice.' },
  { key: 'openai_api_key', name: 'OpenAI', env: 'OPENAI_API_KEY', note: 'Speech to text and voice only; the AI brain keeps the key in .env.' },
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const parseVoices = (v?: string): Record<string, string> => { try { return JSON.parse(v || '{}'); } catch { return {}; } };

// Voice tab: providers in the order Veda tries them. If one fails mid-call the next takes over; one switched off is never used.
const PROVIDERS: Record<string, { title: string; hint: string; options: { value: string; name: string; model: string; note: string }[] }> = {
  stt_order: {
    title: 'Speech to text', hint: 'How Veda hears the caller.',
    options: [
      { value: 'sarvam', name: 'Sarvam', model: 'saaras:v3', note: 'Best for Indian languages and Hinglish; detects the language by itself.' },
      { value: 'openai', name: 'OpenAI', model: 'gpt-4o-mini-transcribe', note: 'Strong English; weaker on mixed Hindi-English.' },
    ],
  },
  tts_order: {
    title: 'Voice', hint: 'How Veda speaks.',
    options: [
      { value: 'cartesia', name: 'Cartesia', model: 'sonic-3', note: 'Fastest and most natural, with emotion and pauses. No Odia (Sarvam speaks it).' },
      { value: 'sarvam', name: 'Sarvam', model: 'bulbul:v3', note: 'Indian voice for all 11 languages, including Odia.' },
      { value: 'elevenlabs', name: 'ElevenLabs', model: 'flash v2.5', note: 'Very natural voices, many accents; needs ELEVEN_API_KEY. No Odia.' },
      { value: 'openai', name: 'OpenAI', model: 'gpt-4o-mini-tts', note: 'Clear English; Indian languages sound less local.' },
    ],
  },
};

export default function Configuration() {
  const [values, setValues] = useState<Record<string, string> | null>(null);
  const [tab, setTab] = useState<keyof typeof TABS>('Messages');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api<Record<string, string>>('/v1/configuration').then(setValues).catch((e) => setNotice({ ok: false, text: e.message }));
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setValues(await api('/v1/configuration', { method: 'PUT', body: JSON.stringify(values) }));
      setErrors({});
      const msg = tab === 'Voice' ? 'Saved. The next call uses this speech-to-text and voice.' : 'Saved. The next call uses these messages.';
      setNotice({ ok: true, text: msg });
      toast.success('Successfully saved changes.');
    } catch (err) {
      setErrors((err as ApiError).body?.errors ?? {});
      setNotice({ ok: false, text: (err as Error).message });
      toast.error((err as Error).message);
    }
  };

  return (
    <div className="h-full overflow-y-auto"><div className="max-w-4xl p-6">
      <PageHeader eyebrow="Settings" title="Configuration"
        description={<>What Veda says on every call. <code className="rounded bg-muted px-1">{'{bot_name}'}</code> and <code className="rounded bg-muted px-1">{'{hospital_name}'}</code> are filled in for you.</>} />
      <nav className="mt-6 flex w-fit gap-1 rounded-full bg-muted p-1 text-sm">
        {(Object.keys(TABS) as (keyof typeof TABS)[]).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`rounded-full px-4 py-1.5 font-medium ${tab === t ? 'bg-white shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>{t}</button>
        ))}
      </nav>
      {notice && <p className={`mt-4 rounded-2xl p-4 text-sm ${notice.ok ? 'bg-ok/5 text-ok' : 'bg-destructive/5 text-destructive'}`}>{notice.text}</p>}
      {!values && !notice && (
        <div className="mt-6 space-y-5 rounded-2xl border border-border bg-white p-6" aria-busy="true" aria-label="Loading configuration">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-16 w-full rounded-xl" />
            </div>
          ))}
        </div>
      )}
      {values && (
        <form onSubmit={save} className="mt-6 space-y-5 rounded-2xl border border-border p-6">
          {tab === 'Voice' && (
            <fieldset>
              <legend className="text-sm font-semibold">API keys</legend>
              <p className="text-xs text-muted-foreground">
                A key saved here is used instead of the one in .env; leave it blank to use .env. Several keys for one provider: separate with commas, calls take turns.
                Saved keys show only their last 4 characters.
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {KEYS.map((c) => {
                  const v = values[c.key] ?? '';
                  const saved = v.startsWith('••••');
                  return (
                    <label key={c.key} className="block text-sm">
                      <span className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                        <span>{c.name} <span className="font-normal">· {c.note}</span></span>
                        {saved && <button type="button" className="text-[11px] font-semibold text-destructive hover:underline" onClick={() => setValues({ ...values, [c.key]: '' })}>Remove</button>}
                      </span>
                      <input type="password" autoComplete="off" spellCheck={false} className="mt-1 font-mono !text-xs" value={v}
                        placeholder={`blank: uses ${c.env} from .env`} onFocus={(e) => saved && e.target.select()}
                        onChange={(e) => setValues({ ...values, [c.key]: e.target.value.trim() })} />
                      {saved && <span className="mt-1 block text-[11px] text-muted-foreground">Saved, ends in {v.slice(-4)}. Type a new key to replace it.</span>}
                      {errors[c.key] && <span className="mt-1 block text-xs text-destructive">{errors[c.key]}</span>}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
          {tab === 'Voice' && TABS.Voice.map((k) => {
            const p = PROVIDERS[k];
            const known = p.options.map((o) => o.value);
            const on = (values[k] ?? '').split(',').map((x) => x.trim()).filter((x) => known.includes(x));
            const off = known.filter((x) => !on.includes(x));
            const save = (list: string[]) => setValues({ ...values, [k]: list.join(',') });
            const move = (i: number, by: number) => { const l = [...on]; [l[i], l[i + by]] = [l[i + by], l[i]]; save(l); };
            const row = (v: string, i: number | null) => {
              const o = p.options.find((x) => x.value === v)!;
              const active = i !== null;
              return (
                <li key={v} className={`flex items-center gap-3 rounded-xl border p-3 ${active ? (i === 0 ? 'border-forest bg-forest text-white' : 'border-border bg-white') : 'border-dashed border-border bg-muted/40 text-muted-foreground'}`}>
                  <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${active ? (i === 0 ? 'bg-accent text-forest' : 'bg-muted text-foreground') : 'bg-transparent'}`}>{active ? i + 1 : '–'}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold">
                      {o.name}
                      <span className={`font-mono text-[11px] font-normal ${i === 0 ? 'text-white/60' : 'text-muted-foreground'}`}>{o.model}</span>
                      <span className={`text-[10px] font-bold tracking-wide uppercase ${i === 0 ? 'text-accent' : 'text-muted-foreground'}`}>{!active ? 'off' : i === 0 ? 'first' : `backup ${i}`}</span>
                    </div>
                    <p className={`text-xs leading-relaxed ${i === 0 ? 'text-white/75' : 'text-muted-foreground'}`}>{o.note}</p>
                  </div>
                  {active && (
                    <div className="flex shrink-0 gap-1">
                      <button type="button" aria-label={`Move ${o.name} up`} disabled={i === 0} onClick={() => move(i!, -1)}
                        className={`h-8 w-8 rounded-lg border text-sm disabled:opacity-30 ${i === 0 ? 'border-white/25' : 'border-border hover:border-primary'}`}>↑</button>
                      <button type="button" aria-label={`Move ${o.name} down`} disabled={i === on.length - 1} onClick={() => move(i!, 1)}
                        className={`h-8 w-8 rounded-lg border text-sm disabled:opacity-30 ${i === 0 ? 'border-white/25' : 'border-border hover:border-primary'}`}>↓</button>
                    </div>
                  )}
                  <button type="button" role="switch" aria-checked={active} aria-label={`${active ? 'Turn off' : 'Turn on'} ${o.name}`}
                    disabled={active && on.length === 1} title={active && on.length === 1 ? 'At least one must stay on' : undefined}
                    onClick={() => save(active ? on.filter((x) => x !== v) : [...on, v])}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-40 ${active ? 'bg-accent' : 'bg-border'}`}>
                    <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${active ? 'left-[22px]' : 'left-0.5'}`} />
                  </button>
                </li>
              );
            };
            return (
              <fieldset key={k}>
                <legend className="text-sm font-semibold">{p.title}</legend>
                <p className="text-xs text-muted-foreground">{p.hint} Tried top to bottom: if one fails during a call, the next takes over. Switched off means never used.</p>
                <ol className="mt-3 space-y-2">
                  {on.map((v, i) => row(v, i))}
                  {off.map((v) => row(v, null))}
                </ol>
                {errors[k] && <span className="mt-1 block text-xs text-destructive">{errors[k]}</span>}
              </fieldset>
            );
          })}
          {tab === 'Voice' && (() => {
            // A blank cell drops the language, so that provider uses its default voice for it.
            const setCell = (mapKey: string, lang: string, voice: string) => {
              const next = { ...parseVoices(values[mapKey]), [lang]: voice.trim() };
              if (!next[lang]) delete next[lang];
              setValues({ ...values, [mapKey]: JSON.stringify(next) });
            };
            const cell = (c: (typeof COLS)[number], value: string, onChange: (v: string) => void, blank: string) => {
              const bad = !!value && (c.key === 'cartesia' ? !UUID.test(value) : c.key === 'elevenlabs' ? !ELEVEN_ID.test(value) : false);
              if (c.kind === 'sarvam') return (
                <select className="!px-2 !py-1.5 !text-xs" value={value} onChange={(e) => onChange(e.target.value)}>
                  {blank && <option value="">{blank}</option>}
                  {Object.entries(SARVAM_SPEAKERS).map(([g, names]) => (
                    <optgroup key={g} label={g}>{names.map((n) => <option key={n} value={n}>{n[0].toUpperCase() + n.slice(1)}</option>)}</optgroup>
                  ))}
                </select>
              );
              if (c.kind === 'openai') return (
                <select className="!px-2 !py-1.5 !text-xs" value={value} onChange={(e) => onChange(e.target.value)}>
                  {blank && <option value="">{blank}</option>}
                  {OPENAI_VOICES.map((n) => <option key={n} value={n}>{n[0].toUpperCase() + n.slice(1)}</option>)}
                </select>
              );
              return (
                <input className={`font-mono !px-2 !py-1.5 !text-[11px] ${bad ? '!border-destructive' : ''}`} value={value} maxLength={40} spellCheck={false}
                  placeholder={blank} aria-invalid={bad} onChange={(e) => onChange(e.target.value.trim())} />
              );
            };
            const mapErrors = COLS.map((c) => errors[c.map]).filter(Boolean);
            return (
              <fieldset className="border-t border-border pt-5">
                <legend className="text-sm font-semibold">Voice IDs</legend>
                <p className="text-xs text-muted-foreground">
                  Pick a voice for each language and provider. A blank cell uses that provider&apos;s default (top row); for Cartesia, its built-in voice.
                  Whichever provider is speaking, first or as a backup, uses the voice for the caller&apos;s current language.
                </p>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[720px] border-separate border-spacing-y-1 text-left text-sm">
                    <thead>
                      <tr className="text-xs text-muted-foreground">
                        <th className="w-24 pr-2 font-medium">Language</th>
                        {COLS.map((c) => <th key={c.key} className="px-1 font-medium">{c.name}{!(values.tts_order ?? '').split(',').includes(c.key) && <span className="ml-1.5 text-[10px] font-bold text-muted-foreground uppercase">off</span>}{(values.tts_order ?? '').split(',')[0] === c.key && <span className="ml-1.5 rounded-full bg-accent px-1.5 text-[10px] font-bold text-forest">FIRST</span>}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="bg-muted/60">
                        <td className="rounded-l-lg py-1.5 pr-2 pl-2 text-xs font-semibold">Default</td>
                        {COLS.map((c, i) => (
                          <td key={c.key} className={`px-1 py-1.5 ${i === COLS.length - 1 ? 'rounded-r-lg pr-2' : ''}`}>
                            {c.def ? cell(c, values[c.def] ?? '', (v) => setValues({ ...values, [c.def!]: v }), c.key === 'elevenlabs' ? 'voice in .env' : '')
                              : <span className="text-xs text-muted-foreground">built-in per language</span>}
                          </td>
                        ))}
                      </tr>
                      {LANGS.map(([code, name]) => (
                        <tr key={code}>
                          <td className="pr-2 pl-2 text-xs font-semibold">{name}</td>
                          {COLS.map((c) => (
                            <td key={c.key} className="px-1">
                              {(c.noLang as readonly string[]).includes(code)
                                ? <span className="text-xs text-muted-foreground">not offered: Sarvam speaks it</span>
                                : cell(c, parseVoices(values[c.map])[code] ?? '', (v) => setCell(c.map, code, v), c.key === 'cartesia' ? 'built-in' : 'default')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {mapErrors.map((e) => <span key={e} className="mt-1 block text-xs text-destructive">{e}</span>)}
                <div className="mt-4 max-w-sm">
                  <label className="block text-sm">
                    <span className="text-xs font-medium text-muted-foreground">ElevenLabs model</span>
                    <select className="mt-1" value={values.elevenlabs_model ?? 'eleven_flash_v2_5'} onChange={(e) => setValues({ ...values, elevenlabs_model: e.target.value })}>
                      {ELEVEN_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                    </select>
                  </label>
                </div>
              </fieldset>
            );
          })()}
          {tab === 'Voice' && <p className="text-xs text-muted-foreground">Applies from the next call; calls already in progress keep their voice. A provider without an API key is skipped.</p>}
          {tab !== 'Voice' && TABS[tab].map((k) => (
            <label key={k} className="block text-sm">
              <span className="text-sm font-semibold">{label(k)}</span>
              <textarea className="mt-1" rows={k.endsWith('_name') ? 1 : 3} required maxLength={2000}
                value={values[k] ?? ''} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
              {k === 'off_topic_message' && <span className="mt-1 block text-xs text-muted-foreground">A guide, not a fixed line: Veda keeps this meaning but words it freshly each time, mentions what the caller asked, and steers back.</span>}
              {errors[k] && <span className="mt-1 block text-xs text-destructive">{errors[k]}</span>}
            </label>
          ))}
          <button className="btn">Save changes</button>
        </form>
      )}
    </div></div>
  );
}
