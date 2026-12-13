'use client';

import PatientLink from '@/components/PatientLink';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOutreachFilters } from '@/components/OutreachFilters';
import RoomCall from '@/components/RoomCall';
import { api, Followup, Join, label, timeAgo } from '@/lib/api';
import { Card, CardSkeleton, Empty, Icon, ListSkeleton, PageHeader, Pill, Stat, Tone } from '@/components/ui';
import { toast } from '@/components/Toast';

type Registered = { enquiry_id: string; name: string | null; phone_last4: string | null; reason: string; visit: string | null };
type Field = { key: string; label: string; placeholder: string; required?: boolean };
export type Campaign = {
  id: 'reminder' | 'report' | 'camp';
  title: string;
  description: string;
  fields: Field[];
  /** What Veda will say, for the preview. */
  preview: (d: Record<string, string>) => string;
  good: string[]; // outcomes that count as a yes
  asks: string[];
};

const STATUS: Record<string, Tone> = { scheduled: 'neutral', calling: 'lime', completed: 'ok', call_later: 'warn', no_answer: 'danger', failed: 'danger' };

/** One outreach screen: pick registered patients, fill in what to say, Veda calls each one in their language. */
export default function CampaignPage({ c }: { c: Campaign }) {
  const [patients, setPatients] = useState<Registered[]>([]);
  const [all, setAll] = useState<Followup[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingPatients, setLoadingPatients] = useState(true);
  const { shown: rows, bar: filterBar, filtered } = useOutreachFilters(all);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [d, setD] = useState<Record<string, string>>({});
  const [join, setJoin] = useState<Join | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () => api<Followup[]>('/v1/followups').then((r) => setAll(r.filter((f) => f.kind === 'notice' && f.notice?.campaign === c.id))).catch(() => {}).finally(() => setLoading(false)),
    [c.id],
  );
  useEffect(() => {
    api<Registered[]>('/v1/followups/patients').then(setPatients).catch(() => {}).finally(() => setLoadingPatients(false));
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [load]);

  const shown = useMemo(
    () => patients.filter((p) => `${p.name ?? ''} ${p.reason}`.toLowerCase().includes(q.trim().toLowerCase())),
    [patients, q],
  );
  const missing = c.fields.filter((f) => f.required && !d[f.key]?.trim());

  const send = async (channel: 'phone' | 'browser') => {
    setNotice(null);
    setBusy(true);
    try {
      const ids = channel === 'browser' ? [...picked].slice(0, 1) : [...picked];
      const r = await api<{ count: number; join?: Join }>('/v1/followups/campaign', {
        method: 'POST', body: JSON.stringify({ campaign: c.id, enquiry_ids: ids, details: d, channel }),
      });
      if (r.join) setJoin(r.join);
      else {
        const text = `Veda is calling ${r.count} patient${r.count === 1 ? '' : 's'} now, one by one.`;
        setNotice({ ok: true, text });
        toast.success(text);
      }
      setPicked(new Set());
      load();
    } catch (e) {
      setNotice({ ok: false, text: (e as Error).message });
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const yes = rows.filter((f) => f.outcome && c.good.includes(f.outcome)).length;
  const attention = rows.filter((f) => f.needs_attention).length;
  const going = rows.filter((f) => f.status === 'calling' || f.status === 'scheduled').length;

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-6">
        <PageHeader eyebrow="Outreach" title={c.title} description={c.description} />
        <div className="mt-6">{filterBar}</div>

        <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat loading={loading} label="Called" value={rows.length} hint="in total" />
          <Stat loading={loading} label="Said yes" value={yes} hint={c.good.map(label).join(' or ')} tone="lime" />
          <Stat loading={loading} label="Need attention" value={attention} hint="team should call back" tone={attention ? 'danger' : undefined} />
          <Stat loading={loading} label="In progress" value={going} hint="calling or queued" />
        </div>

        <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_420px]">
          <Card title={`Who to call${picked.size ? ` · ${picked.size} picked` : ''}`}
            action={<button className="text-xs font-semibold text-primary" onClick={() => setPicked(picked.size ? new Set() : new Set(shown.filter((p) => p.phone_last4).map((p) => p.enquiry_id)))}>{picked.size ? 'Clear' : 'Pick all'}</button>}>
            <input placeholder="Search by name or visit" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} />
            {loadingPatients ? (
              <div className="mt-3"><ListSkeleton rows={4} compact /></div>
            ) : (
              <>
                <ul className="mt-3 max-h-[360px] divide-y divide-border overflow-y-auto">
                  {shown.map((p) => {
                    const on = picked.has(p.enquiry_id);
                    return (
                      <li key={p.enquiry_id}>
                        <label className="flex cursor-pointer items-center gap-3 py-3">
                          <input type="checkbox" className="h-4 w-4 accent-[var(--color-primary)]" checked={on}
                            onChange={() => { const n = new Set(picked); if (on) n.delete(p.enquiry_id); else n.add(p.enquiry_id); setPicked(n); }} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-semibold"><PatientLink enquiryId={p.enquiry_id}>{p.name || 'Name not given'}</PatientLink></span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {p.reason}{p.visit ? ` · visit ${p.visit}` : ''} · {p.phone_last4 ? `Mobile ••••••${p.phone_last4}` : 'No mobile (web call)'}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                {!patients.length && <p className="py-6 text-center text-sm text-muted-foreground">No registered patients yet. Anyone who books with Veda appears here.</p>}
              </>
            )}
          </Card>

          {join ? <RoomCall join={join} onEnd={() => { setJoin(null); setTimeout(load, 1500); }} className="h-[460px]" /> : (
            <Card title="What Veda says">
              <div className="space-y-3">
                {c.fields.map((f) => (
                  <label key={f.key} className="block text-sm">
                    <span className="text-xs font-medium text-muted-foreground">{f.label}{f.required ? '' : ' (optional)'}</span>
                    <input className="mt-1" placeholder={f.placeholder} value={d[f.key] ?? ''} maxLength={160} onChange={(e) => setD({ ...d, [f.key]: e.target.value })} />
                  </label>
                ))}
              </div>
              <div className="mt-4 rounded-2xl bg-forest p-4 text-sm text-white">
                <p className="text-[11px] font-semibold uppercase tracking-[.14em] text-accent/80">Veda will say</p>
                <p className="mt-2 leading-relaxed">{c.preview(d)}</p>
                <p className="mt-2 text-white/55">…in each patient&apos;s own language, then: {c.asks.join(' / ')}</p>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button disabled={busy || !picked.size || missing.length > 0} onClick={() => send('phone')} className="btn">
                  <Icon name="phone" /> Call {picked.size || ''} patient{picked.size === 1 ? '' : 's'}
                </button>
                <button disabled={busy || !picked.size || missing.length > 0} onClick={() => send('browser')} className="btn-ghost"><Icon name="mic" /> Test in browser</button>
              </div>
              {missing.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Fill in: {missing.map((f) => f.label.toLowerCase()).join(', ')}.</p>}
              {notice && <p className={`mt-3 rounded-xl p-3 text-sm ${notice.ok ? 'bg-ok/5 text-ok' : 'bg-destructive/5 text-destructive'}`}>{notice.text}</p>}
            </Card>
          )}
        </div>

        <h2 className="mt-10 text-lg font-semibold">Calls and answers</h2>
        {loading ? (
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {[0, 1, 2, 3].map((i) => <CardSkeleton key={i} lines={2} />)}
          </div>
        ) : (
          <>
            <div className="fade-in mt-4 grid gap-3 md:grid-cols-2">
              {rows.map((f) => (
                <div key={f.id} className={`rounded-2xl border bg-white p-5 ${f.needs_attention ? 'border-destructive/30 ring-4 ring-destructive/5' : 'border-border'}`}>
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold"><PatientLink enquiryId={f.enquiry_id}>{f.patient_name || 'Unknown'}</PatientLink></p>
                      <p className="text-xs text-muted-foreground">{f.channel === 'browser' ? 'Browser test' : `Mobile ••••••${f.phone.slice(-4)}`} · {timeAgo(f.created_at)}{f.attempts > 1 ? ` · try ${f.attempts}` : ''}</p>
                    </div>
                    <Pill tone={STATUS[f.status] ?? 'neutral'} dot={f.status === 'calling'}>{label(f.status)}</Pill>
                  </div>
                  {(f.outcome || f.outcome_summary) && (
                    <div className="mt-3 rounded-xl bg-muted/70 p-3">
                      {f.outcome && <Pill tone={c.good.includes(f.outcome) ? 'ok' : f.needs_attention ? 'danger' : 'neutral'}>{label(f.outcome)}</Pill>}
                      {f.outcome_summary && <p className="mt-2 text-sm leading-relaxed">{f.outcome_summary}</p>}
                    </div>
                  )}
                </div>
              ))}
            </div>
            {!rows.length && (filtered && all.length ? <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No calls match these filters.</p> : <Empty icon={<Icon name="phone" />} title="No calls yet">Pick patients above and press Call.</Empty>)}
          </>
        )}
      </div>
    </div>
  );
}
