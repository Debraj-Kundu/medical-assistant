'use client';

import { useRef, useState } from 'react';
import { api, ApiError, Call, FieldErrors, label, Patient, Payload } from '@/lib/api';
import { CATEGORY_FIELDS } from '@/lib/fields';
import EditForm from './EditForm';
import { Mode, StatusChip, UrgentBadge } from './Inbox';

type Props = {
  call: Call;
  enquiryId: string | null;
  mode: Mode;
  onSelect: (enquiryId: string) => void;
  onChanged: () => Promise<void>;
  missing?: string[];
};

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

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      const err = e as ApiError;
      setErrors(err.body?.errors ?? {});
      setNotice({ ok: false, text: err.message });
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
      await onChanged();
    });

  const submit = () =>
    run(async () => {
      await api(`/v1/enquiries/${enquiry!.id}/submit`, { method: 'POST' });
      setNotice({ ok: true, text: 'Enquiry submitted to the hospital.' });
      await onChanged();
    });

  const retry = () =>
    run(async () => {
      await api(`/v1/calls/${call.id}/retry`, { method: 'POST' });
      await onChanged();
    });

  const siblings = call.enquiries.filter((e) => e.id !== enquiryId);

  return (
    <div className="mx-auto max-w-4xl p-6">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">{patient.full_name || 'Unknown caller'}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {enquiry && <span className="font-mono">{enquiry.enquiry_ref}</span>}
            {enquiry && <span className="rounded bg-muted px-1.5 py-0.5 text-foreground">{label(enquiry.category)}</span>}
            {enquiry && <span>{label(enquiry.enquiry_type)}</span>}
            <StatusChip status={status} />
            {call.is_urgent && <UrgentBadge />}
          </div>
        </div>
        {mode === 'staff' && enquiry && enquiry.status !== 'submitted' && !editing && (
          <div className="ml-auto flex gap-2">
            <button onClick={() => { setTab('overview'); setEditing(true); }} className="rounded-md border border-border px-4 py-2 text-sm hover:border-primary">Edit</button>
            <button disabled={busy} onClick={submit} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">Submit enquiry</button>
          </div>
        )}
        {mode === 'staff' && call.analysis_status === 'failed' && (
          <button disabled={busy} onClick={retry} className="ml-auto rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">Retry analysis</button>
        )}
      </header>

      {mode === 'staff' && enquiry && enquiry.status !== 'submitted' && missing.length > 0 && (
        <p className="mt-4 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm text-amber-700">
          Incomplete. Complete these before submitting: {missing.map((k) => label(k.split('.').pop())).join(', ')}.
        </p>
      )}
      {call.is_transferred && (
        <p className="mt-4 rounded-md border border-sky-600/50 bg-sky-600/10 p-3 text-sm text-sky-700">
          Transferred to reception by Veda{call.transfer_reason ? `: ${call.transfer_reason}` : ''}.
        </p>
      )}
      {call.is_urgent && call.red_flag_reason && (
        <p className="mt-4 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">Red flag: {call.red_flag_reason}</p>
      )}
      {notice && <p className={`mt-4 rounded-md border p-3 text-sm ${notice.ok ? 'border-primary/50 text-primary' : 'border-destructive/50 text-destructive'}`}>{notice.text}</p>}
      {!enquiry && (
        <p className="mt-4 rounded-md border border-border p-3 text-sm text-muted-foreground">
          {call.analysis_status === 'failed'
            ? `Analysis failed after ${call.attempts} attempts${call.analysis_error ? `: ${call.analysis_error}` : ''}.`
            : 'Analysing this call. Enquiries appear here when the post-call analysis finishes.'}
        </p>
      )}
      {siblings.length > 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          Same call:{' '}
          {siblings.map((s) => (
            <button key={s.id} onClick={() => onSelect(s.id)} className="mr-3 text-primary underline-offset-2 hover:underline">
              {s.enquiry_ref} · {label(s.category)}
            </button>
          ))}
        </p>
      )}

      <nav className="mt-6 flex gap-1 border-b border-border text-sm">
        {(['overview', 'conversation'] as const).map((t) => (
          <button key={t} disabled={!enquiry && t === 'overview'} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2 disabled:opacity-40 ${tab === t ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
            {label(t)}
          </button>
        ))}
      </nav>

      {tab === 'overview' && enquiry && (editing ? (
        <EditForm category={enquiry.category} patient={patient} payload={payload} errors={errors} busy={busy}
          onSave={save} onCancel={() => { setEditing(false); setErrors({}); }} />
      ) : (
        <Overview category={enquiry.category} patient={patient} payload={payload} />
      ))}
      {tab === 'conversation' && <Conversation call={call} />}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Fields({ data }: { data: [string, unknown][] }) {
  const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v));
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-2">
      {data.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs text-muted-foreground">{label(k)}</dt>
          <dd className="mt-0.5 break-words">{show(v)}</dd>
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
              <li key={i} className="rounded-lg border border-border bg-card p-3">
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
        <p className="rounded-md border border-border p-3 text-sm text-muted-foreground">Recording not configured for this call.</p>
      )}
      {hasTranslation && (
        <div className="inline-flex rounded-md border border-border p-0.5 text-sm">
          {['Original', 'English'].map((t, i) => (
            <button key={t} onClick={() => setEnglish(i === 1)} className={`rounded px-3 py-1 ${english === (i === 1) ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>{t}</button>
          ))}
        </div>
      )}
      <ol className="space-y-2">
        {lines.map((l, i) => (
          <li key={l.seq}>
            <button
              onClick={() => { if (audio.current && l.start_ms !== null) { audio.current.currentTime = l.start_ms / 1000; audio.current.play(); } }}
              className={`w-full rounded-lg border p-3 text-left ${i === current ? 'border-primary bg-primary/10' : 'border-border bg-card'} ${l.role === 'user' ? 'ml-auto' : ''}`}
            >
              <span className={`text-xs font-semibold ${l.role === 'user' ? 'text-sky-600' : 'text-primary'}`}>{l.role === 'user' ? 'Caller' : 'Veda'}</span>
              <p className="mt-1">{english ? l.content_en || l.content : l.content}</p>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
