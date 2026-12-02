'use client';

import { useEffect, useState } from 'react';
import { api, ApiError, FieldErrors, label } from '@/lib/api';
import { Skeleton, useAfter, WakeNotice } from '@/components/Loading';

const TABS = {
  Identity: ['bot_name', 'hospital_name'],
  Messages: ['greeting_message', 'emergency_message', 'off_topic_message', 'unknown_answer_message', 'submission_message', 'closing_message'],
};

export default function Configuration() {
  const [values, setValues] = useState<Record<string, string> | null>(null);
  const [tab, setTab] = useState<keyof typeof TABS>('Messages');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const waking = useAfter(!values, 5000);

  useEffect(() => {
    api<Record<string, string>>('/v1/configuration').then(setValues).catch((e) => setNotice({ ok: false, text: e.message }));
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setValues(await api('/v1/configuration', { method: 'PUT', body: JSON.stringify(values) }));
      setErrors({});
      setNotice({ ok: true, text: 'Saved. The next call uses these messages.' });
    } catch (err) {
      setErrors((err as ApiError).body?.errors ?? {});
      setNotice({ ok: false, text: (err as Error).message });
    }
  };

  return (
    <div className="mx-auto max-w-3xl p-6">
      <h1 className="text-xl font-semibold">Configuration</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        What Veda says. <code>{'{bot_name}'}</code> and <code>{'{hospital_name}'}</code> are filled in automatically.
      </p>
      <nav className="mt-6 flex gap-1 border-b border-border text-sm">
        {(Object.keys(TABS) as (keyof typeof TABS)[]).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2 ${tab === t ? 'border-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{t}</button>
        ))}
      </nav>
      {notice && <p className={`mt-4 rounded-md border p-3 text-sm ${notice.ok ? 'border-primary/50 text-primary' : 'border-destructive/50 text-destructive'}`}>{notice.text}</p>}
      {!values && (
        <div aria-busy aria-label="Loading configuration" className="mt-6 space-y-5">
          {(waking || notice) && <WakeNotice />}
          {[0, 1, 2].map((i) => <div key={i} className="space-y-2"><Skeleton className="h-3 w-32" /><Skeleton className="h-20 w-full" /></div>)}
        </div>
      )}
      {values && (
        <form onSubmit={save} className="mt-6 space-y-5">
          {TABS[tab].map((k) => (
            <label key={k} className="block text-sm">
              <span className="text-xs text-muted-foreground">{label(k)}</span>
              <textarea className="mt-1" rows={k.endsWith('_name') ? 1 : 3} required maxLength={2000}
                value={values[k] ?? ''} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
              {errors[k] && <span className="mt-1 block text-xs text-destructive">{errors[k]}</span>}
            </label>
          ))}
          <button className="btn btn-primary">Save</button>
        </form>
      )}
    </div>
  );
}
