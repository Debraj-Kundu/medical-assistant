'use client';

import PatientLink from '@/components/PatientLink';
import { useCallback, useEffect, useState } from 'react';
import { useOutreachFilters } from '@/components/OutreachFilters';
import RoomCall from '@/components/RoomCall';
import { api, Followup, Join, label, timeAgo } from '@/lib/api';
import { Card, CardSkeleton, Empty, Icon, ListSkeleton, PageHeader, Pill, Stat, Tone } from '@/components/ui';
import { toast } from '@/components/Toast';

const STATUS: Record<string, Tone> = { scheduled: 'neutral', calling: 'lime', completed: 'ok', call_later: 'warn', no_answer: 'danger', failed: 'danger' };
const OUTCOME: Record<string, Tone> = { recovering: 'ok', not_improving: 'danger', emergency: 'danger', wrong_person: 'neutral', call_later: 'warn', incomplete: 'warn' };

type Registered = {
  enquiry_id: string; name: string | null; phone_last4: string | null; reason: string; visit: string | null;
  booked_at: string; submitted: boolean; last_followup: { status: string; outcome: string | null; at: string } | null;
};

export default function Followups() {
  const [all, setAll] = useState<Followup[]>([]);
  const [loading, setLoading] = useState(true);
  const { shown: rows, bar: filterBar, filtered } = useOutreachFilters(all);
  const [patients, setPatients] = useState<Registered[]>([]);
  const [loadingPatients, setLoadingPatients] = useState(true);
  const [q, setQ] = useState('');
  const [join, setJoin] = useState<Join | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Followup[]>('/v1/followups').then((r) => setAll(r.filter((f) => f.kind !== 'notice'))).catch(() => {}).finally(() => setLoading(false)), []);
  useEffect(() => {
    api<Registered[]>('/v1/followups/patients').then(setPatients).catch(() => {}).finally(() => setLoadingPatients(false));
  }, [rows.length]);

  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [load]);

  const start = async (p: Registered, channel: 'phone' | 'browser') => {
    setNotice(null);
    setBusy(true);
    try {
      const r = await api<{ join?: Join }>('/v1/followups', { method: 'POST', body: JSON.stringify({ enquiry_id: p.enquiry_id, channel }) });
      if (r.join) setJoin(r.join);
      else {
        const text = `Veda is calling ${p.name || 'the patient'} now.`;
        setNotice({ ok: true, text });
        toast.success(text);
      }
      load();
    } catch (e) {
      setNotice({ ok: false, text: (e as Error).message });
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const by = (pred: (f: Followup) => boolean) => rows.filter(pred).length;
  const attention = rows.filter((f) => f.needs_attention);
  const rest = rows.filter((f) => !f.needs_attention);

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-6">
        <PageHeader eyebrow="Front desk" title="Follow-up calls"
          description="Veda phones patients after their visit: how they feel, whether they take their medicines, and any warning signs. Anyone worse, or not answering after 3 tries, is flagged for the team." />
        <div className="mt-6">{filterBar}</div>

        <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat loading={loading} label="Need attention" value={attention.length} hint="worse or not reached" tone={attention.length ? 'danger' : undefined} />
          <Stat loading={loading} label="Recovering" value={by((f) => f.outcome === 'recovering')} hint="no action needed" tone="lime" />
          <Stat loading={loading} label="In progress" value={by((f) => f.status === 'calling' || f.status === 'scheduled')} hint="calling or queued" />
          <Stat loading={loading} label="Completed" value={by((f) => f.status === 'completed')} hint={`${rows.length} in total`} />
        </div>

        <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          <Card title="Start a follow-up" action={<span className="text-xs text-muted-foreground">Patients who booked through Veda</span>}>
            <input placeholder="Search by name or visit" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} />
            {loadingPatients ? (
              <div className="mt-3"><ListSkeleton rows={4} compact /></div>
            ) : (
              <>
                <ul className="mt-3 max-h-[340px] divide-y divide-border overflow-y-auto">
                  {patients
                    .filter((p) => `${p.name ?? ''} ${p.reason}`.toLowerCase().includes(q.trim().toLowerCase()))
                    .map((p) => (
                      <li key={p.enquiry_id} className="flex items-center gap-3 py-3">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/60 text-xs font-bold text-forest">
                          {(p.name || '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold"><PatientLink enquiryId={p.enquiry_id}>{p.name || 'Name not given'}</PatientLink></p>
                          <p className="truncate text-xs text-muted-foreground">
                            {p.reason}{p.visit ? ` · visit ${p.visit}` : ''} · {p.phone_last4 ? `Mobile ••••••${p.phone_last4}` : 'No mobile (web call)'}
                          </p>
                        </div>
                        <a href={`/admin/enquiries?enquiry=${p.enquiry_id}`} className="text-xs font-semibold text-primary hover:underline">History</a>
                        {p.last_followup && <Pill tone={OUTCOME[p.last_followup.outcome ?? ''] ?? STATUS[p.last_followup.status] ?? 'neutral'}>{label(p.last_followup.outcome ?? p.last_followup.status)}</Pill>}
                        <button disabled={busy || !p.phone_last4} onClick={() => start(p, 'phone')} className="btn btn-sm" title={p.phone_last4 ? 'Veda calls the patient now' : 'No mobile number on file'}><Icon name="phone" /> Call</button>
                        <button disabled={busy} onClick={() => start(p, 'browser')} className="btn-ghost btn-sm" title="Test in the browser: you play the patient"><Icon name="mic" /> Test</button>
                      </li>
                    ))}
                </ul>
                {!patients.length && <p className="py-6 text-center text-sm text-muted-foreground">No patients yet. Anyone who books an appointment with Veda appears here.</p>}
              </>
            )}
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
        {loading ? (
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {[0, 1, 2, 3].map((i) => <CardSkeleton key={i} lines={2} />)}
          </div>
        ) : (
          <>
            <div className="fade-in mt-4 grid gap-3 md:grid-cols-2">
              {rest.map((f) => <FollowupCard key={f.id} f={f} />)}
            </div>
            {!rows.length && (filtered && all.length ? <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No calls match these filters.</p> : <Empty icon={<Icon name="phone" />} title="No follow-ups yet">Pick a patient above and press Call.</Empty>)}
          </>
        )}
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
          <p className="font-semibold"><PatientLink enquiryId={f.enquiry_id}>{name}</PatientLink></p>
          <p className="text-xs text-muted-foreground">{f.channel === 'browser' ? 'Browser test' : `Mobile ••••••${f.phone.slice(-4)}`} · {timeAgo(f.created_at)}{f.attempts > 1 ? ` · try ${f.attempts}` : ''}</p>
        </div>
        <Pill tone={STATUS[f.status] ?? 'neutral'} dot={f.status === 'calling'}>{label(f.status)}</Pill>
      </div>
      <p className="mt-3 text-sm"><span className="text-muted-foreground">Visit: </span>{f.reason}</p>
      {f.enquiry_id && <a href={`/admin/enquiries?enquiry=${f.enquiry_id}`} className="mt-2 inline-block text-sm font-semibold text-primary hover:underline">Open enquiry: all follow-ups and missing info →</a>}
      {(f.outcome || f.outcome_summary) && (
        <div className="mt-3 rounded-xl bg-muted/70 p-3">
          {f.outcome && <Pill tone={OUTCOME[f.outcome] ?? 'neutral'}>{label(f.outcome)}</Pill>}
          {f.outcome_summary && <p className="mt-2 text-sm leading-relaxed">{f.outcome_summary}</p>}
        </div>
      )}
    </div>
  );
}
