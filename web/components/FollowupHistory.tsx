'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, Followup, label, timeAgo } from '@/lib/api';
import { Pill, Tone } from '@/components/ui';

const CHECKS: [string, string][] = [['feeling', 'How they feel'], ['medicines', 'Medicines'], ['new_problem', 'New problems'], ['doctor_questions', 'Questions for doctor']];
const OUTCOME: Record<string, Tone> = { recovering: 'ok', not_improving: 'danger', emergency: 'danger', wrong_person: 'neutral', call_later: 'warn', incomplete: 'warn' };
type Progress = { answers: Record<string, string>; missing: string[]; calls: number };

/** Every follow-up call on one enquiry, what has been captured so far, and a call for what is still missing. */
export default function FollowupHistory({ enquiryId, onCall, busy }: { enquiryId: string; onCall: (channel: 'phone' | 'browser') => void; busy: boolean }) {
  const [rows, setRows] = useState<(Followup & { answers?: Record<string, string | null> | null })[]>([]);
  const [p, setP] = useState<Progress | null>(null);

  const load = useCallback(() => {
    api<Followup[]>(`/v1/followups?enquiry_id=${enquiryId}`).then((r) => setRows(r.filter((f) => (f.kind ?? 'checkup') === 'checkup'))).catch(() => {});
    api<Progress>(`/v1/followups/progress?enquiry_id=${enquiryId}`).then(setP).catch(() => {});
  }, [enquiryId]);
  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  const done = !!p && p.calls > 0 && p.missing.length === 0;
  const partial = !!p && p.calls > 0 && p.missing.length > 0;
  return (
    <section className="mt-6 rounded-2xl border border-border bg-white p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">Follow-up calls{rows.length ? ` (${rows.length})` : ''}</h3>
        {done && <Pill tone="ok" dot>All captured · done for the day</Pill>}
        {partial && <Pill tone="warn">Missing: {p!.missing.map((k) => CHECKS.find((c) => c[0] === k)?.[1] ?? k).join(', ')}</Pill>}
        <div className="ml-auto flex gap-2">
          <button disabled={busy} onClick={() => onCall('phone')} className="btn btn-sm">📞 {partial ? 'Call for missing info' : rows.length ? 'Follow up again' : 'Follow-up call'}</button>
          <button disabled={busy} onClick={() => onCall('browser')} className="btn-ghost btn-sm">🎧 Test</button>
        </div>
      </div>
      {p && p.calls > 0 && (
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {CHECKS.map(([k, name]) => (
            <li key={k} className={`rounded-xl px-3 py-2 text-sm ${p.answers[k] ? 'bg-accent/25' : 'border border-dashed border-warn/40 bg-warn/5'}`}>
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{name}</span>
              {p.answers[k] ?? <span className="text-warn">Not captured yet: the next call asks only this</span>}
            </li>
          ))}
        </ul>
      )}
      <ol className="mt-4 space-y-2">
        {rows.map((f) => (
          <li key={f.id} className="rounded-xl bg-muted/60 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{timeAgo(f.created_at)}</span>
              <Pill tone={f.status === 'calling' ? 'lime' : f.status === 'completed' ? 'ok' : 'neutral'} dot={f.status === 'calling'}>{label(f.status)}</Pill>
              {f.outcome && <Pill tone={OUTCOME[f.outcome] ?? 'neutral'}>{label(f.outcome)}</Pill>}
              {f.notice && 'ask_only' in (f.notice as object) && <span className="text-xs text-muted-foreground">asked only the missing items</span>}
            </div>
            {f.outcome_summary && <p className="mt-1.5 leading-relaxed">{f.outcome_summary}</p>}
          </li>
        ))}
        {!rows.length && <li className="text-sm text-muted-foreground">No follow-up yet. Veda calls, asks how they are, about medicines, new problems and questions for the doctor.</li>}
      </ol>
    </section>
  );
}
