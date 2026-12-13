'use client';

import PatientLink from '@/components/PatientLink';
import { useEffect, useRef, useState } from 'react';
import { toWav16k } from '@/components/Dictate';
import { api, timeAgo } from '@/lib/api';
import { Card, CardSkeleton, Empty, Icon, PageHeader, Pill } from '@/components/ui';
import { toast } from '@/components/Toast';
import { DateFilter, dateApplied, TODAY, DateRange, distinct, FilterBar, FilterSelect, inRange } from '@/components/Filters';

type Registered = { enquiry_id: string; name: string | null; reason: string };
type Note = { id: string; enquiry_id: string | null; patient_name: string | null; author: string; text: string; engine: string | null; created_at: string };

/** Doctors and nurses speak a note; Wispr Flow turns it into clean text, which is checked and saved to the patient. */
export default function VoiceNotes() {
  const [patients, setPatients] = useState<Registered[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [who, setWho] = useState('');
  const [author, setAuthor] = useState('');
  const [state, setState] = useState<'idle' | 'recording' | 'working'>('idle');
  const [text, setText] = useState('');
  const [engine, setEngine] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);

  const load = () => api<Note[]>('/v1/notes').then(setNotes).catch(() => {}).finally(() => setLoading(false));
  useEffect(() => {
    api<Registered[]>('/v1/followups/patients').then(setPatients).catch(() => {});
    load();
  }, []);

  const record = async () => {
    setError(null);
    if (state === 'recording') return rec.current?.stop();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const r = new MediaRecorder(stream);
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setState('working');
        try {
          const audio = await toWav16k(new Blob(chunks, { type: r.mimeType }));
          const name = patients.find((p) => p.enquiry_id === who)?.name;
          const out = await api<{ text: string; engine: string }>('/v1/notes/transcribe', { method: 'POST', body: JSON.stringify({ audio, hints: name ?? '' }) });
          setText((t) => (t ? `${t} ${out.text}` : out.text));
          setEngine(out.engine);
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setState('idle');
        }
      };
      rec.current = r;
      r.start();
      setState('recording');
    } catch {
      setError('Microphone is blocked. Allow it in the address bar and try again.');
    }
  };

  // Saved-notes filters: date, patient, who wrote it, and words in the note.
  const [nq, setNq] = useState('');
  const [nDate, setNDate] = useState<DateRange>(TODAY);
  const [nPatient, setNPatient] = useState('');
  const [nAuthor, setNAuthor] = useState('');
  const shownNotes = notes.filter((n) =>
    inRange(n.created_at, nDate) &&
    (!nPatient || (n.patient_name || 'General note') === nPatient) &&
    (!nAuthor || n.author === nAuthor) &&
    (!nq.trim() || n.text.toLowerCase().includes(nq.trim().toLowerCase())));
  const nActive = [dateApplied(nDate), nPatient, nAuthor].filter(Boolean).length;

  const save = async () => {
    setError(null);
    try {
      await api('/v1/notes', { method: 'POST', body: JSON.stringify({ enquiry_id: who || null, text, author: author || 'Staff', engine }) });
      setText('');
      setEngine(null);
      toast.success('Voice note saved successfully.');
      load();
    } catch (e) {
      setError((e as Error).message);
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-6">
        <PageHeader eyebrow="Care" title="Voice notes"
          description="Speak a note instead of typing it: after a consultation, a ward round or a phone call. Wispr Flow turns speech into clean, punctuated text in seconds; you check it and save it to the patient." />

        <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Card title="New note">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="text-xs font-medium text-muted-foreground">Patient</span>
                <select className="mt-1" value={who} onChange={(e) => setWho(e.target.value)}>
                  <option value="">No patient (general note)</option>
                  {patients.map((p) => <option key={p.enquiry_id} value={p.enquiry_id}>{p.name || 'Name not given'} · {p.reason}</option>)}
                </select>
              </label>
              <label className="text-sm">
                <span className="text-xs font-medium text-muted-foreground">Your name</span>
                <input className="mt-1" placeholder="Dr Rao" value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={60} />
              </label>
            </div>
            <div className="mt-5 flex flex-col items-center gap-3 rounded-2xl bg-muted/60 p-6">
              <button onClick={record} disabled={state === 'working'} aria-label={state === 'recording' ? 'Stop recording' : 'Start recording'}
                className={`grid h-20 w-20 place-items-center rounded-full text-white shadow-lg transition active:scale-95 ${state === 'recording' ? 'animate-pulse bg-destructive' : 'bg-forest hover:-translate-y-0.5'}`}>
                <Icon name={state === 'recording' ? 'check' : 'mic'} className="h-8 w-8" />
              </button>
              <p className="text-sm text-muted-foreground">
                {state === 'recording' ? 'Listening… press again to finish' : state === 'working' ? 'Turning speech into text…' : text ? 'Press to add more' : 'Press and speak'}
              </p>
            </div>
            <textarea className="mt-4 min-h-[140px]" placeholder="The note appears here. You can correct it before saving." value={text} onChange={(e) => setText(e.target.value)} />
            <div className="mt-3 flex items-center gap-2">
              <button disabled={!text.trim()} onClick={save} className="btn"><Icon name="check" /> Save note</button>
              {engine && <Pill tone={engine === 'wispr' ? 'lime' : 'neutral'}>{engine === 'wispr' ? 'Wispr Flow' : 'OpenAI (backup)'}</Pill>}
            </div>
            {error && <p className="mt-3 rounded-xl bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
          </Card>
          <div className="rounded-2xl bg-forest p-6 text-white">
            <p className="text-xs font-semibold uppercase tracking-[.14em] text-accent/80">Good for</p>
            <ul className="mt-4 space-y-3 text-[15px]">
              {['Consultation notes after OPD', 'Nursing handover on the ward', 'Notes after a patient phone call', 'Discharge advice to read back'].map((t) => (
                <li key={t} className="flex gap-3"><Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-accent" />{t}</li>
              ))}
            </ul>
            <p className="mt-5 text-sm text-white/55">Speak in English, Hindi or a mix. Medicine names and doses come out as said.</p>
          </div>
        </div>

        <h2 className="mt-10 text-lg font-semibold">Saved notes</h2>
        <div className="mt-4 space-y-2">
          <input className="!w-full max-w-sm" placeholder="Search words in a note" value={nq} onChange={(e) => setNq(e.target.value)} maxLength={60} />
          <FilterBar active={nActive} onClear={() => { setNDate(TODAY); setNPatient(''); setNAuthor(''); }} shown={shownNotes.length} total={notes.length}>
            <DateFilter value={nDate} onChange={setNDate} />
            <FilterSelect label="Patient" value={nPatient} onChange={setNPatient} options={distinct(notes.map((n) => n.patient_name || 'General note'))} />
            <FilterSelect label="Written by" value={nAuthor} onChange={setNAuthor} options={distinct(notes.map((n) => n.author))} />
          </FilterBar>
        </div>
        {loading ? (
          <div className="mt-4 space-y-3">
            {[0, 1, 2].map((i) => <CardSkeleton key={i} lines={2} />)}
          </div>
        ) : (
          <>
            <div className="fade-in mt-4 space-y-3">
              {shownNotes.map((n) => (
                <div key={n.id} className="rounded-2xl border border-border bg-white p-5">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <PatientLink enquiryId={n.enquiry_id} className="font-semibold">{n.patient_name || 'General note'}</PatientLink>
                    <span className="text-muted-foreground">· {n.author} · {timeAgo(n.created_at)}</span>
                    {n.engine === 'wispr' && <Pill tone="lime">Wispr Flow</Pill>}
                  </div>
                  <p className="mt-2 whitespace-pre-wrap leading-relaxed">{n.text}</p>
                </div>
              ))}
            </div>
            {notes.length > 0 && !shownNotes.length && <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No notes match these filters.</p>}
            {!notes.length && <Empty icon={<Icon name="note" />} title="No notes yet">Press the microphone and speak your first note.</Empty>}
          </>
        )}
      </div>
    </div>
  );
}
