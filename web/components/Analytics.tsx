'use client';

import { api, timeAgo } from '@/lib/api';
import { useEffect, useState } from 'react';
import { LANG } from './Filters';
import { Bars, C, ChartCard, Donut, HBars, Heatmap, Legend, LineChart, Sankey, URGENT } from './charts';
import { Skeleton } from './ui';

type D = { label: string; value: number; sub?: string };
export type Range = '24h' | '7d' | '30d' | '12m' | 'custom';
/** The chosen period: a preset, or custom From–To dates (YYYY-MM-DD, India time, both days included). */
export type Period = { range: Range; from: string; to: string };
export const periodQuery = (p: Period) => `range=${p.range}${p.range === 'custom' ? `&from=${p.from}&to=${p.to}` : ''}`;
export type Tab = 'operations' | 'patients' | 'clinical';
type A = {
  range: Range; from: string | null; to: string | null; refreshed_at: string; buckets: string[];
  operations: {
    kpi: { calls: number; outbound: number; avg_seconds: number; admin_pct: number; medical_pct: number; admin: number; medical: number; peak: { day: string; band: string; calls: number } | null; solo_pct: number };
    over_time: Record<string, any>[]; heatmap: { days: string[]; bands: string[]; cells: number[][] }; duration: D[];
    categories: D[]; medical: D[]; admin: D[]; languages: D[]; outcomes: D[];
  };
  patients: {
    kpi: { callers: number; one_time_pct: number; age_band: string | null; age_band_pct: number; over60_pct: number; family_pct: number };
    repeat: Record<string, any>[]; frequent: D[]; ages: D[]; gender: D[]; for_whom: D[]; cities: D[]; journey: { from: string; to: string; value: number }[];
  };
  clinical: {
    kpi: { clinical_pct: number; clinical: number; top_family: D | null; red_flags: number; recovering_pct: number; followups: number };
    families: D[]; symptom_series: string[]; symptom_time: Record<string, any>[]; symptoms: D[]; departments: D[]; mix: D[];
    redirected: D[]; red_flags: { reason: string; at: string; language: string | null }[]; appointments: D[]; followup_outcomes: D[]; notice_outcomes: D[];
  };
};

const RANGE_TEXT: Record<Exclude<Range, 'custom'>, string> = { '24h': 'last 24 hours', '7d': 'last 7 days', '30d': 'last 30 days', '12m': 'last 12 months' };
const fmtDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const rangeText = (a: Pick<A, 'range' | 'from' | 'to'>) =>
  a.range === 'custom' && a.from && a.to ? (a.from === a.to ? fmtDay(a.from) : `${fmtDay(a.from)} – ${fmtDay(a.to)}`) : RANGE_TEXT[a.range as Exclude<Range, 'custom'>] ?? RANGE_TEXT['30d'];
