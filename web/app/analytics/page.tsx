'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, label } from '@/lib/api';
import { CATEGORIES } from '@/lib/fields';
import { Skeleton, Spinner, useAfter, WakeNotice } from '@/components/Loading';

type Totals = { calls: number; enquiries: number; submitted: number; urgent: number; transferred: number; avg_duration: number };
type Bucket = { bucket: string; calls: number; medical: number; admin: number; submitted: number; urgent: number; avg_duration: number };
type Count = { key: string; count: number };
type Data = {
  period: 'day' | 'month';
  current: Totals;
  previous: Totals;
  series: Bucket[];
  heatmap: { dow: number; hour: number; calls: number }[];
  lengths: { label: string; calls: number }[];
  categories: Count[];
  languages: Count[];
  departments: Count[];
  branches: Count[];
};

// dataviz reference palette (validated): categorical slots in fixed order + one-hue blue ramp for magnitude.
const CAT = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100'];
const RAMP = ['#f4f8fe', '#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#256abf', '#1c5cab', '#104281'];
const LANG: Record<string, string> = { en: 'English', hi: 'Hindi', mixed: 'Hinglish' };
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOURS = Array.from({ length: 17 }, (_, i) => i + 7); // 07:00 - 23:00
const AXIS = { fontSize: 12, fill: 'var(--muted-foreground)' };

// True until the first response arrives: every Card shows a placeholder instead of an empty chart.
const Pending = createContext(false);

