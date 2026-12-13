'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, Call, Consultation, FieldErrors, Join, label, Patient, Payload } from '@/lib/api';
import { Icon } from './ui';
import FollowupHistory from './FollowupHistory';
import RoomCall from './RoomCall';
import { CATEGORY_FIELDS } from '@/lib/fields';
import EditForm from './EditForm';
import { Mode, StatusChip, UrgentBadge } from './Inbox';
import { toast } from './Toast';

type Props = {
  call: Call;
  enquiryId: string | null;
  mode: Mode;
  onSelect: (enquiryId: string) => void;
  onChanged: () => Promise<void>;
  missing?: string[];
};

const FOLLOWUP_CATEGORIES = ['book_appointment', 'reschedule_appointment', 'cancel_appointment'];
const INTERPRETER_LANGS = ['en', 'hi', 'bn', 'ta', 'te', 'kn', 'ml', 'mr', 'gu', 'pa', 'od'];

export default function EnquiryDetail({ call, enquiryId, mode, onSelect, onChanged, missing = [] }: Props) {
  const enquiry = call.enquiries.find((e) => e.id === enquiryId) ?? null;
  const sub = enquiry?.submission_payload?.submission_payload;
  const patient: Patient = sub ? sub.patient_details : (call.patient_details ?? call.ai_patient_details ?? {});
  const payload: Payload = sub
    ? { category_details: sub.category_details, additional_questions: sub.additional_questions, unanswered_questions: sub.unanswered_questions, summary: sub.conversation_summary }
    : (enquiry?.final_payload ?? enquiry?.ai_payload ?? {});
  const edited = !!enquiry && (enquiry.is_edited || !!call.patient_details);
  const status = enquiry?.status === 'submitted' ? 'submitted' : enquiry ? (edited ? 'edited' : 'ready') : call.analysis_status === 'failed' ? 'failed' : 'analysing';

  const [tab, setTab] = useState<'overview' | 'conversation'>(enquiry ? 'overview' : 'conversation');
  const [editing, setEditing] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [join, setJoin] = useState<Join | null>(null);
  const router = useRouter();
  const consultation = enquiry?.consultation ?? null;

  // The doctor's note is written in the background after the session: refresh until it is ready.
  useEffect(() => {
    if (consultation?.status !== 'pending') return;
    const t = setInterval(() => { onChanged(); }, 4000);
    return () => clearInterval(t);
  }, [consultation?.status, onChanged]);

  // Start consulting: the interpreter opens with the patient's language from their call; ending it comes back here.
  const consult = () => {
    const lang = (call.language ?? '').split('-')[0];
    const b = INTERPRETER_LANGS.includes(lang) && lang !== 'en' ? lang : 'hi';
    router.push(`/hospital/interpreter?enquiry=${enquiry!.id}&ref=${enquiry!.enquiry_ref}&a=en&b=${b}`);
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      const err = e as ApiError;
      setErrors(err.body?.errors ?? {});
      setNotice({ ok: false, text: err.message });
      toast.error(err.message);
      if (err.body?.errors) setEditing(true);
    } finally {
      setBusy(false);
    }
  };

  const save = (body: object) =>
    run(async () => {
      await api(`/v1/enquiries/${enquiry!.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      setErrors({});
      setEditing(false);
      setNotice({ ok: true, text: 'Saved. The AI original is kept.' });
      toast.success('Successfully edited and saved.');
      await onChanged();
    });

  const submit = () =>
    run(async () => {
      await api(`/v1/enquiries/${enquiry!.id}/submit`, { method: 'POST' });
      setNotice({ ok: true, text: 'Enquiry submitted to the hospital.' });
      toast.success('Successfully submitted to the hospital.');
      await onChanged();
    });

  const retry = () =>
    run(async () => {
      await api(`/v1/calls/${call.id}/retry`, { method: 'POST' });
      toast.info('Retrying call analysis…');
      await onChanged();
    });

  const followUp = (channel: 'phone' | 'browser') =>
    run(async () => {
      const r = await api<{ join?: Join }>('/v1/followups', { method: 'POST', body: JSON.stringify({ enquiry_id: enquiry!.id, channel }) });
      if (r.join) setJoin(r.join);
      else {
        setNotice({ ok: true, text: 'Follow-up call started. Its answers appear below as soon as it ends.' });
        toast.success('Follow-up call started.');
      }
    });

  // The hospital only ever sees submitted enquiries, so it must not get links to drafts from the same call.
  const siblings = call.enquiries.filter((e) => e.id !== enquiryId && (mode !== 'hospital' || e.status === 'submitted'));

  return (
    <div className="mx-auto max-w-4xl p-8">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <h2 className="text-[26px] font-semibold tracking-tight">{patient.full_name || 'Unknown caller'}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {enquiry && <span className="font-mono">{enquiry.enquiry_ref}</span>}
            {enquiry && <span className="font-medium text-foreground">{label(enquiry.category)}</span>}
            {enquiry && <span>{label(enquiry.enquiry_type)}</span>}
            <StatusChip status={status} />
            {call.is_urgent && <UrgentBadge />}
          </div>
        </div>
        {mode === 'staff' && enquiry && enquiry.status !== 'submitted' && !editing && (
          <div className="ml-auto flex gap-2">
            <button onClick={() => { setTab('overview'); setEditing(true); }} className="btn-ghost">Edit</button>
            <button disabled={busy} onClick={submit} className="btn">Submit enquiry</button>
          </div>
        )}
        {mode === 'hospital' && enquiry && (
          <button onClick={consult} disabled={consultation?.status === 'pending'} className="btn ml-auto">
            <Icon name="mic" /> {consultation?.status === 'done' ? 'Consult again' : 'Start consulting'}
          </button>
        )}
        {mode === 'staff' && call.analysis_status === 'failed' && (
          <button disabled={busy} onClick={retry} className="btn ml-auto">Retry analysis</button>
        )}
      </header>

      {mode === 'staff' && enquiry && enquiry.status !== 'submitted' && missing.length > 0 && (
        <p className="mt-4 rounded-2xl border border-warn/25 bg-warn/5 p-4 text-sm text-warn">
          Incomplete. Complete these before submitting: {missing.map((k) => label(k.split('.').pop())).join(', ')}.
        </p>
      )}
      {call.is_transferred && (
        <p className="mt-4 rounded-2xl border border-info/25 bg-info/5 p-4 text-sm text-info">
          Transferred to reception by Veda{call.transfer_reason ? `: ${call.transfer_reason}` : ''}.
        </p>
      )}
      {call.is_urgent && call.red_flag_reason && (
        <p className="mt-4 rounded-2xl border border-destructive/25 bg-destructive/5 p-4 text-sm font-medium text-destructive">Red flag: {call.red_flag_reason}</p>
      )}
      {mode === 'staff' && enquiry && FOLLOWUP_CATEGORIES.includes(enquiry.category) && (
        <FollowupHistory enquiryId={enquiry.id} onCall={followUp} busy={busy} />
      )}
      {join && <div className="mt-4"><RoomCall join={join} onEnd={() => setJoin(null)} className="h-[360px]" /></div>}
      {call.kind === 'callback' && (
        <p className="mt-4 rounded-2xl border border-border bg-muted p-4 text-sm">📞 Missed-call call-back: Veda called this patient back.</p>
      )}
      {notice && <p className={`mt-4 rounded-2xl border p-4 text-sm ${notice.ok ? 'border-ok/25 bg-ok/5 text-ok' : 'border-destructive/25 bg-destructive/5 text-destructive'}`}>{notice.text}</p>}
      {!enquiry && (
        <p className="mt-4 rounded-2xl border border-border bg-white p-4 text-sm text-muted-foreground">
          {call.analysis_status === 'failed'
            ? `Analysis failed after ${call.attempts} attempts${call.analysis_error ? `: ${call.analysis_error}` : ''}.`
            : 'Analysing this call. Enquiries appear here when the post-call analysis finishes.'}
        </p>
      )}
      {consultation && <ConsultationNote c={consultation} />}
      {siblings.length > 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          Same call:{' '}
          {siblings.map((s) => (
            <button key={s.id} onClick={() => onSelect(s.id)} className="mr-3 font-semibold text-primary underline-offset-2 hover:underline">
              {s.enquiry_ref} · {label(s.category)}
            </button>
          ))}
        </p>
      )}

      <nav className="mt-8 flex gap-1 border-b border-border text-sm">
        {(['overview', 'conversation'] as const).map((t) => (
          <button key={t} disabled={!enquiry && t === 'overview'} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2.5 font-medium disabled:opacity-40 ${tab === t ? 'border-forest text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
            {label(t)}
          </button>
        ))}
      </nav>

      {tab === 'overview' && enquiry && (editing ? (
        <EditForm enquiryId={enquiry.id} category={enquiry.category} patient={patient} payload={payload} errors={errors} busy={busy}
          onSave={save} onCancel={() => { setEditing(false); setErrors({}); }} />
      ) : (
        <>
          {call.doctor_brief && (
            <section className="mt-6 rounded-2xl border border-[#cfe9b4] bg-accent/25 p-5">
              <h3 className="text-xs font-bold uppercase tracking-[.12em] text-forest">Doctor’s pre-visit brief</h3>
              <pre className="mt-2 whitespace-pre-wrap font-sans text-sm leading-relaxed">{call.doctor_brief}</pre>
            </section>
          )}
          <Overview category={enquiry.category} patient={patient} payload={payload} />
        </>
      ))}
      {tab === 'conversation' && <Conversation call={call} />}
    </div>
  );
}

function ConsultationNote({ c }: { c: Consultation }) {
  if (c.status === 'pending') {
    return (
      <p className="mt-4 flex items-center gap-3 rounded-2xl border border-[#cfe9b4] bg-accent/25 p-4 text-sm text-forest">
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-forest" />
        Writing the consultation summary from the doctor&apos;s words…
      </p>
    );
  }
  if (c.status === 'failed') {
    return <p className="mt-4 rounded-2xl border border-destructive/25 bg-destructive/5 p-4 text-sm text-destructive">Consultation summary could not be written: {c.error}</p>;
  }
  const rx = c.prescriptions ?? [];
  const bullets = (title: string, items?: string[]) => !!items?.length && (
    <div>
      <h4 className="text-xs font-semibold text-muted-foreground">{title}</h4>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </div>
  );
  return (
    <section className="mt-6 rounded-2xl border border-[#cfe9b4] bg-accent/25 p-5">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-xs font-bold uppercase tracking-[.12em] text-forest">Doctor consultation</h3>
        <span className="text-xs text-muted-foreground">
          {c.created_at && new Date(c.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
          {c.duration ? ` · ${Math.max(1, Math.round(c.duration / 60))} min` : ''} · through the interpreter
        </span>
      </div>
      <p className="mt-2 text-sm leading-relaxed">{c.summary}</p>
      {c.findings && <p className="mt-3 text-sm"><span className="font-semibold">Doctor&apos;s assessment: </span>{c.findings}</p>}
      <div className="mt-4">
        <h4 className="text-xs font-semibold text-muted-foreground">Prescription</h4>
        {rx.length ? (
          <div className="mt-1.5 overflow-x-auto rounded-xl border border-border bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>{['Medicine', 'Dose', 'How often', 'How long', 'Instructions'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody>
                {rx.map((p, i) => (
                  <tr key={i} className="border-t border-border">
                    <td className="px-3 py-2 font-medium">{p.medicine}</td>
                    <td className="px-3 py-2">{p.dose ?? '—'}</td>
                    <td className="px-3 py-2">{p.frequency ?? '—'}</td>
                    <td className="px-3 py-2">{p.duration ?? '—'}</td>
                    <td className="px-3 py-2">{p.instructions ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="mt-1 text-sm text-muted-foreground">No medicines prescribed.</p>}
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {bullets('Patient told', c.complaints)}
        {bullets('Advice', c.advice)}
        {bullets('Tests asked', c.tests)}
        {c.follow_up && <div><h4 className="text-xs font-semibold text-muted-foreground">Follow-up</h4><p className="mt-1 text-sm">{c.follow_up}</p></div>}
      </div>
    </section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="mb-2.5 text-xs font-bold uppercase tracking-[.12em] text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Fields({ data }: { data: [string, unknown][] }) {
  const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v));
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-2xl border border-border bg-white p-5 sm:grid-cols-2">
      {data.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs text-muted-foreground">{label(k)}</dt>
          <dd className="mt-0.5 break-words font-medium">{show(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Overview({ category, patient, payload }: { category: string; patient: Patient; payload: Payload }) {
  const details = payload.category_details ?? {};
  const qa = payload.additional_questions ?? [];
  const unanswered = payload.unanswered_questions ?? [];
  return (
    <>
      <Section title="Patient details">
        <Fields data={[
          ['full_name', patient.full_name], ['date_of_birth', patient.date_of_birth], ['gender', label(patient.gender)],
          ['height', patient.height_cm ? `${patient.height_cm} cm` : null], ['weight', patient.weight_kg ? `${patient.weight_kg} kg` : null],
          ['mobile_number', patient.mobile_number], ['caller_is_patient', patient.is_self ?? true], ['relationship', patient.relationship],
        ]} />
      </Section>
      <Section title={label(category)}>
        <Fields data={(CATEGORY_FIELDS[category] ?? Object.keys(details)).map((k) => [k, details[k]])} />
      </Section>
      <Section title="Questions & answers">
        {qa.length ? (
          <ul className="space-y-2">
            {qa.map((q, i) => (
              <li key={i} className="rounded-2xl border border-border bg-white p-4">
                <p className="font-medium">{q.question}</p>
                <p className="mt-1 text-muted-foreground">{q.answer || 'Not answered on the call'}</p>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">None</p>}
      </Section>
      <Section title="Unanswered questions">
        {unanswered.length ? <ul className="list-disc space-y-1 pl-5">{unanswered.map((u, i) => <li key={i}>{u}</li>)}</ul> : <p className="text-sm text-muted-foreground">None</p>}
      </Section>
      <Section title="Summary">
        <p className="leading-relaxed">{payload.summary || '—'}</p>
      </Section>
    </>
  );
}

function Conversation({ call }: { call: Call }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [english, setEnglish] = useState(false);
  const [nowMs, setNowMs] = useState(-1);
  const lines = call.conversation;
  const current = nowMs < 0 ? -1 : lines.reduce((acc, l, i) => ((l.start_ms ?? Infinity) <= nowMs ? i : acc), -1);
  const hasTranslation = lines.some((l) => l.content_en && l.content_en !== l.content);

  return (
    <div className="mt-6 space-y-4">
      {call.recording_url ? (
        <audio ref={audio} controls src={call.recording_url} className="w-full" onTimeUpdate={(e) => setNowMs(e.currentTarget.currentTime * 1000)} />
      ) : (
        <p className="rounded-2xl border border-border bg-white p-4 text-sm text-muted-foreground">Recording not configured for this call.</p>
      )}
      {hasTranslation && (
        <div className="inline-flex rounded-full bg-muted p-1 text-sm">
          {['Original', 'English'].map((t, i) => (
            <button key={t} onClick={() => setEnglish(i === 1)} className={`rounded-full px-3.5 py-1 font-medium ${english === (i === 1) ? 'bg-white shadow-sm' : 'text-muted-foreground'}`}>{t}</button>
          ))}
        </div>
      )}
      <ol className="space-y-2">
        {lines.map((l, i) => (
          <li key={l.seq}>
            <button
              onClick={() => { if (audio.current && l.start_ms !== null) { audio.current.currentTime = l.start_ms / 1000; audio.current.play(); } }}
              className={`block max-w-[80%] rounded-2xl border p-3.5 text-left transition-colors ${i === current ? 'border-[#a9dc78] bg-accent/40' : l.role === 'user' ? 'ml-auto border-border bg-white' : 'border-transparent bg-muted'}`}
            >
              <span className={`text-[11px] font-bold uppercase tracking-wider ${l.role === 'user' ? 'text-info' : 'text-primary'}`}>{l.role === 'user' ? 'Caller' : 'Veda'}</span>
              <p className="mt-1">{english ? l.content_en || l.content : l.content}</p>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