const sum = (d: D[]) => d.reduce((s, x) => s + x.value, 0);
const mins = (s: number) => `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;

function Kpi({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint: string; tone?: 'forest' | 'danger' }) {
  const cls = tone === 'forest' ? 'border-forest bg-forest text-white' : tone === 'danger' ? 'border-destructive/25 bg-destructive/5' : 'border-border bg-white';
  return (
    <div className={`rounded-2xl border p-5 ${cls}`}>
      <p className={`text-[11px] font-semibold uppercase tracking-[.12em] ${tone === 'forest' ? 'text-accent' : 'text-muted-foreground'}`}>{label}</p>
      <p className="mt-2 text-[32px] font-semibold leading-none tracking-tight tabular-nums">{value}</p>
      <p className={`mt-2 text-xs ${tone === 'forest' ? 'text-white/65' : 'text-muted-foreground'}`}>{hint}</p>
    </div>
  );
}

const todayIst = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/** Today, as a one-day custom period: Insights opens on it. */
export const todayPeriod = (): Period => { const t = todayIst(); return { range: 'custom', from: t, to: t }; };
const isToday = (p: Period) => p.range === 'custom' && p.from === todayIst() && p.to === todayIst();

export function RangePicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const today = todayIst();
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <div className="flex rounded-full border border-[#a9b8a2] bg-white p-1 text-xs font-semibold shadow-[0_1px_2px_rgb(15_31_16/.08)]" role="group" aria-label="Date range">
        <button aria-pressed={isToday(value)} onClick={() => onChange(todayPeriod())}
          className={`rounded-full px-3 py-1.5 transition ${isToday(value) ? 'bg-forest text-white' : 'text-muted-foreground hover:text-foreground'}`}>Today</button>
        {(['24h', '7d', '30d', '12m', 'custom'] as Range[]).map((r) => (
          <button key={r} aria-pressed={value.range === r && !isToday(value)}
            onClick={() => onChange(r === 'custom'
              ? isToday(value) ? { range: r, from: new Date(Date.parse(today) - 6 * 86_400_000).toISOString().slice(0, 10), to: today } : { range: r, from: value.from || new Date(Date.parse(today) - 29 * 86_400_000).toISOString().slice(0, 10), to: value.to || today }
              : { ...value, range: r })}
            className={`rounded-full px-3 py-1.5 transition ${r === 'custom' ? '' : 'uppercase'} ${value.range === r && !isToday(value) ? 'bg-forest text-white' : 'text-muted-foreground hover:text-foreground'}`}>
            {r === '12m' ? '12 months' : r === 'custom' ? 'Custom' : r}
          </button>
        ))}
      </div>
      {value.range === 'custom' && !isToday(value) && (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="date" className="filter-control filter-active" aria-label="From date" value={value.from} max={value.to || today}
            onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} />
          to
          <input type="date" className="filter-control filter-active" aria-label="To date" value={value.to} min={value.from} max={today}
            onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} />
        </span>
      )}
    </div>
  );
}

/** Plain-English findings drawn from the numbers, so the overview reads like a short report. */
function findings(a: A) {
  const o = a.operations, p = a.patients, c = a.clinical;
  const out: { icon: string; title: string; text: string; tone?: 'danger' }[] = [];
  if (o.kpi.peak) out.push({ icon: 'clock', title: `Busiest: ${o.kpi.peak.day} ${o.kpi.peak.band} h`, text: `${o.kpi.peak.calls} calls came in this slot. Keep an extra person at reception then.` });
  if (o.kpi.calls) out.push({ icon: 'check', title: `${o.kpi.solo_pct}% needed no staff`, text: `Veda finished ${o.outcomes[0].value} of ${o.kpi.calls} calls on its own, about ${Math.round((o.outcomes[0].value * o.kpi.avg_seconds) / 60)} minutes of phone time saved.` });
  if (o.medical[0]) out.push({ icon: 'hospital', title: `${o.medical[0].label} is most asked`, text: `${o.medical[0].value} of ${o.kpi.medical} medical requests. Check that department has enough slots.` });
  const nonEn = o.languages.filter((l) => l.label !== 'en').reduce((s, l) => s + l.value, 0);
  if (o.kpi.calls) out.push({ icon: 'globe', title: `${Math.round((nonEn * 100) / o.kpi.calls)}% spoke an Indian language`, text: `Hindi, Hinglish and regional-language callers were answered in their own language.` });
  if (p.kpi.family_pct) out.push({ icon: 'user', title: `${p.kpi.family_pct}% called for family`, text: 'Parents and children are often booked by someone else. Reminders should go to the caller too.' });
  if (c.kpi.red_flags) out.push({ icon: 'alert', title: `${c.kpi.red_flags} emergenc${c.kpi.red_flags === 1 ? 'y' : 'ies'} caught`, text: 'Veda stopped the call and told the caller to dial 108 / 112 at once.', tone: 'danger' });
  if (c.kpi.top_family) out.push({ icon: 'spark', title: `Top symptoms: ${c.kpi.top_family.label}`, text: `${c.kpi.top_family.value} mentions. Useful for planning doctors and health camps.` });
  return out.slice(0, 6);
}

/** Overview body: findings, the trend, how calls ended, the journey and top demand. */
export function OverviewMore({ period, Icon }: { period: Period; Icon: (p: { name: string; className?: string }) => React.ReactNode }) {
  const [a, setA] = useState<A | null>(null);
  const [loading, setLoading] = useState(true);
  const q = periodQuery(period);
  useEffect(() => {
    let live = true;
    setLoading(true);
    api<A>(`/v1/insights/analytics?${q}`)
      .then((r) => live && setA(r))
      .catch(() => {})
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [q]);
  if (loading || !a) {
    return (
      <div className="mt-6 space-y-4" aria-busy="true" aria-label="Loading analytics">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-3 rounded-2xl border border-border bg-white p-4">
              <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1 space-y-2 pt-0.5">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-full" />
              </div>
            </div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="rounded-2xl border border-border bg-white p-5 space-y-4">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-52 w-full rounded-xl" />
          </div>
          <div className="rounded-2xl border border-border bg-white p-5 space-y-4">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="mx-auto h-44 w-44 rounded-full" />
          </div>
        </div>
      </div>
    );
  }
  const o = a.operations, when = rangeText(a);
  const f = findings(a);
  return (
    <div className="fade-in mt-6 space-y-4">
      {!!f.length && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">What the calls are telling you <span className="text-sm font-normal text-muted-foreground">· {when}</span></h2>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {f.map((x) => (
              <div key={x.title} className={`flex gap-3 rounded-2xl border p-4 ${x.tone === 'danger' ? 'border-destructive/25 bg-destructive/5' : 'border-border bg-white'}`}>
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${x.tone === 'danger' ? 'bg-destructive text-white' : 'bg-accent/60 text-forest'}`}><Icon name={x.icon} className="h-5 w-5" /></span>
                <div><p className="font-semibold">{x.title}</p><p className="mt-0.5 text-sm text-muted-foreground">{x.text}</p></div>
              </div>
            ))}
          </div>
        </section>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <ChartCard title="Calls over time" sub={when} empty={!o.kpi.calls && !o.kpi.outbound}>
          <div className="mb-3"><Legend items={[{ label: 'Inbound', color: C[0] }, { label: 'Outbound', color: C[1] }]} /></div>
          <LineChart data={o.over_time} series={['Inbound', 'Outbound']} height={220} />
        </ChartCard>
        <ChartCard title="How each call ended" sub={`${o.kpi.solo_pct}% finished by Veda`} empty={!o.kpi.calls}>
          <Donut data={o.outcomes} colors={[C[0], C[1], URGENT]} center="Calls" size={160} />
        </ChartCard>
      </div>
      <ChartCard title="Patient journey" sub="How patients reached Veda → what they needed → where it ended" empty={!a.patients.journey.length}>
        <Sankey links={a.patients.journey} colors={JOURNEY_COLORS} height={260}
          columns={[['Phone line', 'Website'], ['Medical', 'Admin', 'Emergency', 'No request'], ['Sent to hospital', 'Waiting for review', 'Handed to reception', 'Told to call 108', 'Ended early']]} />
      </ChartCard>
      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard title="Busy hours" sub="Inbound calls by day and time (IST)" className="lg:col-span-2" empty={!o.kpi.calls}><Heatmap {...o.heatmap} /></ChartCard>
        <ChartCard title="Top requests" sub={when} empty={!o.categories.length}><HBars data={o.categories} /></ChartCard>
      </div>
    </div>
  );
}

