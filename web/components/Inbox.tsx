'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, Call, label, Row, timeAgo } from '@/lib/api';
import { CATEGORIES } from '@/lib/fields';
import EnquiryDetail from './EnquiryDetail';

export type Mode = 'staff' | 'hospital';

const STATUS_STYLE: Record<Row['status'], string> = {
  analysing: 'text-muted border-line',
  failed: 'text-danger border-danger/50',
  ready: 'text-primary border-primary/50',
  edited: 'text-lime border-lime/50',
  submitted: 'text-ink border-ink/30',
};

export function StatusChip({ status }: { status: Row['status'] }) {
  return <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_STYLE[status]}`}>{label(status)}</span>;
}

export function UrgentBadge() {
  return <span className="rounded-full bg-danger px-2 py-0.5 text-xs font-semibold text-bg">URGENT</span>;
}

const rowKey = (r: Pick<Row, 'call_id' | 'enquiry_id'>) => r.enquiry_id ?? r.call_id;

export default function Inbox({ mode }: { mode: Mode }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState({ status: mode === 'hospital' ? 'submitted' : '', category: '', urgent: '', search: '' });
  const [selected, setSelected] = useState<{ callId: string; enquiryId: string | null } | null>(null);
  const [call, setCall] = useState<Call | null>(null);

  const loadRows = useCallback(async () => {
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
    try {
      setRows(await api<Row[]>(`/v1/enquiries?${qs}`));
      setError(null);
    } catch (e) {
      setError(`Cannot reach the api: ${(e as Error).message}`);
    }
  }, [filters]);

  const loadCall = useCallback(async () => {
    if (selected) setCall(await api<Call>(`/v1/calls/${selected.callId}`).catch(() => null));
  }, [selected]);

  useEffect(() => {
    loadRows();
    const t = setInterval(loadRows, 5000);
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

  const refresh = async () => {
    await Promise.all([loadRows(), loadCall()]);
  };

  const set = (k: keyof typeof filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilters({ ...filters, [k]: e.target.value });

  return (
    <div className="flex h-full">
      <aside className="flex w-[400px] shrink-0 flex-col border-r border-line bg-surface">
        <div className="space-y-2 border-b border-line p-3">
          <h1 className="text-sm font-semibold text-muted">{mode === 'hospital' ? 'Submitted enquiries' : 'Enquiries'}</h1>
          <input placeholder="Search name or mobile" value={filters.search} onChange={set('search')} maxLength={100} />
          <div className="grid grid-cols-3 gap-2 text-sm">
            {mode === 'staff' && (
              <select value={filters.status} onChange={set('status')} aria-label="Status">
                <option value="">Any status</option>
                {['analysing', 'ready', 'edited', 'submitted', 'failed'].map((s) => <option key={s} value={s}>{label(s)}</option>)}
              </select>
            )}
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
        {error && <p className="p-3 text-sm text-danger">{error}</p>}
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {rows.map((r) => {
            const active = selected && (selected.enquiryId ?? selected.callId) === rowKey(r);
            return (
              <li key={rowKey(r)}>
                <button
                  onClick={() => setSelected({ callId: r.call_id, enquiryId: r.enquiry_id })}
                  className={`w-full border-b border-line px-4 py-3 text-left hover:bg-surface-2 ${active ? 'bg-surface-2 shadow-[inset_3px_0_0_var(--color-primary)]' : ''}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{r.patient_name ?? (r.status === 'analysing' ? 'New call' : 'Unknown caller')}</span>
                    {r.is_urgent && <UrgentBadge />}
                    <span className="ml-auto shrink-0 text-xs text-muted">{timeAgo(r.created_at)}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                    {r.category && <span className="rounded bg-surface-2 px-1.5 py-0.5 text-ink">{label(r.category)}</span>}
                    <StatusChip status={r.status} />
                    {r.language && <span className="uppercase">{r.language}</span>}
                    {r.branch_city && <span>{r.branch_city}</span>}
                    {r.enquiry_ref && <span className="ml-auto font-mono">{r.enquiry_ref}</span>}
                  </div>
                </button>
              </li>
            );
          })}
          {!rows.length && !error && <li className="p-4 text-sm text-muted">Nothing here yet.</li>}
        </ul>
      </aside>
      <section className="min-w-0 flex-1 overflow-y-auto">
        {call && selected ? (
          <EnquiryDetail
            key={`${call.id}:${selected.enquiryId}`}
            call={call}
            enquiryId={selected.enquiryId}
            mode={mode}
            onSelect={(enquiryId) => setSelected({ callId: call.id, enquiryId })}
            onChanged={refresh}
          />
        ) : (
          <p className="p-8 text-muted">Select an enquiry to see its details.</p>
        )}
      </section>
    </div>
  );
}
