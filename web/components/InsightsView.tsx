'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Card, Icon, PageHeader, Skeleton, Stat } from '@/components/ui';
import Analytics, { OverviewMore, Period, periodQuery, RangePicker, Tab, todayPeriod } from '@/components/Analytics';

const TABS: { id: Tab | 'overview'; label: string }[] = [
  { id: 'overview', label: 'Overview' }, { id: 'operations', label: 'Operations' }, { id: 'patients', label: 'Patients' },
  { id: 'clinical', label: 'Clinical' },
];

type Insights = {
  metrics: {
    calls: number; handled_by_ai_pct: number; transferred: number; urgent_caught: number; avg_call_seconds: number;
    staff_minutes_saved: number; ai_minutes: number; cost_per_min_inr: number | null; cost_per_call_inr: number | null; languages: Record<string, number>;
    followups_done: number; followups_need_attention: number;
  };
  gaps: { question: string; count: number; last_asked: string; answered: boolean }[];
};

export default function InsightsView({ mode = 'admin' }: { mode?: 'admin' | 'hospital' }) {
  const [data, setData] = useState<Insights | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('overview');
  const [period, setPeriod] = useState<Period>(todayPeriod);
  const q = periodQuery(period);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<Insights>(`/v1/insights?${q}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [q]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (TABS.some((x) => x.id === t)) setTab(t as (typeof TABS)[number]['id']);
  }, []);

  const m = data?.metrics;
  const langs = m ? Object.entries(m.languages).sort((a, b) => b[1] - a[1]) : [];
  const maxLang = Math.max(1, ...langs.map(([, v]) => v));

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-6">
        <PageHeader
          eyebrow={mode === 'hospital' ? 'Hospital management' : 'Hospital'}
          title="Insights & analytics"
          description="Who is calling, when, about what, and where each call ended."
          actions={<RangePicker value={period} onChange={setPeriod} />}
        />
        <nav className="mt-5 flex flex-wrap gap-1 rounded-full bg-muted p-1 text-sm font-semibold sm:w-fit" aria-label="Insights sections">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-pressed={tab === t.id}
              className={`rounded-full px-4 py-2 transition ${tab === t.id ? 'bg-white text-forest shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
              {t.label}
            </button>
          ))}
        </nav>
        {tab !== 'overview' && <Analytics tab={tab} period={period} />}
        {error && <p className="mt-6 rounded-2xl bg-destructive/5 p-4 text-sm text-destructive">{error}</p>}
        {tab === 'overview' && !error && (
          <>
            <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat loading={loading || !m} tone="forest" label="Finished by Veda alone" value={m ? `${m.handled_by_ai_pct}%` : '—'} hint={m ? `${m.transferred} handed to a person` : ' '} />
              <Stat loading={loading || !m} tone="lime" label="Staff phone time saved" value={m ? `${m.staff_minutes_saved} min` : '—'} hint="calls finished without a person" />
              <Stat loading={loading || !m} label="Calls handled" value={m ? m.calls : '—'} hint={m ? `avg ${Math.floor(m.avg_call_seconds / 60)}m ${m.avg_call_seconds % 60}s each` : ' '} />
              <Stat loading={loading || !m} tone={m?.urgent_caught ? 'danger' : undefined} label="Emergencies caught" value={m ? m.urgent_caught : '—'} hint="told to call 108 / 112" />
            </div>
            <div className={`mt-3 grid gap-3 ${mode === 'hospital' ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]' : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)]'}`}>
              {mode === 'admin' && (
                <Stat loading={loading || !m} label="Cost per minute" value={!m || m.cost_per_min_inr === null ? '—' : `₹${m.cost_per_min_inr}`} hint={!m || m.cost_per_call_inr === null ? 'set COST_PER_MINUTE_INR' : `≈ ₹${m.cost_per_call_inr} per call · ${m.ai_minutes} call minutes`} />
              )}
              <Stat loading={loading || !m} label="Follow-ups done" value={m ? m.followups_done : '—'} hint={m ? `${m.followups_need_attention} need attention` : ' '} />
              <Card title="Languages callers used">
                {loading || !m ? (
                  <div className="space-y-3" aria-busy="true">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="flex items-center gap-3">
                        <Skeleton className="h-3.5 w-10" />
                        <Skeleton className="h-2.5 flex-1 rounded-full" />
                        <Skeleton className="h-3.5 w-6" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <ul className="fade-in space-y-2">
                    {langs.map(([k, v]) => (
                      <li key={k} className="flex items-center gap-3 text-sm">
                        <span className="w-14 font-semibold uppercase">{k}</span>
                        <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-[#8fd14f]" style={{ width: `${(v / maxLang) * 100}%` }} /></span>
                        <span className="w-8 text-right tabular-nums text-muted-foreground">{v}</span>
                      </li>
                    ))}
                    {!langs.length && <li className="text-sm text-muted-foreground">No calls yet.</li>}
                  </ul>
                )}
              </Card>
            </div>
            <OverviewMore period={period} Icon={Icon} />
          </>
        )}
      </div>
    </div>
  );
}