export default function Analytics({ tab, period }: { tab: Tab; period: Period }) {
  const [a, setA] = useState<A | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const q = periodQuery(period);
  useEffect(() => {
    let live = true;
    setLoading(true);
    const load = (initial: boolean) =>
      api<A>(`/v1/insights/analytics?${q}`)
        .then((r) => live && (setA(r), setErr(null)))
        .catch((e) => live && setErr((e as Error).message))
        .finally(() => { if (live && initial) setLoading(false); });
    load(true);
    const t = setInterval(() => load(false), 30_000);
    return () => { live = false; clearInterval(t); };
  }, [q]);

  if (err) return <p className="mt-6 rounded-2xl bg-destructive/5 p-4 text-sm text-[#a8201a]">{err}</p>;
  if (loading || !a) {
    return (
      <div className="mt-6 space-y-4" aria-busy="true" aria-label="Loading analytics">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={`rounded-2xl border p-5 ${i === 0 ? 'border-forest bg-forest' : 'border-border bg-white'}`}>
              <Skeleton dark={i === 0} className="h-3 w-24" />
              <Skeleton dark={i === 0} className="mt-3 h-8 w-20" />
              <Skeleton dark={i === 0} className="mt-3 h-3 w-36" />
            </div>
          ))}
        </div>
        <div className="rounded-2xl border border-border bg-white p-5 space-y-4">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="rounded-2xl border border-border bg-white p-5 space-y-4">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-48 w-full rounded-xl" />
            </div>
          ))}
        </div>
      </div>
    );
  }
  const when = rangeText(a);

  return (
    <div className="fade-in mt-6 space-y-4">
      {tab === 'operations' && <Operations o={a.operations} when={when} />}
      {tab === 'patients' && <Patients p={a.patients} when={when} />}
      {tab === 'clinical' && <Clinical c={a.clinical} when={when} />}
      <p className="flex items-center gap-2 pt-2 text-xs text-muted-foreground">
        <span className="h-1.5 w-1.5 rounded-full bg-ok" /> Last refresh {new Date(a.refreshed_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} IST · figures follow the chosen range · refreshes every 30 s
      </p>
    </div>
  );
}

