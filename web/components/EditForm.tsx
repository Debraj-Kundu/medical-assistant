'use client';

import { useState } from 'react';
import { FieldErrors, label, Patient, Payload } from '@/lib/api';
import { CATEGORY_FIELDS, CHOICES, fieldKind, futureDate, GENDERS, maxLen, STATES, todayIst } from '@/lib/fields';
import Dictate from './Dictate';

type Props = {
  enquiryId: string;
  category: string;
  patient: Patient;
  payload: Payload;
  errors: FieldErrors;
  busy: boolean;
  onSave: (body: object) => void;
  onCancel: () => void;
};

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

function Field({ name, error, children, hot }: { name: string; error?: string; children: React.ReactNode; hot?: boolean }) {
  return (
    <label className={`block rounded-md text-sm transition-colors ${hot ? 'bg-accent/40 ring-2 ring-[#a9dc78] ring-offset-2' : ''}`}>
      <span className="text-xs text-muted-foreground">{label(name)}</span>
      <div className="mt-1">{children}</div>
      {error && <span className="mt-1 block text-xs text-destructive">{error}</span>}
    </label>
  );
}

export default function EditForm({ enquiryId, category, patient, payload, errors, busy, onSave, onCancel }: Props) {
  const [p, setP] = useState({
    full_name: str(patient.full_name),
    date_of_birth: str(patient.date_of_birth),
    gender: str(patient.gender),
    height_cm: str(patient.height_cm),
    weight_kg: str(patient.weight_kg),
    mobile_number: str(patient.mobile_number),
    is_self: patient.is_self !== false,
    relationship: str(patient.relationship),
  });
  const fields = CATEGORY_FIELDS[category] ?? [];
  const [d, setD] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((k) => {
      const v = payload.category_details?.[k];
      return [k, Array.isArray(v) ? v.join('\n') : str(v)];
    })),
  );
  const [qa, setQa] = useState((payload.additional_questions ?? []).map((q) => ({ question: str(q.question), answer: str(q.answer) })));
  const [unanswered, setUnanswered] = useState((payload.unanswered_questions ?? []).join('\n'));
  const [summary, setSummary] = useState(str(payload.summary));

  const [hot, setHot] = useState<Set<string>>(new Set());

  const applyPatch = (patch: Record<string, unknown>) => {
    const np = { ...p };
    const nd = { ...d };
    for (const [key, v] of Object.entries(patch)) {
      const [group, field] = key.split('.');
      if (group === 'patient_details' && field in np) {
        (np as Record<string, unknown>)[field] = field === 'is_self' ? v !== false && v !== 'false' : str(v);
      } else if (group === 'category_details' && field in nd) {
        nd[field] = Array.isArray(v) ? v.join('\n') : str(v);
      } else if (key === 'summary') setSummary(str(v));
    }
    setP(np);
    setD(nd);
    setHot(new Set(Object.keys(patch)));
  };

  const today = todayIst();
  const err = (k: string) => errors[k];

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      patient_details: { ...p, relationship: p.is_self ? null : p.relationship },
      category_details: Object.fromEntries(fields.map((k) => [k, fieldKind(k) === 'list' ? d[k].split('\n').map((s) => s.trim()).filter(Boolean) : d[k]])),
      additional_questions: qa,
      unanswered_questions: unanswered.split('\n').map((s) => s.trim()).filter(Boolean),
      summary,
    });
  };

  const input = (k: string) => {
    const kind = fieldKind(k);
    const value = d[k];
    const on = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setD({ ...d, [k]: e.target.value });
    if (kind === 'state') return (
      <select value={value} onChange={on}>
        <option value="">—</option>
        {STATES.map((s) => <option key={s}>{s}</option>)}
      </select>
    );
    if (kind === 'choice') return (
      <select value={value} onChange={on}>
        <option value="">Not given</option>
        {CHOICES[k].map((c) => <option key={c} value={c}>{label(c)}</option>)}
      </select>
    );
    if (kind === 'date') return <input type="date" value={value} onChange={on} min={futureDate(k) ? today : undefined} />;
    if (kind === 'time') return <input type="time" value={value} onChange={on} min={k.startsWith('existing') ? undefined : '09:00'} max={k.startsWith('existing') ? undefined : '21:00'} />;
    if (kind === 'list') return <textarea rows={3} value={value} onChange={on} placeholder="One per line" />;
    if (kind === 'long') return <textarea rows={2} value={value} onChange={on} maxLength={maxLen(k)} />;
    return <input value={value} onChange={on} maxLength={maxLen(k)} />;
  };

  return (
    <form onSubmit={save} className="mt-6 space-y-6">
      <Dictate enquiryId={enquiryId} current={{ ...p, ...d, summary }} onPatch={applyPatch} />
      <fieldset className="grid grid-cols-1 gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-2">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Patient details (shared by every enquiry from this call)</legend>
        <Field name="full_name" error={err('patient_details.full_name')} hot={hot.has('patient_details.full_name')}>
          <input value={p.full_name} onChange={(e) => setP({ ...p, full_name: e.target.value })} minLength={2} maxLength={100} />
        </Field>
        <Field name="date_of_birth" error={err('patient_details.date_of_birth')} hot={hot.has('patient_details.date_of_birth')}>
          <input type="date" value={p.date_of_birth} max={today} onChange={(e) => setP({ ...p, date_of_birth: e.target.value })} />
        </Field>
        <Field name="gender" error={err('patient_details.gender')} hot={hot.has('patient_details.gender')}>
          <select value={p.gender} onChange={(e) => setP({ ...p, gender: e.target.value })}>
            <option value="">—</option>
            {GENDERS.map((g) => <option key={g} value={g}>{label(g)}</option>)}
          </select>
        </Field>
        <Field name="height_(cm)" error={err('patient_details.height_cm')} hot={hot.has('patient_details.height_cm')}>
          <input type="number" inputMode="decimal" min={30} max={250} step="any" value={p.height_cm} onChange={(e) => setP({ ...p, height_cm: e.target.value })} />
        </Field>
        <Field name="weight_(kg)" error={err('patient_details.weight_kg')} hot={hot.has('patient_details.weight_kg')}>
          <input type="number" inputMode="decimal" min={1} max={300} step="any" value={p.weight_kg} onChange={(e) => setP({ ...p, weight_kg: e.target.value })} />
        </Field>
        <Field name="mobile_number" error={err('patient_details.mobile_number')} hot={hot.has('patient_details.mobile_number')}>
          <input inputMode="numeric" value={p.mobile_number} maxLength={16} pattern="[+0-9 \-]{10,16}" title="10-digit Indian mobile number"
            onChange={(e) => setP({ ...p, mobile_number: e.target.value })} />
        </Field>
        <Field name="caller_is_patient" error={err('patient_details.is_self')} hot={hot.has('patient_details.is_self')}>
          <select value={p.is_self ? 'yes' : 'no'} onChange={(e) => setP({ ...p, is_self: e.target.value === 'yes' })}>
            <option value="yes">Yes</option>
            <option value="no">No, calling for someone else</option>
          </select>
        </Field>
        {!p.is_self && (
          <Field name="relationship" error={err('patient_details.relationship')} hot={hot.has('patient_details.relationship')}>
            <input value={p.relationship} required minLength={2} maxLength={50} onChange={(e) => setP({ ...p, relationship: e.target.value })} />
          </Field>
        )}
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-2">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label(category)}</legend>
        {fields.map((k) => (
          <Field key={k} name={k} error={err(`category_details.${k}`)} hot={hot.has(`category_details.${k}`)}>{input(k)}</Field>
        ))}
      </fieldset>

      <fieldset className="space-y-3 rounded-lg border border-border bg-card p-4">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Questions & answers</legend>
        {qa.map((q, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
            <Field name="question" error={err(`additional_questions.${i}.question`)}>
              <textarea rows={2} maxLength={1000} value={q.question} onChange={(e) => setQa(qa.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)))} />
            </Field>
            <Field name="answer" error={err(`additional_questions.${i}.answer`)}>
              <textarea rows={2} maxLength={1000} value={q.answer} onChange={(e) => setQa(qa.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))} />
            </Field>
            <button type="button" onClick={() => setQa(qa.filter((_, j) => j !== i))} className="mt-6 text-sm text-muted-foreground hover:text-destructive" aria-label="Remove question">✕</button>
          </div>
        ))}
        {err('additional_questions') && <p className="text-xs text-destructive">{err('additional_questions')}</p>}
        {qa.length < 30 && (
          <button type="button" onClick={() => setQa([...qa, { question: '', answer: '' }])} className="text-sm text-primary">+ Add question</button>
        )}
      </fieldset>

      <Field name="unanswered_questions (one per line)" error={err('unanswered_questions')}>
        <textarea rows={3} value={unanswered} onChange={(e) => setUnanswered(e.target.value)} />
      </Field>
      <Field name="summary" error={err('summary')}>
        <textarea rows={4} maxLength={2000} value={summary} onChange={(e) => setSummary(e.target.value)} />
      </Field>

      <div className="flex gap-2">
        <button disabled={busy} className="btn">Save changes</button>
        <button type="button" onClick={onCancel} className="btn-ghost">Cancel</button>
      </div>
    </form>
  );
}
