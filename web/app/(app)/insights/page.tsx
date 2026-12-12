'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, timeAgo } from '@/lib/api';
import { Card, Empty, Icon, PageHeader, Pill, Stat } from '@/components/ui';
import Analytics, { OverviewMore, RangePicker, Range, Tab } from '@/components/Analytics';

const TABS: { id: Tab | 'overview' | 'teach'; label: string }[] = [
  { id: 'overview', label: 'Overview' }, { id: 'operations', label: 'Operations' }, { id: 'patients', label: 'Patients' },
  { id: 'clinical', label: 'Clinical' }, { id: 'teach', label: 'Teach Veda' },
];

type Insights = {
  metrics: {
    calls: number; handled_by_ai_pct: number; transferred: number; urgent_caught: number; avg_call_seconds: number;
    staff_minutes_saved: number; ai_minutes: number; cost_per_min_inr: number | null; cost_per_call_inr: number | null; languages: Record<string, number>;
    followups_done: number; followups_need_attention: number;
  };
  gaps: { question: string; count: number; last_asked: string; answered: boolean }[];
};
type Entry = { id: string; question: string; answer: string; created_at: string };

export default function InsightsPage() {
  const [data, setData] = useState<Insights | null>(null);
  const [kb, setKb] = useState<Entry[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('operations');
  const [range, setRange] = useState<Range>('30d');

  const load = useCallback(async () => {
    try {
      const [i, k] = await Promise.all([api<Insights>('/v1/insights'), api<Entry[]>('/v1/knowledge')]);
      setData(i);
      setKb(k);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (TABS.some((x) => x.id === t)) setTab(t as (typeof TABS)[number]['id']);
  }, []);

  const teach = async (question: string) => {
    try {
      await api('/v1/knowledge', { method: 'POST', body: JSON.stringify({ question, answer: drafts[question] ?? '' }) });
      setDrafts({ ...drafts, [question]: '' });
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const forget = async (id: string) => { await api(`/v1/knowledge/${id}`, { method: 'DELETE' }); load(); };

  const m = data?.metrics;
  const langs = m ? Object.entries(m.languages).sort((a, b) => b[1] - a[1]) : [];
  const maxLang = Math.max(1, ...langs.map(([, v]) => v));
  const open = data?.gaps.filter((g) => !g.answered) ?? [];
  const done = data?.gaps.filter((g) => g.answered) ?? [];

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1280px] p-8">
        <PageHeader eyebrow="Hospital" title="Insights"
          description="Who is calling, when, about what, and where each call ended. Plus the questions Veda could not answer yet."
          actions={tab !== 'teach' ? <RangePicker value={range} onChange={setRange} /> : undefined} />
        <nav className="mt-5 flex flex-wrap gap-1 rounded-full bg-muted p-1 text-sm font-semibold sm:w-fit" aria-label="Insights sections">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-pressed={tab === t.id}
              className={`rounded-full px-4 py-2 transition ${tab === t.id ? 'bg-white text-forest shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
              {t.label}{t.id === 'teach' && open.length ? <span className="ml-1.5 rounded-full bg-forest px-1.5 text-[11px] text-accent">{open.length}</span> : null}
            </button>
          ))}
        </nav>
        {tab !== 'overview' && tab !== 'teach' && <Analytics tab={tab} range={range} />}
        {error && <p className="mt-6 rounded-2xl bg-destructive/5 p-4 text-sm text-destructive">{error}</p>}
        {tab === 'overview' && m && (
          <>
            <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat tone="forest" label="Finished by Veda alone" value={`${m.handled_by_ai_pct}%`} hint={`${m.transferred} handed to a person`} />
              <Stat tone="lime" label="Staff phone time saved" value={`${m.staff_minutes_saved} min`} hint="calls finished without a person" />
              <Stat label="Calls handled" value={m.calls} hint={`avg ${Math.floor(m.avg_call_seconds / 60)}m ${m.avg_call_seconds % 60}s each`} />
              <Stat tone={m.urgent_caught ? 'danger' : undefined} label="Emergencies caught" value={m.urgent_caught} hint="told to call 108 / 112" />
            </div>
            <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_1fr_1.3fr]">
              <Stat label="Cost per minute" value={m.cost_per_min_inr === null ? '—' : `₹${m.cost_per_min_inr}`} hint={m.cost_per_call_inr === null ? 'set COST_PER_MINUTE_INR' : `≈ ₹${m.cost_per_call_inr} per call · ${m.ai_minutes} call minutes`} />
              <Stat label="Follow-ups done" value={m.followups_done} hint={`${m.followups_need_attention} need attention`} />
              <Card title="Languages callers used">
                <ul className="space-y-2">
                  {langs.map(([k, v]) => (
                    <li key={k} className="flex items-center gap-3 text-sm">
                      <span className="w-14 font-semibold uppercase">{k}</span>
                      <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-[#8fd14f]" style={{ width: `${(v / maxLang) * 100}%` }} /></span>
                      <span className="w-8 text-right tabular-nums text-muted-foreground">{v}</span>
                    </li>
                  ))}
                  {!langs.length && <li className="text-sm text-muted-foreground">No calls yet.</li>}
                </ul>
              </Card>
            </div>
            <OverviewMore range={range} Icon={Icon} />
          </>
        )}

        {tab === 'teach' && <div className="mt-6 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
          <Card title={<span className="flex items-center gap-2">Teach Veda <Pill tone="lime">{open.length} open</Pill></span>}
            action={<span className="text-xs text-muted-foreground">Most asked first</span>}>
            <p className="-mt-1 mb-4 text-sm text-muted-foreground">Questions callers asked that Veda could not answer. Type the answer once and every next call uses it.</p>
            <ul className="space-y-3">
              {open.map((g) => (
                <li key={g.question} className="rounded-2xl border border-border p-4">
                  <div className="flex items-start gap-3">
                    <span className="grid h-8 min-w-8 place-items-center rounded-full bg-forest px-2 text-xs font-bold text-accent tabular-nums">×{g.count}</span>
                    <p className="flex-1 pt-1 font-semibold">{g.question}</p>
                    <span className="pt-1 text-xs text-muted-foreground">{timeAgo(g.last_asked)}</span>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <input placeholder="The answer Veda should give…" value={drafts[g.question] ?? ''} maxLength={2000}
                      onChange={(e) => setDrafts({ ...drafts, [g.question]: e.target.value })} />
                    <button onClick={() => teach(g.question)} disabled={(drafts[g.question] ?? '').trim().length < 2} className="btn shrink-0">Teach</button>
                  </div>
                </li>
              ))}
              {data && !open.length && <Empty icon={<Icon name="check" />} title="Nothing left to teach">Every question callers asked has an answer.</Empty>}
            </ul>
          </Card>

          <Card title={`What the team taught (${kb.length})`}>
            <ul className="space-y-2">
              {done.map((g) => (
                <li key={g.question} className="flex items-center gap-2 rounded-xl bg-accent/25 px-3 py-2 text-sm"><Icon name="check" className="h-4 w-4 text-ok" />{g.question}</li>
              ))}
              {kb.map((e) => (
                <li key={e.id} className="group rounded-xl border border-border p-3 text-sm">
                  <div className="flex items-start gap-2">
                    <p className="flex-1 font-semibold">{e.question}</p>
                    <button onClick={() => forget(e.id)} className="text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive">Remove</button>
                  </div>
                  <p className="mt-1 text-muted-foreground">{e.answer}</p>
                </li>
              ))}
              {!kb.length && <li className="text-sm text-muted-foreground">Nothing added yet.</li>}
            </ul>
          </Card>
        </div>}
      </div>
    </div>
  );
}
