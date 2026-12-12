'use client';

import { useCallback, useEffect, useState } from 'react';
import RoomCall from '@/components/RoomCall';
import { api, Followup, Join, label, timeAgo } from '@/lib/api';
import { Card, Empty, Icon, PageHeader, Pill, Stat, Tone } from '@/components/ui';

const STATUS: Record<string, Tone> = { scheduled: 'neutral', calling: 'lime', completed: 'ok', call_later: 'warn', no_answer: 'danger', failed: 'danger' };
const OUTCOME: Record<string, Tone> = { recovering: 'ok', not_improving: 'danger', emergency: 'danger', wrong_person: 'neutral', call_later: 'warn', incomplete: 'warn' };

export default function Followups() {
  const [rows, setRows] = useState<Followup[]>([]);
  const [form, setForm] = useState({ patient_name: '', phone: '', reason: '' });
  const [join, setJoin] = useState<Join | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Followup[]>('/v1/followups').then((r) => setRows(r.filter((f) => f.kind !== 'notice'))).catch(() => {}), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [load]);

  const start = async (channel: 'phone' | 'browser') => {
    setNotice(null);
    setBusy(true);
    try {
      const r = await api<{ join?: Join }>('/v1/followups', { method: 'POST', body: JSON.stringify({ ...form, channel }) });
      if (r.join) setJoin(r.join);
      else setNotice({ ok: true, text: `Veda is calling ${form.patient_name || 'the patient'} now.` });
      load();
    } catch (e) {
      setNotice({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const by = (pred: (f: Followup) => boolean) => rows.filter(pred).length;
  const attention = rows.filter((f) => f.needs_attention);
  const rest = rows.filter((f) => !f.needs_attention);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1280px] p-8">
        <PageHeader eyebrow="Front desk" title="Follow-up calls"
          description="Veda phones patients after their visit: how they feel, whether they take their medicines, and any warning signs. Anyone worse, or not answering after 3 tries, is flagged for the team." />

        <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Need attention" value={attention.length} hint="worse or not reached" tone={attention.length ? 'danger' : undefined} />
          <Stat label="Recovering" value={by((f) => f.outcome === 'recovering')} hint="no action needed" tone="lime" />
          <Stat label="In progress" value={by((f) => f.status === 'calling' || f.status === 'scheduled')} hint="calling or queued" />
          <Stat label="Completed" value={by((f) => f.status === 'completed')} hint={`${rows.length} in total`} />
        </div>

        <div className="mt-6 grid gap-5 lg:grid-cols-[1fr_400px]">
          <Card title="New follow-up" action={<span className="text-xs text-muted-foreground">Or use “Follow-up call” on any submitted enquiry</span>}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="text-xs font-medium text-muted-foreground">Patient name</span>
                <input className="mt-1" placeholder="e.g. Priya Nair" value={form.patient_name} onChange={(e) => setForm({ ...form, patient_name: e.target.value })} maxLength={100} />
              </label>
              <label className="text-sm">
                <span className="text-xs font-medium text-muted-foreground">Mobile number</span>
                <input className="mt-1" placeholder="+91 …" inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={16} />
              </label>
              <label className="text-sm sm:col-span-2">
                <span className="text-xs font-medium text-muted-foreground">The visit was for</span>
                <input className="mt-1" placeholder="e.g. knee pain, Orthopaedics" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} maxLength={300} />
              </label>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <button disabled={busy} onClick={() => start('phone')} className="btn"><Icon name="phone" /> Call the patient</button>
              <button disabled={busy} onClick={() => start('browser')} className="btn-ghost"><Icon name="mic" /> Test in browser</button>
              <span className="text-xs text-muted-foreground">In the browser test, you play the patient.</span>
            </div>
            {notice && <p className={`mt-4 rounded-xl p-3 text-sm ${notice.ok ? 'bg-ok/5 text-ok' : 'bg-destructive/5 text-destructive'}`}>{notice.text}</p>}
          </Card>
          {join ? <RoomCall join={join} onEnd={() => { setJoin(null); setTimeout(load, 1500); }} className="h-[400px]" /> : (
            <div className="rounded-2xl bg-forest p-6 text-white">
              <p className="text-xs font-semibold uppercase tracking-[.14em] text-accent/80">What Veda asks</p>
              <ol className="mt-4 space-y-3 text-[15px]">
                {['How are you feeling since the visit?', 'Are you taking the medicines as told?', 'Any new problem: fever, pain, bleeding?', 'Would you like the doctor to call you?'].map((q, i) => (
                  <li key={q} className="flex gap-3"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent text-xs font-bold text-forest">{i + 1}</span>{q}</li>
                ))}
              </ol>
              <p className="mt-5 text-sm text-white/55">Veda never gives medical advice on these calls.</p>
            </div>
          )}
        </div>

        {attention.length > 0 && (
          <>
            <h2 className="mt-10 flex items-center gap-2 text-lg font-semibold"><Icon name="alert" className="h-5 w-5 text-destructive" /> Needs attention</h2>
            <div className="mt-4 grid gap-3 md:grid-cols-2">{attention.map((f) => <FollowupCard key={f.id} f={f} />)}</div>
          </>
        )}
        <h2 className="mt-10 text-lg font-semibold">All follow-ups</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {rest.map((f) => <FollowupCard key={f.id} f={f} />)}
        </div>
        {!rows.length && <Empty icon={<Icon name="phone" />} title="No follow-ups yet">Start one above, or from a submitted enquiry.</Empty>}
      </div>
    </div>
  );
}

function FollowupCard({ f }: { f: Followup }) {
  const name = f.patient_name || 'Unknown';
  return (
    <div className={`rounded-2xl border bg-white p-5 ${f.needs_attention ? 'border-destructive/30 ring-4 ring-destructive/5' : 'border-border'}`}>
      <div className="flex items-start gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-bold ${f.needs_attention ? 'bg-destructive text-white' : 'bg-accent/60 text-forest'}`}>
          {name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{name}</p>
          <p className="text-xs text-muted-foreground">{f.channel === 'browser' ? 'Browser test' : `Mobile ••••••${f.phone.slice(-4)}`} · {timeAgo(f.created_at)}{f.attempts > 1 ? ` · try ${f.attempts}` : ''}</p>
        </div>
        <Pill tone={STATUS[f.status] ?? 'neutral'} dot={f.status === 'calling'}>{label(f.status)}</Pill>
      </div>
      <p className="mt-3 text-sm"><span className="text-muted-foreground">Visit: </span>{f.reason}</p>
      {(f.outcome || f.outcome_summary) && (
        <div className="mt-3 rounded-xl bg-muted/70 p-3">
          {f.outcome && <Pill tone={OUTCOME[f.outcome] ?? 'neutral'}>{label(f.outcome)}</Pill>}
          {f.outcome_summary && <p className="mt-2 text-sm leading-relaxed">{f.outcome_summary}</p>}
        </div>
      )}
    </div>
  );
}
