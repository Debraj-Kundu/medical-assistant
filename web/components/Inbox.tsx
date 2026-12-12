'use client';

import { Inbox as InboxIcon, PhoneForwarded, PhoneOff, SendHorizontal, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api, Call, label, Row, Section, timeAgo } from '@/lib/api';
import { CATEGORIES } from '@/lib/fields';
import EnquiryDetail from './EnquiryDetail';
import { Empty, Icon, Pill, Stat, Tone } from './ui';

export type Mode = 'staff' | 'hospital';

const STATUS_TONE: Record<Row['status'], Tone> = { analysing: 'neutral', failed: 'danger', ready: 'forest', edited: 'info', submitted: 'ok' };

export function StatusChip({ status }: { status: Row['status'] }) {
  return <Pill tone={STATUS_TONE[status]}>{label(status)}</Pill>;
}

export function UrgentBadge() {
  return <Pill tone="danger" dot>Urgent</Pill>;
}

const rowKey = (r: Pick<Row, 'call_id' | 'enquiry_id'>) => r.enquiry_id ?? r.call_id;

const SECTIONS: { key: Section; label: string; hint: string; icon: LucideIcon }[] = [
  { key: 'inbox', label: 'Inbox', hint: 'Complete, ready to submit', icon: InboxIcon },
  { key: 'submitted', label: 'Submitted', hint: 'Sent to the hospital', icon: SendHorizontal },
  { key: 'transferred', label: 'Transferred', hint: 'Handed to reception by Veda', icon: PhoneForwarded },
  { key: 'disconnected', label: 'Disconnected', hint: 'Incomplete calls', icon: PhoneOff },
];