const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0);
const mins = (s: number) => `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;

export default function Analytics() {
  const [period, setPeriod] = useState<'day' | 'month'>('day');
  const [category, setCategory] = useState('');
  const [language, setLanguage] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const waking = useAfter(!data, 5000);

  useEffect(() => {
    const qs = new URLSearchParams({ period, category, language });
    let stale = false; // a newer filter choice replaced this request
    setLoading(true);
    api<Data>(`/v1/analytics?${qs}`)
      .then((d) => !stale && (setData(d), setError(null)))
      .catch((e) => !stale && setError(`Cannot reach the api: ${e.message}`))
      .finally(() => !stale && setLoading(false));
    return () => { stale = true; };
  }, [period, category, language]);

  const fmt = (b: string) => new Date(b).toLocaleDateString('en-IN', period === 'day' ? { day: 'numeric', month: 'short' } : { month: 'short', year: '2-digit' });
  const range = period === 'day' ? 'last 30 days' : 'last 12 months';
  const prevLabel = period === 'day' ? 'vs previous 30 days' : 'vs previous 12 months';
  const c = data?.current;
  const p = data?.previous;

  return (
    <div className="h-full overflow-y-auto bg-muted/40">
      <div className="mx-auto max-w-7xl space-y-4 p-6">
        {/* Header + filters in one row */}
        <div className="flex flex-wrap items-end gap-3">
          <div className="mr-auto">
            <h1 className="text-xl font-semibold">Analytics</h1>
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              Voice assistant performance · {range} · IST
              {loading && data && <Spinner className="text-primary" />}
            </p>
          </div>
          <Filter label="Category">
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {CATEGORIES.map((k) => <option key={k} value={k}>{label(k)}</option>)}
            </select>
          </Filter>
          <Filter label="Language">
            <select value={language} onChange={(e) => setLanguage(e.target.value)}>
              <option value="">All languages</option>
              {Object.entries(LANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Filter>
          <Filter label="Group by">
            <div className="seg" role="tablist">
              {(['day', 'month'] as const).map((k) => (
                <button key={k} role="tab" aria-selected={period === k} onClick={() => setPeriod(k)}>
                  {k === 'day' ? 'Day' : 'Month'}
                </button>
              ))}
            </div>
          </Filter>
        </div>
        {error && <p className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        {!data && (waking || error) && <WakeNotice />}

        {/* KPIs */}
        <Pending.Provider value={!data}>
        <div aria-busy={loading} className={`space-y-4 transition-opacity ${loading && data ? 'opacity-60' : ''}`}>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
          <Kpi name="Total calls" value={c?.calls} delta={c && p && change(c.calls, p.calls)} hint={prevLabel} />
          <Kpi name="Enquiries captured" value={c?.enquiries} delta={c && p && change(c.enquiries, p.enquiries)} hint={prevLabel} />
          <Kpi name="Submission rate" value={c && `${pct(c.submitted, c.enquiries).toFixed(0)}%`} delta={c && p && points(pct(c.submitted, c.enquiries), pct(p.submitted, p.enquiries))} hint={prevLabel} />
          <Kpi name="Urgent calls" value={c && `${pct(c.urgent, c.calls).toFixed(1)}%`} sub={c && `${c.urgent} flagged`} delta={c && p && points(pct(c.urgent, c.calls), pct(p.urgent, p.calls), true)} hint={prevLabel} />
          <Kpi name="Transferred to staff" value={c && `${pct(c.transferred, c.calls).toFixed(1)}%`} sub={c && `${c.transferred} calls`} delta={c && p && points(pct(c.transferred, c.calls), pct(p.transferred, p.calls), true)} hint={prevLabel} />
          <Kpi name="Avg call length" value={c && mins(c.avg_duration)} delta={c && p && change(c.avg_duration, p.avg_duration, true)} hint={prevLabel} />
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Enquiries over time" desc={`Medical vs admin enquiries per ${period}`} className="lg:col-span-2">
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={data?.series ?? []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="bucket" tickFormatter={fmt} tick={AXIS} tickLine={false} axisLine={false} minTickGap={16} />
                <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip cursor={{ fill: 'var(--muted)' }} content={<Tip fmt={fmt} />} />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                <Bar isAnimationActive={false} dataKey="medical" name="Medical" stackId="a" fill={CAT[0]} stroke="var(--card)" strokeWidth={1} />
                <Bar isAnimationActive={false} dataKey="admin" name="Admin" stackId="a" fill={CAT[1]} stroke="var(--card)" strokeWidth={1} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Card>

          <Card title="Calls by language" desc="Language the caller spoke">
            <Donut rows={(data?.languages ?? []).map((r) => ({ ...r, key: LANG[r.key] ?? label(r.key) }))} />
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Busiest hours" desc="Calls by weekday and hour of day (IST)" className="lg:col-span-2">
            <Heatmap cells={data?.heatmap ?? []} />
          </Card>
          <Card title="Enquiries by category" desc="What callers asked for">
            <HBars rows={(data?.categories ?? []).map((r) => ({ ...r, key: label(r.key) }))} />
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Call length" desc="Number of calls by duration">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={data?.lengths ?? []} margin={{ top: 16, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} />
                <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip cursor={{ fill: 'var(--muted)' }} content={<Tip />} />
                <Bar isAnimationActive={false} dataKey="calls" name="Calls" fill={CAT[0]} radius={[4, 4, 0, 0]} label={{ position: 'top', fontSize: 11, fill: 'var(--muted-foreground)' }} />
              </BarChart>
            </ResponsiveContainer>
          </Card>
          <Card title="Appointments by department" desc="Booking requests per department">
            <HBars rows={data?.departments ?? []} />
          </Card>
          <Card title="Requests by branch" desc="City the caller chose">
            <HBars rows={data?.branches ?? []} />
          </Card>
        </div>

        <Card title="Breakdown" desc={`Every ${period} in the ${range}, newest first`}>
          <div className="max-h-96 overflow-y-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                <tr>{['Date', 'Calls', 'Medical', 'Admin', 'Submitted', 'Urgent', 'Avg length'].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody>
                {[...(data?.series ?? [])].reverse().map((b) => (
                  <tr key={b.bucket} className="border-t border-border tabular-nums hover:bg-muted/50">
                    <td className="px-4 py-2">{fmt(b.bucket)}</td>
                    <td className="px-4 py-2">{b.calls}</td>
                    <td className="px-4 py-2">{b.medical}</td>
                    <td className="px-4 py-2">{b.admin}</td>
                    <td className="px-4 py-2">{b.submitted}</td>
                    <td className="px-4 py-2">{b.urgent}</td>
                    <td className="px-4 py-2">{b.avg_duration ? mins(b.avg_duration) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        </div>
        </Pending.Provider>
      </div>
    </div>
  );
}

type Delta = { text: string; good: boolean | null } | null;

// % change for counts. `lowerIsBetter` flips which direction is good.
function change(cur: number, prev: number, lowerIsBetter = false): Delta {
  if (!prev) return null;
  const d = ((cur - prev) / prev) * 100;
  return { text: `${d >= 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(0)}%`, good: Math.round(d) === 0 ? null : (d > 0) !== lowerIsBetter };
}

// Percentage-point change for rates.
function points(cur: number, prev: number, lowerIsBetter = false): Delta {
  if (!prev && !cur) return null;
  const d = cur - prev;
  return { text: `${d >= 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(1)} pts`, good: Math.abs(d) < 0.05 ? null : (d > 0) !== lowerIsBetter };
}

function Filter({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block w-44 text-xs font-medium text-muted-foreground">
      {label}
      <div className="mt-1 text-sm font-normal text-foreground">{children}</div>
    </label>
  );
}

function Card({ title, desc, className = '', children }: { title: string; desc: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={`rounded-xl border border-border bg-card p-5 shadow-sm ${className}`}>
      <h2 className="font-semibold">{title}</h2>
      <p className="mb-4 text-sm text-muted-foreground">{desc}</p>
      {useContext(Pending) ? <Skeleton className="h-48 w-full" /> : children}
    </section>
  );
}

function Kpi({ name, value, sub, delta, hint }: { name: string; value?: string | number; sub?: string | null; delta?: Delta | 0 | undefined; hint: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <p className="text-sm text-muted-foreground">{name}</p>
      {value === undefined ? (
        <>
          <Skeleton className="mt-3 h-8 w-20" />
          <Skeleton className="mt-3 h-3 w-28" />
        </>
      ) : (
      <>
      <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {delta ? (
          <span className={delta.good === null ? '' : delta.good ? 'font-medium text-emerald-700' : 'font-medium text-red-700'}>{delta.text}</span>
        ) : (
          <span>No earlier data</span>
        )}{' '}
        {delta ? hint : ''}
        {sub && <span className="block">{sub}</span>}
      </p>
      </>
      )}
    </div>
  );
}

function Tip({ active, payload, label: l, fmt }: { active?: boolean; payload?: any[]; label?: string; fmt?: (b: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium">{fmt && l ? fmt(l) : l}</p>
      {payload.map((s) => (
        <p key={s.dataKey} className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full" style={{ background: s.color ?? s.fill }} />
          <span className="text-muted-foreground">{s.name}</span>
          <span className="ml-auto pl-4 font-medium tabular-nums">{s.value}</span>
        </p>
      ))}
    </div>
  );
}

function Donut({ rows }: { rows: Count[] }) {
  const total = rows.reduce((a, r) => a + r.count, 0);
  return (
    <div>
      <div className="relative h-48">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie isAnimationActive={false} data={rows} dataKey="count" nameKey="key" innerRadius="62%" outerRadius="92%" paddingAngle={2} stroke="var(--card)" strokeWidth={2}>
              {rows.map((r, i) => <Cell key={r.key} fill={CAT[i % CAT.length]} />)}
            </Pie>
            <Tooltip content={<Tip />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div><p className="text-2xl font-semibold tabular-nums">{total}</p><p className="text-xs text-muted-foreground">calls</p></div>
        </div>
      </div>
      <ul className="mt-4 space-y-2 text-sm">
        {rows.map((r, i) => (
          <li key={r.key} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: CAT[i % CAT.length] }} />
            {r.key}
            <span className="ml-auto tabular-nums text-muted-foreground">{r.count} · {pct(r.count, total).toFixed(0)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function HBars({ rows }: { rows: Count[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  const total = rows.reduce((a, r) => a + r.count, 0);
  if (!rows.length) return <p className="text-sm text-muted-foreground">No data for these filters.</p>;
  return (
    <ul className="space-y-3 text-sm">
      {rows.slice(0, 8).map((r) => (
        <li key={r.key}>
          <div className="flex justify-between gap-2">
            <span className="truncate">{r.key}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{r.count} · {pct(r.count, total).toFixed(0)}%</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-muted">
            <div className="h-2 rounded-full" style={{ width: `${(r.count / max) * 100}%`, background: CAT[0] }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Heatmap({ cells }: { cells: { dow: number; hour: number; calls: number }[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const at = new Map(cells.map((c) => [`${c.dow}-${c.hour}`, c.calls]));
  const max = Math.max(1, ...cells.map((c) => c.calls));
  const step = (v: number) => (v ? 1 + Math.min(RAMP.length - 2, Math.floor((v / max) * (RAMP.length - 1))) : 0);
  return (
    <div>
      <p className="mb-2 h-4 text-xs text-muted-foreground">{hover ?? 'Hover a cell for details'}</p>
      <div className="overflow-x-auto">
        <div className="grid min-w-[560px] gap-0.5" style={{ gridTemplateColumns: `40px repeat(${HOURS.length}, 1fr)` }} onMouseLeave={() => setHover(null)}>
          {DAYS.map((d, di) => [
            <span key={d} className="self-center text-xs text-muted-foreground">{d}</span>,
            ...HOURS.map((h) => {
              const v = at.get(`${di + 1}-${h}`) ?? 0;
              const s = step(v);
              return (
                <div key={`${d}-${h}`} onMouseEnter={() => setHover(`${d} ${h}:00–${h + 1}:00 · ${v} calls`)}
                  className="grid h-8 place-items-center rounded-sm text-[11px] tabular-nums hover:ring-2 hover:ring-foreground/40"
                  style={{ background: RAMP[s], color: s >= 4 ? '#fff' : 'var(--foreground)' }}>
                  {v || ''}
                </div>
              );
            }),
          ])}
          <span />
          {HOURS.map((h) => <span key={h} className="pt-1 text-center text-[11px] text-muted-foreground">{h % 2 ? '' : `${h}`}</span>)}
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
        Fewer
        <div className="flex">{RAMP.slice(1).map((c) => <span key={c} className="h-2.5 w-5" style={{ background: c }} />)}</div>
        More
      </div>
    </div>
  );
}
