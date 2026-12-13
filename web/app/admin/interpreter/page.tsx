'use client';

import { LiveKitRoom, RoomAudioRenderer, useRoomContext, useVoiceAssistant } from '@livekit/components-react';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, Join } from '@/lib/api';
import { Icon, PageHeader, Pill, Wave } from '@/components/ui';

const LANGS: [string, string, string][] = [
  ['en', 'English', 'English'], ['hi', 'हिन्दी', 'Hindi'], ['bn', 'বাংলা', 'Bengali'], ['ta', 'தமிழ்', 'Tamil'], ['te', 'తెలుగు', 'Telugu'],
  ['kn', 'ಕನ್ನಡ', 'Kannada'], ['ml', 'മലയാളം', 'Malayalam'], ['mr', 'मराठी', 'Marathi'], ['gu', 'ગુજરાતી', 'Gujarati'], ['pa', 'ਪੰਜਾਬੀ', 'Punjabi'], ['od', 'ଓଡ଼ିଆ', 'Odia'],
];
const name = (k: string) => LANGS.find((l) => l[0] === k)!;

export default function Interpreter() {
  const [a, setA] = useState('en');
  const [b, setB] = useState('hi');
  const [join, setJoin] = useState<Join | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Opened from an enquiry (Start consulting): ending the session saves it to that enquiry and goes back to it.
  const [forEnquiry, setForEnquiry] = useState<{ id: string; ref: string } | null>(null);
  const router = useRouter();
  const ended = useRef(false);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const ok = (v: string | null) => (v && LANGS.some((l) => l[0] === v) ? v : null);
    const qa = ok(q.get('a')), qb = ok(q.get('b'));
    if (qa && qb && qa !== qb) { setA(qa); setB(qb); }
    const id = q.get('enquiry');
    if (id && /^[0-9a-f-]{36}$/.test(id)) setForEnquiry({ id, ref: q.get('ref') ?? '' });
  }, []);

  const finish = async () => {
    if (ended.current) return; // End session and the room's own disconnect both land here
    ended.current = true;
    const room = join?.roomName;
    setJoin(null);
    if (!forEnquiry || !room) { ended.current = false; return; }
    await api(`/v1/enquiries/${forEnquiry.id}/consultation`, {
      method: 'POST', body: JSON.stringify({ room_name: room, doctor_language: a, patient_language: b }),
    }).catch(() => undefined);
    router.push(`/hospital/enquiries?enquiry=${forEnquiry.id}`);
  };

  const start = async () => {
    setError(null);
    const r = await fetch(`/api/token?mode=interpreter&a=${a}&b=${b}`, { cache: 'no-store' });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) return setError(body.missing ? `Voice keys not set: ${body.missing.join(', ')}` : body.error ?? 'Could not start');
    setJoin(body);
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="flex min-h-full flex-col p-6">
        <PageHeader eyebrow="Care" title="Doctor–patient interpreter"
          description="The doctor and the patient each speak their own language. Veda says it again in the other’s. Medicine names, doses and numbers are kept exactly as said." />
        {forEnquiry && (
          <p className="mt-4 rounded-2xl border border-[#cfe9b4] bg-accent/25 p-4 text-sm text-forest">
            Consultation for <span className="font-mono font-semibold">{forEnquiry.ref || 'this enquiry'}</span>. When you end the session, the summary, prescription and advice are saved to the enquiry and you go back to it.
          </p>
        )}
        {!join ? (
          <div className="mt-10">
            <div className="grid items-center gap-4 md:grid-cols-[1fr_auto_1fr]">
              <LangCard who="Doctor speaks" icon="user" value={a} onChange={setA} />
              <button onClick={() => { setA(b); setB(a); }} aria-label="Swap languages"
                className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-border bg-white text-primary transition hover:-translate-y-0.5 hover:border-primary hover:rotate-180 active:scale-95">
                <Icon name="swap" className="h-5 w-5" />
              </button>
              <LangCard who="Patient speaks" icon="user" value={b} onChange={setB} dark />
            </div>
            <div className="mt-8 flex flex-col items-center gap-3">
              <button disabled={a === b} onClick={start} className="btn px-8 py-3.5 text-base"><Icon name="mic" /> Start interpreting</button>
              <p className="text-sm text-muted-foreground">{a === b ? 'Pick two different languages.' : 'Put the device between you. Speak one at a time.'}</p>
              {error && <p className="rounded-xl bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
            </div>
          </div>
        ) : (
          <LiveKitRoom serverUrl={join.serverUrl} token={join.participantToken} connect audio onDisconnected={finish} className="mt-8 flex min-h-0 flex-1 flex-col">
            <Session a={a} b={b} onEnd={finish} />
            <RoomAudioRenderer />
          </LiveKitRoom>
        )}
      </div>
    </div>
  );
}