function Operations({ o, when }: { o: A['operations']; when: string }) {
  const k = o.kpi;
  const longest = [...o.duration].sort((x, y) => y.value - x.value)[0];
  return (
    <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Kpi tone="forest" label="Calls handled" value={k.calls} hint={`${k.outbound} outbound calls too · ${when}`} />
        <Kpi label="Average call" value={mins(k.avg_seconds)} hint={`most common: ${longest?.value ? longest.label : '—'}`} />
        <Kpi label="Admin vs medical" value={`${k.admin_pct}% · ${k.medical_pct}%`} hint={`${k.admin} admin · ${k.medical} medical requests`} />
        <Kpi label="Peak slot" value={k.peak ? <>{k.peak.day} <span className="text-2xl">{k.peak.band} h</span></> : '—'} hint={k.peak ? `${k.peak.calls} calls in that slot` : 'no calls yet'} />
      </div>
      <ChartCard title="Calls over time" sub={`Inbound calls Veda answered and outbound calls it made · ${when}`} empty={!k.calls && !k.outbound}>
        <div className="mb-3"><Legend items={[{ label: 'Inbound', color: C[0] }, { label: 'Outbound (follow-ups, schedule updates)', color: C[1] }]} /></div>
        <LineChart data={o.over_time} series={['Inbound', 'Outbound']} />
      </ChartCard>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <ChartCard title="Busy hours" sub="Inbound calls by day and time of day (IST) — plan reception staff here" badge={k.peak ? `Peak ${k.peak.day} ${k.peak.band} h` : undefined} empty={!k.calls}>
          <Heatmap {...o.heatmap} />
        </ChartCard>
        <ChartCard title="How each call ended" sub={`${k.solo_pct}% finished by Veda with no staff time`} empty={!k.calls}>
          <Donut data={o.outcomes} colors={[C[0], C[1], URGENT]} center="Calls" />
        </ChartCard>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Call length" sub="Each call, grouped by minutes" empty={!k.calls}><Bars data={o.duration} highlight /></ChartCard>
        <ChartCard title="What callers wanted" sub="Request types, admin and medical together" empty={!o.categories.length}><Donut data={o.categories} center="Requests" /></ChartCard>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard title="Medical requests by department" sub={when} badge={o.medical[0] ? `Top · ${o.medical[0].label}` : undefined} empty={!o.medical.length}><HBars data={o.medical} /></ChartCard>
        <ChartCard title="Admin requests" sub={when} badge={o.admin[0] ? `Top · ${o.admin[0].label}` : undefined} empty={!o.admin.length}><HBars data={o.admin} color={C[1]} /></ChartCard>
        <ChartCard title="Languages callers spoke" sub="Veda answered each in the same language" empty={!o.languages.length}>
          <HBars data={o.languages.map((l) => ({ ...l, label: LANG[l.label] ?? l.label }))} color={C[3]} />
        </ChartCard>
      </div>
    </>
  );
}

const JOURNEY_COLORS: Record<string, string> = {
  'Phone line': C[0], Website: C[1], Medical: C[2], Admin: C[3], Emergency: URGENT, 'No request': '#9aa79a',
  'Sent to hospital': C[0], 'Waiting for review': C[4], 'Handed to reception': C[1], 'Told to call 108': URGENT, 'Ended early': '#9aa79a',
};

function Patients({ p, when }: { p: A['patients']; when: string }) {
  const k = p.kpi;
  const keys = ['One-time', '2–3 calls', '4–6 calls', '7+ calls'];
  return (
    <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Kpi tone="forest" label="Unique callers" value={k.callers} hint={`${k.one_time_pct}% called only once · ${when}`} />
        <Kpi label="Most common age" value={k.age_band ? `${k.age_band} yrs` : '—'} hint={k.age_band ? `${k.age_band_pct}% of callers with a date of birth` : 'no dates of birth yet'} />
        <Kpi label="Aged 60+" value={`${k.over60_pct}%`} hint="of patients with a date of birth" />
        <Kpi label="Calling for family" value={`${k.family_pct}%`} hint="booked for a parent, child or spouse" />
      </div>
      <ChartCard title="Patient journey" sub="How patients reached Veda → what they needed → where it ended" badge={`${k.callers} callers`} empty={!p.journey.length}>
        <Sankey links={p.journey} colors={JOURNEY_COLORS}
          columns={[['Phone line', 'Website'], ['Medical', 'Admin', 'Emergency', 'No request'], ['Sent to hospital', 'Waiting for review', 'Handed to reception', 'Told to call 108', 'Ended early']]} />
      </ChartCard>
      <ChartCard title="Repeat callers" sub={`Callers grouped by how often they called · ${when}`} empty={!k.callers}>
        <div className="mb-3"><Legend items={keys.map((l, i) => ({ label: l, color: C[i] }))} /></div>
        <Bars data={p.repeat} keys={keys} />
      </ChartCard>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Patients by age" sub="From the date of birth given on the call" badge={k.age_band ? `${k.age_band} yrs peak` : undefined} empty={!sum(p.ages)}><Bars data={p.ages} highlight /></ChartCard>
        <ChartCard title="Who the call was for" sub="Many Indian callers book for a parent or child" empty={!p.for_whom.length}><Donut data={p.for_whom} center="Patients" /></ChartCard>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard title="Most frequent callers" sub={`Most calls · ${when}`} empty={!p.frequent.length}><HBars data={p.frequent} /></ChartCard>
        <ChartCard title="Gender" sub="As told on the call" empty={!p.gender.length}><Donut data={p.gender} colors={[C[1], C[2], C[3]]} center="Patients" size={150} /></ChartCard>
        <ChartCard title="Branch city asked for" sub="Where patients want to be seen" empty={!p.cities.length}><HBars data={p.cities} color={C[3]} /></ChartCard>
      </div>
    </>
  );
}

