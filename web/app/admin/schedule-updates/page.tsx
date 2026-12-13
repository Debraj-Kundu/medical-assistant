'use client';

import PatientLink from '@/components/PatientLink';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOutreachFilters } from '@/components/OutreachFilters';
import RoomCall from '@/components/RoomCall';
import { api, Followup, Join, timeAgo } from '@/lib/api';
import { Card, CardSkeleton, Empty, Icon, PageHeader, Pill, Stat, Tone } from '@/components/ui';
import { toast } from '@/components/Toast';

type Kind = 'late' | 'absent' | 'moved';
type Patient = { name: string; phone: string; enquiry_id?: string };

const KINDS: { id: Kind; label: string; hint: string }[] = [
  { id: 'late', label: 'Running late', hint: 'Starts later than booked' },
  { id: 'absent', label: 'Not available today', hint: 'Off for the day' },
  { id: 'moved', label: 'Timing changed', hint: 'Same day, new time' },
];
const OUTCOME: Record<string, { text: string; tone: Tone }> = {
  will_come: { text: 'Will come', tone: 'ok' },
  reschedule: { text: 'Wants new date', tone: 'warn' },
  cancel: { text: 'Cancelled', tone: 'neutral' },
  wrong_person: { text: 'Wrong number', tone: 'neutral' },
  call_later: { text: 'Call later', tone: 'warn' },
  emergency: { text: 'Emergency', tone: 'danger' },
  incomplete: { text: 'Call cut short', tone: 'warn' },
};
const STATUS: Record<string, { text: string; tone: Tone }> = {
  scheduled: { text: 'Waiting', tone: 'neutral' },
  calling: { text: 'Calling…', tone: 'lime' },
  no_answer: { text: 'No answer', tone: 'danger' },
  failed: { text: 'Failed', tone: 'danger' },
};

function preview(k: Kind, doctor: string, dept: string, late: number, time: string) {
  const who = doctor ? (dept ? `${doctor} (${dept})` : doctor) : 'The doctor';
  if (k === 'late') return `${who} is running about ${late} minutes late today${time ? `; please come by ${time}` : ''}. Will you be able to come at the new time, or would you like to move the appointment?`;
  if (k === 'absent') return `${who} is not available today, so today's appointment will not happen. Would you like to move to another day, or see another doctor?`;
  return `${who}'s timing today has moved to ${time || '…'}. Will you be able to come at the new time, or would you like to move the appointment?`;
}

