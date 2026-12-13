'use client';

import { useMemo, useState } from 'react';
import { Followup, label } from '@/lib/api';
import { DateFilter, dateApplied, TODAY, DateRange, distinct, FilterBar, FilterSelect, inRange } from './Filters';

const NONE = { search: '', status: '', outcome: '', attention: '', channel: '', tries: '', doctor: '', type: '' };
const NOTICE_TYPE: Record<string, string> = { late: 'Doctor running late', absent: 'Doctor not available', moved: 'Time changed' };

/**
 * Filters for an outreach page (follow-ups, reminders, reports, camps, schedule updates).
 * Returns the calls that pass and the filter bar to show above them. `notice` adds doctor and update-type filters.
 */
export function useOutreachFilters(rows: Followup[], { notice = false } = {}) {
  const [f, setF] = useState(NONE);
  const [date, setDate] = useState<DateRange>(TODAY);
  const set = (k: keyof typeof NONE) => (v: string) => setF({ ...f, [k]: v });
  const doctorOf = (r: Followup) => r.notice?.doctor || r.notice?.department || null;

  const shown = useMemo(() => {
    const q = f.search.trim().toLowerCase();
    return rows.filter((r) =>
      inRange(r.due_at, date) &&
      (!q || `${r.patient_name ?? ''} ${r.phone.slice(-4)} ${r.reason}`.toLowerCase().includes(q)) &&
      (!f.status || r.status === f.status) &&
      (!f.outcome || (r.outcome ?? 'none') === f.outcome) &&
      (!f.attention || r.needs_attention === (f.attention === 'yes')) &&
      (!f.channel || (r.channel === 'browser' ? 'browser' : 'phone') === f.channel) &&
      (!f.tries || (f.tries === 'retried' ? r.attempts > 1 : r.attempts <= 1)) &&
      (!f.doctor || doctorOf(r) === f.doctor) &&
      (!f.type || r.notice?.type === f.type));
  }, [rows, f, date]);

  const active = Object.entries(f).filter(([k, v]) => k !== 'search' && v).length + (dateApplied(date) ? 1 : 0);
  const bar = (
    <div className="space-y-2">
      <input className="!w-full max-w-sm" placeholder="Search name, last 4 digits of mobile, or reason" value={f.search}
        onChange={(e) => set('search')(e.target.value)} maxLength={60} />
      <FilterBar active={active} onClear={() => { setF({ ...NONE, search: f.search }); setDate(TODAY); }} shown={shown.length} total={rows.length}>
        <DateFilter label="Call date" value={date} onChange={setDate} />
        <FilterSelect label="Call status" value={f.status} onChange={set('status')} options={distinct(rows.map((r) => r.status)).map((s) => ({ value: s, label: label(s) }))} />
        <FilterSelect label="Patient's answer" value={f.outcome} onChange={set('outcome')}
          options={distinct(rows.map((r) => r.outcome ?? 'none')).map((o) => ({ value: o, label: o === 'none' ? 'No answer yet' : label(o) }))} />
        <FilterSelect label="Attention" value={f.attention} onChange={set('attention')} options={[{ value: 'yes', label: 'Needs attention' }, { value: 'no', label: 'No action needed' }]} />
        {notice && (
          <>
            <FilterSelect label="Doctor / department" value={f.doctor} onChange={set('doctor')} options={distinct(rows.map(doctorOf))} />
            <FilterSelect label="Update" value={f.type} onChange={set('type')} options={Object.entries(NOTICE_TYPE).map(([value, l]) => ({ value, label: l }))} />
          </>
        )}
        <FilterSelect label="Tries" value={f.tries} onChange={set('tries')} options={[{ value: 'first', label: 'Reached on first try' }, { value: 'retried', label: 'Needed more tries' }]} />
        <FilterSelect label="Call type" value={f.channel} onChange={set('channel')} options={[{ value: 'phone', label: 'Phone call' }, { value: 'browser', label: 'Browser test' }]} />
      </FilterBar>
    </div>
  );
  return { shown, bar, filtered: active > 0 || !!f.search.trim() };
}