function LangCard({ who, value, onChange, dark, icon }: { who: string; value: string; onChange: (v: string) => void; dark?: boolean; icon: string }) {
  const [, native, en] = name(value);
  return (
    <div className={`rounded-3xl border p-6 ${dark ? 'border-forest bg-forest text-white' : 'border-border bg-white'}`}>
      <p className={`flex items-center gap-2 text-xs font-semibold uppercase tracking-[.14em] ${dark ? 'text-accent/80' : 'text-primary/70'}`}><Icon name={icon} className="h-3.5 w-3.5" />{who}</p>
      <p className="mt-4 text-[42px] font-semibold leading-none tracking-tight">{native}</p>
      <p className={`mt-1 text-sm ${dark ? 'text-white/55' : 'text-muted-foreground'}`}>{en}</p>
      <div className="mt-5 flex flex-wrap gap-1.5">
        {LANGS.map(([k, n]) => (
          <button key={k} onClick={() => onChange(k)}
            className={`rounded-full px-3 py-1 text-sm transition-colors ${k === value ? 'bg-accent font-semibold text-forest' : dark ? 'bg-white/5 text-white/70 hover:bg-white/10' : 'bg-muted text-foreground/70 hover:bg-[#e8eee3]'}`}>
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

type Line = { kind: 'said' | 'translated'; speaker: 'doctor' | 'patient'; text: string };

function Session({ a, b, onEnd }: { a: string; b: string; onEnd: () => void }) {
  const { state } = useVoiceAssistant();
  const room = useRoomContext();
  const [lines, setLines] = useState<Line[]>([]);
  const end = useRef<HTMLDivElement>(null);

  // The agent labels every line Doctor or Patient (from the language spoken) and sends it on this topic.
  useEffect(() => {
    room.registerTextStreamHandler('veda.interpreter', async (reader) => {
      try {
        const line = JSON.parse(await reader.readAll()) as Line;
        setLines((l) => [...l, line]);
      } catch {}
    });
    return () => room.unregisterTextStreamHandler('veda.interpreter');
  }, [room]);

  useEffect(() => {
    // Braces matter: newer Chrome returns a Promise from scrollIntoView, and React would call it as a clean-up.
    end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [lines]);

  const who = { doctor: `Doctor · ${name(a)[2]}`, patient: `Patient · ${name(b)[2]}` };
  return (
    <div className="flex min-h-[520px] flex-1 flex-col overflow-hidden rounded-3xl border border-border bg-white">
      <div className="flex items-center gap-3 bg-forest px-5 py-3.5 text-white">
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-accent" />
        <span className="font-semibold">Doctor {name(a)[1]} ⇄ Patient {name(b)[1]}</span>
        <span className="text-sm capitalize text-white/55">{state}</span>
        {state === 'speaking' && <Wave className="text-accent" bars={5} />}
        <button onClick={onEnd} className="btn btn-danger btn-sm ml-auto">End session</button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-[#fbfcfa] p-6">
        {lines.map((l, i) => {
          const doctorSide = l.speaker === 'doctor';
          const said = l.kind === 'said';
          return (
            <div key={i} className={`flex ${doctorSide ? '' : 'justify-end'}`}>
              <div className={`max-w-[75%] rounded-3xl px-5 py-4 ${said
                ? doctorSide ? 'rounded-bl-lg border border-border bg-white' : 'rounded-br-lg bg-forest text-white'
                : doctorSide ? 'rounded-bl-lg bg-accent/45' : 'rounded-br-lg bg-accent/45'}`}>
                <Pill tone={said ? (doctorSide ? 'neutral' : 'lime') : 'forest'}>
                  {said ? `${who[l.speaker]} said` : `Veda, for the ${l.speaker}`}
                </Pill>
                <p className={`mt-2 text-xl leading-snug ${said ? '' : 'font-semibold'}`}>{l.text}</p>
              </div>
            </div>
          );
        })}
        {!lines.length && <p className="pt-16 text-center text-muted-foreground">Start speaking. The doctor&apos;s lines appear on the left, the patient&apos;s on the right, each with Veda&apos;s translation.</p>}
        <div ref={end} />
      </div>
    </div>
  );
}
