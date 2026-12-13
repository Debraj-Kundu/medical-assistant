'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, timeAgo } from '@/lib/api';
import { Card, CardSkeleton, Empty, Icon, ListSkeleton, PageHeader, Pill } from '@/components/ui';
import { toast } from '@/components/Toast';

type Gap = { question: string; count: number; last_asked: string; answered: boolean };
type Entry = { id: string; question: string; answer: string; created_at: string };

/** Questions callers asked that Veda could not answer; the team types the answer once and every next call uses it. */
export default function TeachPage() {
  const [data, setData] = useState<{ gaps: Gap[] } | null>(null);
  const [kb, setKb] = useState<Entry[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [i, k] = await Promise.all([api<{ gaps: Gap[] }>('/v1/insights'), api<Entry[]>('/v1/knowledge')]);
      setData(i);
      setKb(k);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const teach = async (question: string) => {
    try {
      await api('/v1/knowledge', { method: 'POST', body: JSON.stringify({ question, answer: drafts[question] ?? '' }) });
      setDrafts({ ...drafts, [question]: '' });
      toast.success('Successfully taught Veda.');
      load();
    } catch (e) {
      setError((e as Error).message);
      toast.error((e as Error).message);
    }
  };
  const forget = async (id: string) => {
    await api(`/v1/knowledge/${id}`, { method: 'DELETE' });
    toast.info('Removed from knowledge base.');
    load();
  };

  const open = data?.gaps.filter((g) => !g.answered) ?? [];
  const done = data?.gaps.filter((g) => g.answered) ?? [];

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-6">
        <PageHeader eyebrow="Knowledge" title="Teach Veda"
          description="Questions callers asked that Veda could not answer yet. Personal questions are filtered out. Type the answer once and every next call uses it." />
        {error && <p className="mt-6 rounded-2xl bg-destructive/5 p-4 text-sm text-destructive">{error}</p>}
        <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <Card title={<span className="flex items-center gap-2">Teach Veda <Pill tone="lime">{open.length} open</Pill></span>}
            action={<span className="text-xs text-muted-foreground">Most asked first</span>}>
            <p className="-mt-1 mb-4 text-sm text-muted-foreground">Questions callers asked that Veda could not answer. Type the answer once and every next call uses it.</p>
            {!data && !error ? (
              <div className="space-y-3">{[0, 1, 2].map((i) => <CardSkeleton key={i} lines={1} />)}</div>
            ) : (
              <ul className="fade-in space-y-3">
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
            )}
          </Card>

          <Card title={`What the team taught (${kb.length})`}>
            {!data && !error ? (
              <ListSkeleton rows={4} compact />
            ) : (
              <ul className="fade-in space-y-2">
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
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