export default function ScheduleUpdates() {
  const [all, setAll] = useState<Followup[]>([]);
  const [loading, setLoading] = useState(true);
  const { shown: rows, bar: filterBar, filtered } = useOutreachFilters(all, { notice: true });
  const [kind, setKind] = useState<Kind>('late');
  const [doctor, setDoctor] = useState('');
  const [dept, setDept] = useState('');
  const [late, setLate] = useState(45);
  const [time, setTime] = useState('');
  const [note, setNote] = useState('');
  const [patients, setPatients] = useState<Patient[]>([{ name: '', phone: '' }]);
  const [join, setJoin] = useState<Join | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Followup[]>('/v1/followups').then((r) => setAll(r.filter((f) => f.kind === 'notice' && !f.notice?.campaign))).catch(() => {}).finally(() => setLoading(false)), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [load]);

  const findBooked = async () => {
    setMsg(null);
    const found = await api<{ name: string | null; phone: string; enquiry_id: string }[]>(`/v1/followups/opd-patients?doctor=${encodeURIComponent(doctor || dept)}`).catch(() => []);
    if (!found.length) return setMsg({ ok: false, text: `No booked patients found for “${doctor || dept}”. Add them below.` });
    const have = new Set(patients.map((p) => p.phone));
    setPatients([...patients.filter((p) => p.phone || p.name), ...found.filter((f) => !have.has(f.phone)).map((f) => ({ name: f.name ?? '', phone: f.phone, enquiry_id: f.enquiry_id }))]);
    setMsg({ ok: true, text: `Found ${found.length} booked patient${found.length > 1 ? 's' : ''}.` });
  };

  const valid = patients.filter((p) => p.phone.replace(/\D/g, '').length >= 10);
  const send = async (channel: 'phone' | 'browser') => {
    setMsg(null);
    setBusy(true);
    try {
      const list = channel === 'browser' ? [patients[0] ?? { name: '', phone: '' }] : valid;
      const r = await api<{ count: number; join?: Join }>('/v1/followups/notify', {
        method: 'POST',
        body: JSON.stringify({ type: kind, doctor, department: dept, delay_minutes: late, new_time: time, note, patients: list, channel }),
      });
      if (r.join) setJoin(r.join);
      else {
        const text = `Veda is calling ${r.count} patient${r.count > 1 ? 's' : ''} now.`;
        setMsg({ ok: true, text });
        toast.success(text);
      }
      load();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const batches = useMemo(() => {
    const m = new Map<string, Followup[]>();
    for (const f of rows) {
      const k = f.batch_id ?? f.id;
      m.set(k, [...(m.get(k) ?? []), f]);
    }
    return [...m.values()];
  }, [rows]);

  const count = (pred: (f: Followup) => boolean) => rows.filter(pred).length;
  const reached = count((f) => !!f.outcome && f.outcome !== 'wrong_person');
  const field = 'w-full rounded-xl border border-input bg-white px-3.5 py-2.5 text-[15px] outline-none focus:border-primary focus:ring-2 focus:ring-accent';

  return (
    <div className="h-full overflow-y-auto">
    <div className="space-y-6 p-6">
      <PageHeader
        eyebrow="Front desk"
        title="Schedule updates"
        description="Doctor running late, not available, or timing changed? Veda calls every booked patient in their own language, before they leave home, and notes who will come, who wants a new date and who cancels."
      />
      {filterBar}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat loading={loading} label="Patients told" value={reached} hint="heard the update" tone="forest" />
        <Stat loading={loading} label="Saved a wasted trip" value={count((f) => f.outcome === 'reschedule' || f.outcome === 'cancel')} hint="moved or cancelled" tone="lime" />
        <Stat loading={loading} label="Need a new date" value={count((f) => f.outcome === 'reschedule')} hint="front desk to confirm" />
        <Stat loading={loading} label="Not reached" value={count((f) => f.status === 'no_answer' || f.status === 'failed')} hint="after 3 tries" tone="danger" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <Card title="New schedule update">
          <div className="space-y-5">
            <div>
              <p className="mb-2 text-sm font-medium">What changed?</p>
              <div className="grid gap-2 sm:grid-cols-3">
                {KINDS.map((k) => (
                  <button key={k.id} onClick={() => setKind(k.id)}
                    className={`rounded-xl border px-3.5 py-3 text-left transition ${kind === k.id ? 'border-forest bg-forest text-white' : 'border-border bg-white hover:border-primary'}`}>
                    <span className="block text-sm font-semibold">{k.label}</span>
                    <span className={`block text-xs ${kind === k.id ? 'text-white/65' : 'text-muted-foreground'}`}>{k.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">Doctor or service<input className={`${field} mt-1.5`} value={doctor} onChange={(e) => setDoctor(e.target.value)} placeholder="Dr. Mehta, MRI scan, blood test lab" /></label>
              <label className="text-sm font-medium">Department (optional)<input className={`${field} mt-1.5`} value={dept} onChange={(e) => setDept(e.target.value)} placeholder="Orthopaedics" /></label>
            </div>

            {kind === 'late' && (
              <div>
                <p className="mb-2 text-sm font-medium">How late?</p>
                <div className="flex flex-wrap gap-2">
                  {[15, 30, 45, 60, 90, 120].map((n) => (
                    <button key={n} onClick={() => setLate(n)}
                      className={`rounded-full border px-3.5 py-1.5 text-sm font-medium ${late === n ? 'border-forest bg-forest text-white' : 'border-border hover:border-primary'}`}>
                      {n < 60 ? `${n} min` : `${n / 60} hr${n > 60 ? 's' : ''}`}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {kind !== 'absent' && (
              <label className="block text-sm font-medium">{kind === 'moved' ? 'New time' : 'Ask patients to come by (optional)'}
                <input className={`${field} mt-1.5`} value={time} onChange={(e) => setTime(e.target.value)} placeholder="11:30 AM" />
              </label>
            )}
            <label className="block text-sm font-medium">Note for patients (optional)
              <input className={`${field} mt-1.5`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reports can still be collected at the counter." />
            </label>

            <div>
              <div className="mb-2 flex items-center gap-3">
                <p className="text-sm font-medium">Patients to call <span className="text-muted-foreground">({valid.length})</span></p>
                <button onClick={findBooked} disabled={!doctor && !dept} className="btn-ghost btn-sm ml-auto">
                  <Icon name="user" className="h-4 w-4" /> Find booked patients
                </button>
              </div>
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {patients.map((p, i) => (
                  <div key={i} className="flex gap-2">
                    <input className={field} value={p.name} placeholder="Name" aria-label="Patient name"
                      onChange={(e) => setPatients(patients.map((q, j) => (j === i ? { ...q, name: e.target.value } : q)))} />
                    <input className={field} value={p.phone} placeholder="Mobile" inputMode="tel" aria-label="Mobile number"
                      onChange={(e) => setPatients(patients.map((q, j) => (j === i ? { ...q, phone: e.target.value } : q)))} />
                    <button aria-label="Remove patient" onClick={() => setPatients(patients.length > 1 ? patients.filter((_, j) => j !== i) : [{ name: '', phone: '' }])}
                      className="grid w-11 shrink-0 place-items-center rounded-xl border border-border text-muted-foreground hover:text-destructive">×</button>
                  </div>
                ))}
              </div>
              <button onClick={() => setPatients([...patients, { name: '', phone: '' }])} className="mt-2 text-sm font-semibold text-primary hover:underline">+ Add patient</button>
            </div>

            {msg && <p className={`rounded-xl px-3.5 py-2.5 text-sm ${msg.ok ? 'bg-accent/40 text-forest' : 'bg-destructive/10 text-[#a8201a]'}`}>{msg.text}</p>}

            <div className="flex flex-wrap gap-2 border-t border-border pt-5">
              <button className="btn" disabled={busy || !doctor || !valid.length || (kind === 'moved' && !time)} onClick={() => send('phone')}>
                <Icon name="phone" className="h-4 w-4" /> Call {valid.length || ''} patient{valid.length === 1 ? '' : 's'}
              </button>
              <button className="btn-ghost" disabled={busy || !doctor || (kind === 'moved' && !time)} onClick={() => send('browser')}>
                <Icon name="mic" className="h-4 w-4" /> Test in browser
              </button>
            </div>
          </div>
        </Card>

        <div className="space-y-4">
          {join ? (
            <RoomCall join={join} onEnd={() => { setJoin(null); setTimeout(load, 1500); }} className="h-[460px]" />
          ) : (
            <div className="rounded-2xl bg-forest p-6 text-white">
              <p className="text-xs font-semibold uppercase tracking-[.14em] text-accent">What Veda will say</p>
              <p className="mt-4 text-lg leading-relaxed">
                “Namaste! This is Veda from the hospital, with an update about your appointment today. {preview(kind, doctor, dept, late, time)}”
              </p>
              {note && <p className="mt-3 text-white/70">{note}</p>}
              <ul className="mt-6 space-y-2 border-t border-white/10 pt-5 text-sm text-white/75">
                <li className="flex gap-2"><Icon name="globe" className="h-4 w-4 shrink-0 text-accent" /> Switches to Hindi, Tamil, Bengali and more when the patient replies</li>
                <li className="flex gap-2"><Icon name="clock" className="h-4 w-4 shrink-0 text-accent" /> Tries 3 times if nobody picks up</li>
                <li className="flex gap-2"><Icon name="alert" className="h-4 w-4 shrink-0 text-accent" /> If the patient is unwell, gives the 108 / 112 emergency advice</li>
              </ul>
            </div>
          )}
        </div>
      </div>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold">Sent updates</h2>
        {loading ? (
          <div className="space-y-3">
            {[0, 1].map((i) => <CardSkeleton key={i} lines={3} />)}
          </div>
        ) : (
          <>
            {!batches.length && filtered && all.length > 0 && <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No calls match these filters.</p>}
            {!batches.length && !(filtered && all.length > 0) && <Empty icon={<Icon name="clock" className="h-5 w-5" />} title="No schedule updates yet">When a doctor or service is late or away, send one update and Veda calls every patient.</Empty>}
        {batches.map((b) => {
          const n = b[0].notice;
          const done = b.filter((f) => f.outcome).length;
          return (
            <Card key={b[0].batch_id ?? b[0].id} pad={false}
              title={<span className="flex flex-wrap items-center gap-2">{n?.doctor ?? 'Schedule update'}{n?.department ? <span className="font-normal text-muted-foreground">· {n.department}</span> : null}
                <Pill tone={n?.type === 'absent' ? 'danger' : 'warn'}>{n?.type === 'late' ? `${n.delay_minutes} min late` : n?.type === 'absent' ? 'Not coming' : `Moved to ${n?.new_time}`}</Pill></span>}
              action={<span className="text-xs text-muted-foreground">{done} of {b.length} done · {timeAgo(b[0].created_at)}</span>}>
              <div className="h-1.5 bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${(done / b.length) * 100}%` }} /></div>
              <ul className="divide-y divide-border">
                {b.map((f) => {
                  const st = f.outcome ? OUTCOME[f.outcome] ?? { text: f.outcome, tone: 'neutral' as Tone } : STATUS[f.status] ?? { text: f.status, tone: 'neutral' as Tone };
                  return (
                    <li key={f.id} className="flex items-start gap-3 px-5 py-3.5">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/60 text-xs font-bold text-forest">
                        {(f.patient_name || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold"><PatientLink enquiryId={f.enquiry_id}>{f.patient_name || 'Patient'}</PatientLink> <span className="font-normal text-muted-foreground">· {f.channel === 'browser' ? 'browser test' : f.phone}</span></p>
                        {f.outcome_summary && <p className="mt-0.5 text-sm text-muted-foreground">{f.outcome_summary}</p>}
                      </div>
                      {f.needs_attention && <Pill tone="warn">Front desk</Pill>}
                      <Pill tone={st.tone} dot={f.status === 'calling'}>{st.text}</Pill>
                    </li>
                  );
                })}
              </ul>
            </Card>
          );
        })}
          </>
        )}
      </section>
    </div>
    </div>
  );
}