export default function Inbox({ mode }: { mode: Mode }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The hospital only ever asks the api for submitted enquiries; Inbox and Disconnected never reach it.
  const [section, setSection] = useState<Section>(mode === 'hospital' ? 'submitted' : 'inbox');
  const [filters, setFilters] = useState({ category: '', urgent: '', search: '' });
  const [selected, setSelected] = useState<{ callId: string; enquiryId: string | null } | null>(null);
  const [call, setCall] = useState<Call | null>(null);
  // `loaded`: the list has arrived at least once (until then we show placeholders). `fetching`: a visible reload is running.
  const [loaded, setLoaded] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [callFailed, setCallFailed] = useState(false);
  const waking = useAfter(!loaded, 5000);

  // `silent` is the 5-second background refresh: it never shows a spinner.
  const loadRows = useCallback(async (silent = false) => {
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
    if (mode === 'hospital') qs.set('section', 'submitted');
    if (!silent) setFetching(true);
    try {
      setRows(await api<Row[]>(`/v1/enquiries?${qs}`));
      setError(null);
      setLoaded(true);
    } catch (e) {
      setError(`Cannot reach the api: ${(e as Error).message}`);
    } finally {
      setFetching(false);
    }
  }, [filters, mode]);

  const loadCall = useCallback(async () => {
    if (!selected) return;
    setCallFailed(false);
    const fresh = await api<Call>(`/v1/calls/${selected.callId}`).catch(() => null);
    if (fresh) setCall(fresh);
    else setCallFailed(true);
  }, [selected]);

  useEffect(() => {
    loadRows();
    const t = setInterval(() => loadRows(true), 5000);
    return () => clearInterval(t);
  }, [loadRows]);

  useEffect(() => {
    loadCall();
  }, [loadCall]);

  // While a call is analysing, keep its detail fresh so it flips to Ready by itself.
  useEffect(() => {
    if (!call || call.analysis_status === 'done' || call.analysis_status === 'failed') return;
    const t = setInterval(async () => {
      const fresh = await api<Call>(`/v1/calls/${call.id}`).catch(() => null);
      if (!fresh) return;
      setCall(fresh);
      if (fresh.analysis_status === 'done' && fresh.enquiries[0]) setSelected({ callId: fresh.id, enquiryId: fresh.enquiries[0].id });
    }, 4000);
    return () => clearInterval(t);
  }, [call]);

  const visible = rows.filter((r) => r.section === section);
  const count = (s: Section) => rows.filter((r) => r.section === s).length;

  // Open the top enquiry of the section when nothing is selected (page open, section switch).
  useEffect(() => {
    if (!selected && visible[0]) setSelected({ callId: visible[0].call_id, enquiryId: visible[0].enquiry_id });
  }, [selected, visible]);

  const switchSection = (s: Section) => {
    setSection(s);
    setSelected(null);
    setCall(null);
  };
  const selectedRow = rows.find((r) => selected && rowKey(r) === (selected.enquiryId ?? selected.callId));

  const refresh = async () => {
    await Promise.all([loadRows(), loadCall()]);
  };

  const set = (k: keyof typeof filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilters({ ...filters, [k]: e.target.value });

  const today = rows.filter((r) => new Date(r.created_at).toDateString() === new Date().toDateString());
  const languages = new Set(rows.map((r) => r.language).filter(Boolean)).size;

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 pt-6 pb-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex-1">
            <p className="text-xs font-semibold uppercase tracking-[.14em] text-primary/70">{mode === 'hospital' ? 'Hospital view' : 'Front desk'}</p>
            <h1 className="mt-1 text-[26px] font-semibold tracking-tight">{mode === 'hospital' ? 'Submitted enquiries' : 'Enquiries'}</h1>
          </div>
          {mode === 'staff' && (
            <div className="flex rounded-full bg-muted p-1 text-sm" role="tablist" aria-label="Enquiry sections">
              {SECTIONS.map((s) => (
                <button key={s.key} role="tab" aria-selected={section === s.key} onClick={() => switchSection(s.key)} title={s.hint}
                  className={`flex items-center gap-2 rounded-full px-3.5 py-1.5 font-medium transition-colors ${section === s.key ? 'bg-white text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
                  {s.label}
                  <span className={`rounded-full px-1.5 text-[11px] font-bold tabular-nums ${section === s.key ? (s.key === 'inbox' ? 'bg-accent text-forest' : 'bg-forest text-white') : 'bg-white text-muted-foreground'}`}>{count(s.key)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {mode === 'staff' && (
          <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-5">
            <Stat label="Waiting to submit" value={count('inbox')} hint="ready for a check" tone="lime" />
            <Stat label="Calls today" value={today.length} hint={`${rows.length} on record`} />
            <Stat label="Urgent" value={rows.filter((r) => r.is_urgent).length} hint="red flags caught" tone={rows.some((r) => r.is_urgent) ? 'danger' : undefined} />
            <Stat label="Handed to reception" value={count('transferred')} hint="warm transfers" />
            <Stat label="Languages heard" value={languages} hint={[...new Set(rows.map((r) => r.language).filter(Boolean))].slice(0, 4).join(' · ').toUpperCase() || '—'} />
          </div>
        )}
      </div>
      <div className="flex min-h-0 flex-1">
      <aside className="flex w-[380px] shrink-0 flex-col border-r border-border bg-white">
        <div className="space-y-2 border-b border-border p-4">
          <div className="relative">
            <Icon name="user" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input className="!pl-9" placeholder="Search name or mobile" value={filters.search} onChange={set('search')} maxLength={100} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select value={filters.category} onChange={set('category')} aria-label="Category">
              <option value="">Any category</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{label(c)}</option>)}
            </select>
            <select value={filters.urgent} onChange={set('urgent')} aria-label="Urgent">
              <option value="">Urgent + routine</option>
              <option value="true">Urgent only</option>
              <option value="false">Routine only</option>
            </select>
          </div>
        </div>
        {error && <p className="m-4 rounded-xl bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
        <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
          {visible.map((r) => {
            const active = selected && (selected.enquiryId ?? selected.callId) === rowKey(r);
            const name = r.patient_name ?? (r.status === 'analysing' ? 'New call' : 'Unknown caller');
            return (
              <li key={rowKey(r)}>
                <button
                  onClick={() => setSelected({ callId: r.call_id, enquiryId: r.enquiry_id })}
                  className={`flex w-full gap-3 rounded-2xl p-3 text-left transition-colors ${active ? 'bg-muted ring-1 ring-[#cfe0c4]' : 'hover:bg-muted/60'}`}
                >
                  <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-bold ${r.is_urgent ? 'bg-destructive text-white' : active ? 'bg-forest text-accent' : 'bg-accent/60 text-forest'}`}>
                    {name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-semibold">{name}</span>
                      {r.is_urgent && <UrgentBadge />}
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground">{timeAgo(r.created_at)}</span>
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {r.category && <span className="font-medium text-foreground/80">{label(r.category)}</span>}
                      <StatusChip status={r.status} />
                      {r.language && <span className="uppercase">{r.language}</span>}
                      {r.enquiry_ref && <span className="ml-auto font-mono text-[11px]">{r.enquiry_ref}</span>}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
          {!visible.length && !error && <li className="p-6 text-center text-sm text-muted-foreground">Nothing here yet.</li>}
        </ul>
        )}
      </aside>
      <section className="min-w-0 flex-1 overflow-y-auto bg-[#fbfcfa]">
        {call && selected ? (
          <EnquiryDetail
            key={`${call.id}:${selected.enquiryId}`}
            call={call}
            enquiryId={selected.enquiryId}
            mode={mode}
            onSelect={(enquiryId) => setSelected({ callId: call.id, enquiryId })}
            onChanged={refresh}
            missing={selectedRow?.missing}
          />
        ) : callFailed ? (
          <div className="space-y-3 p-8 text-sm">
            <p className="text-destructive">Could not load this call.</p>
            <button onClick={loadCall} className="btn btn-outline btn-sm">Try again</button>
          </div>
        ) : selected || !loaded ? (
          <DetailSkeleton />
        ) : (
          <div className="p-10"><Empty icon={<Icon name="inbox" />} title="Pick an enquiry">Its details, the call recording and the transcript open here.</Empty></div>
        )}
      </section>
      </div>
    </div>
  );
}