function Clinical({ c, when }: { c: A['clinical']; when: string }) {
  const k = c.kpi;
  return (
    <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Kpi tone="forest" label="Clinical share" value={`${k.clinical_pct}%`} hint={`${k.clinical} calls about a health problem`} />
        <Kpi label="Top symptom group" value={<span className="text-[26px]">{k.top_family?.label ?? '—'}</span>} hint={k.top_family ? `${k.top_family.value} mentions · ${when}` : 'no symptoms yet'} />
        <Kpi tone={k.red_flags ? 'danger' : undefined} label="Emergencies caught" value={k.red_flags} hint="told to call 108 / 112 at once" />
        <Kpi label="Recovering after visit" value={k.followups ? `${k.recovering_pct}%` : '—'} hint={k.followups ? `of ${k.followups} follow-up calls` : 'no follow-ups yet'} />
      </div>
      <ChartCard title="Symptoms over time" sub={`Top symptom groups, one line each · ${when}`} empty={!c.symptom_series.length}>
        <div className="mb-3"><Legend items={c.symptom_series.map((s, i) => ({ label: s, color: C[i] }))} /></div>
        <LineChart data={c.symptom_time} series={c.symptom_series} />
      </ChartCard>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Symptom groups" sub="Symptoms grouped by body system (English and Hindi words)" badge={k.top_family ? `Top · ${k.top_family.label}` : undefined} empty={!c.families.length}><Bars data={c.families} highlight /></ChartCard>
        <ChartCard title="Common symptoms" sub="As the patient said them" empty={!c.symptoms.length}><HBars data={c.symptoms} color={C[2]} /></ChartCard>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard title="Medical vs admin" sub="Every inbound call" empty={!sum(c.mix)}><Donut data={c.mix} colors={[C[2], C[3], '#9aa79a']} center="Calls" size={150} /></ChartCard>
        <ChartCard title="Sent to a person" sub="Where Veda passed the patient on" badge="Safety">
          <ul className="space-y-3">
            {c.redirected.map((r, i) => (
              <li key={r.label} className="flex items-center gap-3 rounded-xl bg-muted/60 px-4 py-3 text-sm">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: i === 0 ? URGENT : C[i] }} />{r.label}<b className="ml-auto text-lg tabular-nums">{r.value}</b>
              </li>
            ))}
          </ul>
        </ChartCard>
        <ChartCard title="Demand by department" sub="Where doctors are needed" empty={!c.departments.length}><HBars data={c.departments} /></ChartCard>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard title="Recent red flags" sub="Calls Veda stopped and sent to emergency" empty={!c.red_flags.length}>
          <ul className="divide-y divide-border">
            {c.red_flags.map((r, i) => (
              <li key={i} className="flex items-start gap-3 py-2.5 text-sm">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: URGENT }} />
                <span className="flex-1">{r.reason}</span>
                <span className="text-xs text-muted-foreground">{timeAgo(r.at)}</span>
              </li>
            ))}
          </ul>
        </ChartCard>
        <ChartCard title="Appointment requests" sub="Status of bookings Veda took" empty={!c.appointments.length}><Donut data={c.appointments} center="Bookings" size={150} /></ChartCard>
        <ChartCard title="After the visit" sub="Follow-up call outcomes" empty={!c.followup_outcomes.length}><Donut data={c.followup_outcomes} colors={[C[0], C[2], C[4], C[1], C[3]]} center="Follow-ups" size={150} /></ChartCard>
      </div>
    </>
  );
}
