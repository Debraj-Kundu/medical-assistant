'use client';

import { useEffect, useState } from 'react';
import { api, ApiError, FieldErrors, label } from '@/lib/api';
import { PageHeader } from '@/components/ui';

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
    <div className="h-full overflow-y-auto"><div className="mx-auto max-w-3xl p-8">
      <PageHeader eyebrow="Settings" title="Configuration"
        description={<>What Veda says on every call. <code className="rounded bg-muted px-1">{'{bot_name}'}</code> and <code className="rounded bg-muted px-1">{'{hospital_name}'}</code> are filled in for you.</>} />
      <nav className="mt-6 flex w-fit gap-1 rounded-full bg-muted p-1 text-sm">
        {(Object.keys(TABS) as (keyof typeof TABS)[]).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`rounded-full px-4 py-1.5 font-medium ${tab === t ? 'bg-white shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>{t}</button>
        ))}
      </nav>
      {notice && <p className={`mt-4 rounded-2xl p-4 text-sm ${notice.ok ? 'bg-ok/5 text-ok' : 'bg-destructive/5 text-destructive'}`}>{notice.text}</p>}
      {values && (
        <form onSubmit={save} className="mt-6 space-y-5 rounded-2xl border border-border p-6">
          {TABS[tab].map((k) => (
            <label key={k} className="block text-sm">
              <span className="text-sm font-semibold">{label(k)}</span>
              <textarea className="mt-1" rows={k.endsWith('_name') ? 1 : 3} required maxLength={2000}
                value={values[k] ?? ''} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
              {errors[k] && <span className="mt-1 block text-xs text-destructive">{errors[k]}</span>}
            </label>
          ))}
          <button className="btn">Save changes</button>
        </form>
      )}
    </div></div>
  );
}
