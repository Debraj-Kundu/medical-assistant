'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, Call, label, Row, Section, timeAgo } from '@/lib/api';
import { CATEGORIES, GENDERS } from '@/lib/fields';
import EnquiryDetail from './EnquiryDetail';
import { DateFilter, dateApplied, TODAY, DateRange, distinct, FilterBar, FilterSelect, inRange, LANG } from './Filters';
import { CardSkeleton, Empty, Icon, ListSkeleton, Pill, Skeleton, Stat, Tone } from './ui';

export type Mode = 'staff' | 'hospital';

const STATUS_TONE: Record<Row['status'], Tone> = { analysing: 'neutral', failed: 'danger', ready: 'forest', edited: 'info', submitted: 'ok' };

export function StatusChip({ status }: { status: Row['status'] }) {
  return <Pill tone={STATUS_TONE[status]}>{label(status)}</Pill>;
}

export function UrgentBadge() {
  return <Pill tone="danger" dot>Urgent</Pill>;
}

const NO_FILTERS = {
  search: '', category: '', urgent: '', language: '', state: '', city: '', status: '', type: '', missing: '',
  gender: '', age: '', channel: '', caller: '', department: '', edited: '',
};
const MORE_KEYS = ['type', 'missing', 'department', 'gender', 'age', 'channel', 'caller', 'edited'] as const;
const AGE_GROUPS = [
  { value: 'child', label: 'Children (0–17)', test: (a: number) => a < 18 },
  { value: 'adult', label: 'Adults (18–40)', test: (a: number) => a >= 18 && a <= 40 },
  { value: 'middle', label: 'Middle age (41–60)', test: (a: number) => a > 40 && a <= 60 },
  { value: 'senior', label: 'Seniors (60+)', test: (a: number) => a > 60 },
];

const rowKey = (r: Pick<Row, 'call_id' | 'enquiry_id'>) => r.enquiry_id ?? r.call_id;

const SECTIONS: { key: Section; label: string; hint: string }[] = [
  { key: 'inbox', label: 'Inbox', hint: 'Complete, ready to submit' },
  { key: 'submitted', label: 'Submitted', hint: 'Sent to the hospital' },
  { key: 'transferred', label: 'Transferred', hint: 'Handed to reception by Veda' },
  { key: 'disconnected', label: 'Disconnected', hint: 'Incomplete calls' },
];
const HOSPITAL_SECTIONS = SECTIONS.filter((s) => s.key === 'submitted' || s.key === 'transferred');

