'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { api, Call, label, LiveCall, Row, timeAgo } from '@/lib/api';
import { StatusChip } from '@/components/Inbox';
import TalkButton from '@/components/TalkButton';
import { CardSkeleton, Empty, Icon, ListSkeleton, PageHeader, Pill, Wave } from '@/components/ui';

const FIELDS: [string, string][] = [
  ['full_name', 'Name'], ['mobile_number', 'Mobile'], ['date_of_birth', 'Date of birth'], ['age', 'Age'], ['gender', 'Gender'], ['height_cm', 'Height (cm)'], ['weight_kg', 'Weight (kg)'],
  ['relationship', 'Calling for'], ['symptoms', 'Symptoms'], ['duration', 'Since'], ['department_or_doctor', 'Department / doctor'],
  ['preferred_date', 'Preferred date'], ['preferred_time', 'Preferred time'], ['branch_city', 'Branch city'],
];

const KIND: Record<string, string> = { intake: 'Incoming call', callback: 'Missed-call call-back', followup: 'Follow-up call', interpreter: 'Interpreter' };

export default function Live() {
  const [calls, setCalls] = useState<LiveCall[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const load = () => api<LiveCall[]>('/v1/live').then((c) => { setCalls(c); setError(null); }).catch((e) => setError(e.message));
    load();
    const t = setInterval(load, 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const load = () => api<Row[]>('/v1/enquiries').then(setRows).catch(() => {}).finally(() => setLoadingRecent(false));
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  // One line per call (a call can hold several enquiries), newest first.
  const recent = useMemo(() => {
    const seen = new Map<string, Row & { cats: string[] }>();
    for (const r of rows) {
      const x = seen.get(r.call_id);
      if (x) { if (r.category) x.cats.push(r.category); x.is_urgent ||= r.is_urgent; }
      else seen.set(r.call_id, { ...r, cats: r.category ? [r.category] : [] });
    }
    return [...seen.values()].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at)).slice(0, 12);
  }, [rows]);

  const live = calls.filter((c) => !c.ended);
  const ended = calls.filter((c) => c.ended);

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-6">
        <PageHeader eyebrow="Front desk" title="Live calls"
          description="Every call as it happens. The enquiry fills itself in while the caller is still talking, and a red flag shows the moment it is heard."
          actions={<TalkButton label="Start a test call" className="btn" />} />

        {error && <p className="mt-6 rounded-2xl bg-destructive/5 p-4 text-sm text-destructive">{error}</p>}

        <div className="mt-8 flex items-center gap-3">
          <h2 className="text-lg font-semibold">On the line now</h2>
          <Pill tone={live.length ? 'lime' : 'neutral'} dot={live.length > 0}>
            {live.length} {live.length === 1 ? 'caller' : 'callers'} in call
          </Pill>
          {live.length > 0 && (
            <span className="text-sm text-muted-foreground">
              {Object.entries(live.reduce<Record<string, number>>((m, c) => ({ ...m, [c.kind]: (m[c.kind] ?? 0) + 1 }), {}))
                .map(([k, n]) => `${n} ${KIND[k] ?? k}`).join(' · ')}
            </span>
          )}
        </div>
        <div className="mt-4">
          {live.length || ended.length ? (
            <div className="grid gap-5 xl:grid-cols-2">
              {[...live, ...ended].map((c) => <LiveCard key={c.room} call={c} />)}
            </div>
          ) : (
            <Empty icon={<Icon name="live" />} title="No one is on the line right now">
              Start a call from the green button, ring the hospital number, or send a follow-up. It appears here within a second.
            </Empty>
          )}
        </div>

        <div className="mt-12 flex items-center gap-3">
          <h2 className="text-lg font-semibold">Recent calls</h2>
          <span className="text-sm text-muted-foreground">{recent.length} latest</span>
          <Link href="/admin/enquiries" className="ml-auto text-sm font-semibold text-primary hover:underline">All enquiries →</Link>
        </div>
        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_420px]">
          <ul className="overflow-hidden rounded-2xl border border-border bg-white">
            {loadingRecent ? (
              <li className="px-5 py-2"><ListSkeleton rows={6} /></li>
            ) : (
              <>
                {recent.map((r) => (
                  <li key={r.call_id} className="border-b border-border last:border-0">
                    <button onClick={() => setOpen(open === r.call_id ? null : r.call_id)}
                      className={`flex w-full items-center gap-4 px-5 py-4 text-left transition-colors ${open === r.call_id ? 'bg-muted' : 'hover:bg-muted/50'}`}>
                      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${r.is_urgent ? 'bg-destructive text-white' : r.section === 'transferred' ? 'bg-info/10 text-info' : 'bg-accent/60 text-forest'}`}>
                        <Icon name={r.is_urgent ? 'alert' : 'phone'} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate font-semibold">{r.patient_name ?? (r.status === 'analysing' ? 'New call' : 'Unknown caller')}</span>
                          {r.is_urgent && <Pill tone="danger" dot>Urgent</Pill>}
                          {r.section === 'transferred' && <Pill tone="info">Transferred</Pill>}
                          {r.section === 'disconnected' && <Pill>Disconnected</Pill>}
                        </span>
                        <span className="mt-0.5 block truncate text-sm text-muted-foreground">
                          {r.cats.length ? r.cats.map(label).join(' · ') : 'No enquiry yet'}{r.language ? ` · ${r.language.toUpperCase()}` : ''}
                        </span>
                      </span>
                      <StatusChip status={r.status} />
                      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{timeAgo(r.created_at)}</span>
                    </button>
                  </li>
                ))}
                {!recent.length && <li className="p-6 text-sm text-muted-foreground">No calls on record yet.</li>}
              </>
            )}
          </ul>
          <div className="lg:sticky lg:top-6 lg:self-start">
            {open ? <CallPreview id={open} /> : (
              <Empty icon={<Icon name="file" />} title="Pick a call">Its summary and the full conversation show here.</Empty>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function CallPreview({ id }: { id: string }) {
  const [call, setCall] = useState<Call | null>(null);
  useEffect(() => { setCall(null); api<Call>(`/v1/calls/${id}`).then(setCall).catch(() => {}); }, [id]);
  if (!call) return <CardSkeleton lines={5} />;
  const p = call.patient_details ?? call.ai_patient_details ?? {};
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-white">
      <div className="bg-forest p-5 text-white">
        <p className="text-xs text-white/55">{KIND[call.kind] ?? call.kind} · {new Date(call.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>
        <p className="mt-1 text-lg font-semibold">{p.full_name ?? 'Unknown caller'}</p>
        <p className="mt-0.5 text-sm text-white/60">{call.duration ? `${Math.floor(call.duration / 60)}m ${call.duration % 60}s` : '—'}{call.language ? ` · ${call.language.toUpperCase()}` : ''}</p>
      </div>
      <div className="space-y-4 p-5">
        {call.is_urgent && <p className="rounded-xl bg-destructive/5 p-3 text-sm font-medium text-destructive">Red flag: {call.red_flag_reason}</p>}
        {call.summary && <p className="text-sm leading-relaxed">{call.summary}</p>}
        <ol className="max-h-80 space-y-2 overflow-y-auto">
          {call.conversation.map((l) => (
            <li key={l.seq} className={`max-w-[88%] rounded-2xl px-3 py-2 text-sm ${l.role === 'user' ? 'ml-auto rounded-br-md bg-muted' : 'rounded-bl-md bg-forest text-white'}`}>
              {l.content}
            </li>
          ))}
        </ol>
        <Link href="/admin/enquiries" className="btn-ghost w-full">Open in Enquiries</Link>
      </div>
    </div>
  );
}

function LiveCard({ call }: { call: LiveCall }) {
  const d = call.details;
  const f = call.flags;
  const urgent = !!f.urgent || !!d.red_flag;
  const intents: string[] = Array.isArray(d.intents) ? d.intents : [];
  const filled = FIELDS.filter(([k]) => d[k] !== null && d[k] !== undefined && d[k] !== '').length;
  return (
    <section className={`overflow-hidden rounded-3xl border bg-white transition-colors ${urgent ? 'border-destructive ring-4 ring-destructive/10' : 'border-border'}`}>
      <header className={`flex flex-wrap items-center gap-2 px-5 py-3.5 ${urgent ? 'bg-destructive text-white' : 'bg-forest text-white'}`}>
        <span className={`h-2.5 w-2.5 rounded-full ${call.ended ? 'bg-white/40' : 'animate-pulse bg-accent'}`} />
        <span className="font-semibold">{KIND[call.kind] ?? call.kind}</span>
        <span className="text-xs text-white/60">{call.ended ? 'ended' : `live · ${timeAgo(call.started_at)}`}</span>
        {!call.ended && <Wave className="ml-auto text-accent" bars={5} />}
      </header>
      {(urgent || f.returning_patient || f.repeat_calls || f.priority || f.transferred || f.consent_to || f.followup_outcome) && (
        <div className="flex flex-wrap gap-1.5 border-b border-border px-5 py-3">
          {urgent && <Pill tone="danger" dot>Urgent · {String(f.red_flag ?? d.red_flag ?? '')}</Pill>}
          {f.returning_patient && <Pill tone="ok" dot>Returning patient, verified</Pill>}
          {!!f.repeat_calls && <Pill tone="info" dot>Call {String(f.repeat_calls)} this week from this number</Pill>}
          {!!f.priority && <Pill tone="warn" dot>Priority booking · {String(f.priority)}</Pill>}
          {!!f.details_on_file && <Pill tone="ok" dot>Using details on file</Pill>}
          {f.transferred && <Pill tone="info" dot>Transferring · {String(f.transfer_reason ?? '')}</Pill>}
          {f.consent_to && <Pill tone="forest" dot>Consent to share → {String(f.consent_to)}</Pill>}
          {f.followup_outcome && <Pill tone="warn" dot>{label(String(f.followup_outcome))}</Pill>}
        </div>
      )}
      <div className="p-5">
        <div className="flex items-center gap-2">
          {intents.map((i) => <Pill key={i} tone="lime">{label(i)}</Pill>)}
          <span className="ml-auto text-xs text-muted-foreground">{filled}/{FIELDS.length} fields</span>
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-[#8fd14f] transition-all duration-700" style={{ width: `${(filled / FIELDS.length) * 100}%` }} /></div>
        {d.notes && <p className="mt-3 text-sm"><span className="text-muted-foreground">Now: </span>{String(d.notes)}</p>}
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {FIELDS.map(([k, name]) => {
            const v = d[k];
            const ok = v !== null && v !== undefined && v !== '';
            return (
              <div key={k} className={`rounded-xl border px-3 py-2 transition-colors duration-700 ${ok ? 'border-[#cfe9b4] bg-accent/25' : 'border-dashed border-input'}`}>
                <dt className="text-[11px] text-muted-foreground">{name}</dt>
                <dd className={`truncate text-sm ${ok ? 'font-semibold' : 'text-muted-foreground/50'}`}>{ok ? String(v) : '…'}</dd>
              </div>
            );
          })}
        </dl>
        <ol className="mt-4 max-h-56 space-y-2 overflow-y-auto rounded-2xl bg-muted/60 p-3">
          {call.lines.map((l, i) => (
            <li key={i} className={`max-w-[88%] rounded-2xl px-3 py-2 text-sm ${l.role === 'user' ? 'rounded-bl-md bg-white' : 'ml-auto rounded-br-md bg-forest text-white'}`}>
              {l.text}
            </li>
          ))}
          {!call.lines.length && <li className="text-sm text-muted-foreground">Waiting for the first words…</li>}
        </ol>
      </div>
    </section>
  );
}
