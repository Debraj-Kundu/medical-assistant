'use client';

import { Inbox as InboxIcon, PhoneForwarded, PhoneOff, SendHorizontal, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api, Call, label, Row, Section, timeAgo } from '@/lib/api';
import { CATEGORIES } from '@/lib/fields';
import EnquiryDetail from './EnquiryDetail';
import { DetailSkeleton, ListSkeleton, Spinner, useAfter, WakeNotice } from './Loading';

export type Mode = 'staff' | 'hospital';

const STATUS_STYLE: Record<Row['status'], string> = {
  analysing: 'text-muted-foreground border-border',
  failed: 'text-destructive border-destructive/50',
  ready: 'text-primary border-primary/50',
  edited: 'text-sky-600 border-sky-600/50',
  submitted: 'text-foreground border-foreground/30',
};

export function StatusChip({ status }: { status: Row['status'] }) {
  return <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_STYLE[status]}`}>{label(status)}</span>;
}

export function UrgentBadge() {
  return <span className="rounded-full bg-destructive px-2 py-0.5 text-xs font-semibold text-primary-foreground">URGENT</span>;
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

  return (
    <div className="flex h-full">
      {mode === 'staff' && (
        <nav className="w-52 shrink-0 space-y-1 border-r border-border bg-card p-3" aria-label="Enquiry sections">
          <h1 className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Enquiries</h1>
          {SECTIONS.map((s) => (
            <button key={s.key} onClick={() => switchSection(s.key)} title={s.hint}
              className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm ${section === s.key ? 'bg-primary/10 font-semibold text-primary' : 'text-foreground hover:bg-muted'}`}>
              <span className="flex items-center gap-2.5"><s.icon className="size-4 shrink-0" aria-hidden />{s.label}</span>
              <span className={`rounded-full px-2 text-xs ${section === s.key ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>{count(s.key)}</span>
            </button>
          ))}
        </nav>
      )}
      <aside className="flex w-[380px] shrink-0 flex-col border-r border-border bg-card">
        <div className="space-y-2 border-b border-border p-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
            {mode === 'hospital' ? 'Submitted enquiries' : SECTIONS.find((s) => s.key === section)!.hint}
            {fetching && loaded && <Spinner className="text-primary" />}
          </h2>
          <input placeholder="Search name or mobile" value={filters.search} onChange={set('search')} maxLength={100} />
          <div className="grid grid-cols-2 gap-2 text-sm">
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
        {!loaded && (waking || error) && <WakeNotice className="m-3" />}
        {loaded && error && <p className="p-3 text-sm text-destructive">{error}</p>}
        {!loaded ? <ListSkeleton /> : (
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {visible.map((r) => {
            const active = selected && (selected.enquiryId ?? selected.callId) === rowKey(r);
            return (
              <li key={rowKey(r)}>
                <button
                  onClick={() => setSelected({ callId: r.call_id, enquiryId: r.enquiry_id })}
                  className={`w-full border-b border-border px-4 py-3 text-left hover:bg-muted ${active ? 'bg-muted shadow-[inset_3px_0_0_var(--color-primary)]' : ''}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{r.patient_name ?? (r.status === 'analysing' ? 'New call' : 'Unknown caller')}</span>
                    {r.is_urgent && <UrgentBadge />}
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">{timeAgo(r.created_at)}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {r.category && <span className="rounded bg-muted px-1.5 py-0.5 text-foreground">{label(r.category)}</span>}
                    <StatusChip status={r.status} />
                    {r.language && <span className="uppercase">{r.language}</span>}
                    {r.branch_city && <span>{r.branch_city}</span>}
                    {r.enquiry_ref && <span className="ml-auto font-mono">{r.enquiry_ref}</span>}
                  </div>
                </button>
              </li>
            );
          })}
          {!visible.length && !error && <li className="p-4 text-sm text-muted-foreground">Nothing here yet.</li>}
        </ul>
        )}
      </aside>
      <section className="min-w-0 flex-1 overflow-y-auto">
        {call && selected && call.id === selected.callId ? (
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
          <p className="p-8 text-muted-foreground">Select an enquiry to see its details.</p>
        )}
      </section>
    </div>
  );
}