export default function Inbox({ mode }: { mode: Mode }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The hospital only ever asks the api for submitted enquiries; Inbox and Disconnected never reach it.
  const [section, setSection] = useState<Section>(mode === 'hospital' ? 'submitted' : 'inbox');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [date, setDate] = useState<DateRange>(TODAY);
  const [more, setMore] = useState(false);
  const [selected, setSelected] = useState<{ callId: string; enquiryId: string | null } | null>(null);
  const [call, setCall] = useState<Call | null>(null);

  // Every filter runs in the browser on the full list, so the dropdowns always offer every value on record.
  const [all, setAll] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingCall, setLoadingCall] = useState(false);
  const loadRows = useCallback(async () => {
    try {
      if (mode === 'hospital') {
        const [submitted, transferred] = await Promise.all([
          api<Row[]>('/v1/enquiries?section=submitted'),
          api<Row[]>('/v1/enquiries?section=transferred'),
        ]);
        setAll([...submitted, ...transferred]);
      } else {
        setAll(await api<Row[]>('/v1/enquiries'));
      }
      setError(null);
    } catch (e) {
      setError(`Cannot reach the api: ${(e as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, [mode]);
  useEffect(() => {
    const f = filters, q = f.search.trim().toLowerCase();
    setRows(all.filter((r) =>
      inRange(r.created_at, date) &&
      (!q || `${r.patient_name ?? ''} ${r.mobile_number ?? ''} ${r.enquiry_ref ?? ''}`.toLowerCase().includes(q)) &&
      (!f.category || r.category === f.category) &&
      (!f.urgent || r.is_urgent === (f.urgent === 'true')) &&
      (!f.language || (r.language ?? 'unknown') === f.language) &&
      (!f.state || r.branch_state === f.state) &&
      (!f.city || r.branch_city === f.city) &&
      (!f.status || r.status === f.status) &&
      (!f.type || r.enquiry_type === f.type) &&
      (!f.missing || (f.missing === 'missing' ? r.missing.length > 0 : r.missing.length === 0 && r.status !== 'analysing')) &&
      (!f.gender || r.gender === f.gender) &&
      (!f.age || (r.age !== null && AGE_GROUPS.find((g) => g.value === f.age)!.test(r.age))) &&
      (!f.channel || r.channel === f.channel) &&
      (!f.caller || r.repeat === (f.caller === 'repeat')) &&
      (!f.department || r.department === f.department) &&
      (!f.edited || r.edited === (f.edited === 'yes'))));
  }, [all, filters, date]);

  const loadCall = useCallback(async () => {
    if (!selected) return;
    setLoadingCall(true);
    try {
      setCall(await api<Call>(`/v1/calls/${selected.callId}`).catch(() => null));
    } finally {
      setLoadingCall(false);
    }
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

  const visible = rows.filter((r) => r.section === section);
  const count = (s: Section) => rows.filter((r) => r.section === s).length;

  // A link from Follow-ups (/enquiries?enquiry=<id>) opens that enquiry in its section, once.
  const deepLink = useRef<string | null>(null);
  const linked = useRef(false); // a deep link chose the enquiry: do not replace it with the top one
  useEffect(() => {
    // Read after mount: on an in-app link the address bar is updated only after the first render.
    deepLink.current = new URLSearchParams(window.location.search).get('enquiry');
  }, []);
  useEffect(() => {
    const id = deepLink.current;
    const r = id ? rows.find((x) => x.enquiry_id === id) : null;
    if (!r) return;
    deepLink.current = null;
    linked.current = true;
    setSection(r.section);
    setSelected({ callId: r.call_id, enquiryId: r.enquiry_id });
  }, [rows]);

  // Open the top enquiry of the section when nothing is selected (page open, section switch).
  useEffect(() => {
    if (!selected && !linked.current && visible[0]) setSelected({ callId: visible[0].call_id, enquiryId: visible[0].enquiry_id });
  }, [selected, visible]);

  const switchSection = (s: Section) => {
    linked.current = false;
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
  const pick = (k: keyof typeof filters) => (v: string) => setFilters({ ...filters, [k]: v });
  const applied = Object.entries(filters).filter(([k, v]) => k !== 'search' && v).length + (dateApplied(date) ? 1 : 0);
  const moreApplied = MORE_KEYS.filter((k) => filters[k]).length;
  const cities = distinct(all.filter((r) => !filters.state || r.branch_state === filters.state).map((r) => r.branch_city));

  const today = rows.filter((r) => new Date(r.created_at).toDateString() === new Date().toDateString());
  const languages = new Set(rows.map((r) => r.language).filter(Boolean)).size;

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border px-6 pt-6 pb-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex-1">
            <p className="text-xs font-semibold uppercase tracking-[.14em] text-primary/70">{mode === 'hospital' ? 'Hospital view' : 'Front desk'}</p>
            <h1 className="mt-1 text-[26px] font-semibold tracking-tight">{mode === 'hospital' ? 'Enquiries & transfers' : 'Enquiries'}</h1>
          </div>
          <div className="flex rounded-full bg-muted p-1 text-sm" role="tablist" aria-label="Enquiry sections">
            {(mode === 'hospital' ? HOSPITAL_SECTIONS : SECTIONS).map((s) => (
              <button key={s.key} role="tab" aria-selected={section === s.key} onClick={() => switchSection(s.key)} title={s.hint}
                className={`flex items-center gap-2 rounded-full px-3.5 py-1.5 font-medium transition-colors ${section === s.key ? 'bg-white text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
                {s.label}
                <span className={`rounded-full px-1.5 text-[11px] font-bold tabular-nums ${section === s.key ? (s.key === 'inbox' || (mode === 'hospital' && s.key === 'submitted') ? 'bg-accent text-forest' : 'bg-forest text-white') : 'bg-white text-muted-foreground'}`}>{count(s.key)}</span>
              </button>
            ))}
          </div>
        </div>
        {mode === 'hospital' && (
          <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-5">
            <Stat loading={loading} label="Submitted enquiries" value={count('submitted')} hint="checked and sent by the front desk" tone="lime" />
            <Stat loading={loading} label="Transferred calls" value={count('transferred')} hint="handed to reception by Veda" />
            <Stat loading={loading} label="Appointments" value={rows.filter((r) => r.category === 'book_appointment').length} hint="to confirm with the patient" />
            <Stat loading={loading} label="Urgent" value={rows.filter((r) => r.is_urgent).length} hint="red flags caught on the call" tone={rows.some((r) => r.is_urgent) ? 'danger' : undefined} />
            <Stat loading={loading} label="Languages heard" value={languages} hint={[...new Set(rows.map((r) => r.language).filter(Boolean))].slice(0, 4).join(' · ').toUpperCase() || '—'} />
          </div>
        )}
        {mode === 'staff' && (
          <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-5">
            <Stat loading={loading} label="Waiting to submit" value={count('inbox')} hint="ready for a check" tone="lime" />
            <Stat loading={loading} label="Calls today" value={today.length} hint={`${rows.length} on record`} />
            <Stat loading={loading} label="Urgent" value={rows.filter((r) => r.is_urgent).length} hint="red flags caught" tone={rows.some((r) => r.is_urgent) ? 'danger' : undefined} />
            <Stat loading={loading} label="Handed to reception" value={count('transferred')} hint="warm transfers" />
            <Stat loading={loading} label="Languages heard" value={languages} hint={[...new Set(rows.map((r) => r.language).filter(Boolean))].slice(0, 4).join(' · ').toUpperCase() || '—'} />
          </div>
        )}
        <div className="mt-4 space-y-2">
          <FilterBar active={applied} onClear={() => { setFilters({ ...NO_FILTERS, search: filters.search }); setDate(TODAY); }} shown={rows.length} total={all.length}>
            <DateFilter value={date} onChange={setDate} />
            <FilterSelect label="Category" value={filters.category} onChange={pick('category')} options={CATEGORIES.map((c) => ({ value: c, label: label(c) }))} />
            <FilterSelect label="Language" value={filters.language} onChange={pick('language')}
              options={distinct(all.map((r) => r.language ?? 'unknown')).map((l) => ({ value: l, label: LANG[l] ?? l.toUpperCase() }))} />
            <FilterSelect label="Hospital state" value={filters.state} onChange={(v) => setFilters({ ...filters, state: v, city: '' })} options={distinct(all.map((r) => r.branch_state))} />
            <FilterSelect label="Hospital city" value={filters.city} onChange={pick('city')} options={cities} />
            {mode === 'staff' && (
              <FilterSelect label="Status" value={filters.status} onChange={pick('status')}
                options={(['analysing', 'ready', 'edited', 'submitted', 'failed'] as const).map((v) => ({ value: v, label: label(v) }))} />
            )}
            <FilterSelect label="Urgency" value={filters.urgent} onChange={pick('urgent')} options={[{ value: 'true', label: 'Urgent only' }, { value: 'false', label: 'Routine only' }]} />
            <button onClick={() => setMore(!more)} aria-expanded={more}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${more || moreApplied ? 'border-primary bg-muted text-primary' : 'border-[#a9b8a2] bg-white text-foreground hover:border-primary'}`}>
              {more ? 'Fewer filters' : 'More filters'}{moreApplied ? ` (${moreApplied})` : ''}
            </button>
          </FilterBar>
          {more && (
            <div className="flex flex-wrap items-center gap-2">
              <FilterSelect label="Enquiry type" value={filters.type} onChange={pick('type')} options={distinct(all.map((r) => r.enquiry_type)).map((t) => ({ value: t, label: label(t) }))} />
              <FilterSelect label="Details" value={filters.missing} onChange={pick('missing')} options={[{ value: 'missing', label: 'Missing details' }, { value: 'complete', label: 'All details given' }]} />
              <FilterSelect label="Department / doctor" value={filters.department} onChange={pick('department')} options={distinct(all.map((r) => r.department))} />
              <FilterSelect label="Gender" value={filters.gender} onChange={pick('gender')} options={GENDERS.map((g) => ({ value: g, label: label(g) }))} />
              <FilterSelect label="Age group" value={filters.age} onChange={pick('age')} options={AGE_GROUPS} />
              <FilterSelect label="Came by" value={filters.channel} onChange={pick('channel')} options={[{ value: 'phone', label: 'Phone call' }, { value: 'web', label: 'Website call' }]} />
              <FilterSelect label="Caller" value={filters.caller} onChange={pick('caller')} options={[{ value: 'new', label: 'First-time caller' }, { value: 'repeat', label: 'Repeat caller' }]} />
              {mode === 'staff' && (
                <FilterSelect label="Checked by staff" value={filters.edited} onChange={pick('edited')} options={[{ value: 'yes', label: 'Edited by staff' }, { value: 'no', label: 'Not edited yet' }]} />
              )}
            </div>
          )}
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
      <aside className="flex w-[380px] shrink-0 flex-col border-r border-border bg-white">
        <div className="space-y-2 border-b border-border p-4">
          <div className="relative">
            <Icon name="user" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input className="!pl-9" placeholder="Search name, mobile or ENQ number" value={filters.search} onChange={set('search')} maxLength={100} />
          </div>
        </div>
        {error && <p className="m-4 rounded-xl bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
        <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
          {loading ? (
            <li className="px-2"><ListSkeleton rows={7} /></li>
          ) : (
            <>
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
            </>
          )}
        </ul>
      </aside>
      <section className="min-w-0 flex-1 overflow-y-auto bg-[#fbfcfa]">
        {loading || loadingCall ? (
          <div className="space-y-4 p-6" aria-busy="true" aria-label="Loading enquiry">
            <div className="rounded-2xl border border-border bg-white p-6 space-y-3">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-3.5 w-72" />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <CardSkeleton lines={4} />
              <CardSkeleton lines={4} />
            </div>
          </div>
        ) : call && selected ? (
          <div className="fade-in">
            <EnquiryDetail
              key={`${call.id}:${selected.enquiryId}`}
              call={call}
              enquiryId={selected.enquiryId}
              mode={mode}
              onSelect={(enquiryId) => setSelected({ callId: call.id, enquiryId })}
              onChanged={refresh}
              missing={selectedRow?.missing}
            />
          </div>
        ) : (
          <div className="p-10"><Empty icon={<Icon name="inbox" />} title="Pick an enquiry">Its details, the call recording and the transcript open here.</Empty></div>
        )}
      </section>
      </div>
    </div>
  );
}
