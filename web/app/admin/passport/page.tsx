'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, label } from '@/lib/api';
import { Card, CardSkeleton, Icon, ListSkeleton, PageHeader, Pill } from '@/components/ui';
import { toast } from '@/components/Toast';

type Overview = {
  partners: string[];
  consents: { id: string; patient: string | null; mobile: string; granted_to: string; granted_via: string; granted_at: string; revoked_at: string | null }[];
  access_log: { id: string; patient: string | null; hospital: string; action: string; allowed: boolean; at: string }[];
};
type PatientFile = {
  patient: { full_name: string | null; date_of_birth: string | null; mobile: string; home_hospital: string };
  consent: { granted_to: string; granted_via: string; granted_at: string };
  visits: { date: string; summary: string | null; doctor_brief: string | null; is_urgent: boolean; red_flag_reason: string | null; enquiries: { ref: string; category: string; details: Record<string, unknown> }[] }[];
};

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export default function Passport() {
  const [data, setData] = useState<Overview | null>(null);
  const [hospital, setHospital] = useState('');
  const [mobile, setMobile] = useState('');
  const [record, setRecord] = useState<PatientFile | null>(null);
  const [loadingRecord, setLoadingRecord] = useState(false);
  const [denied, setDenied] = useState<string | null>(null);
  const [grant, setGrant] = useState({ mobile: '', hospital: '' });

  const load = useCallback(() => api<Overview>('/v1/patients/overview').then((o) => { setData(o); setHospital((h) => h || o.partners[0] || ''); }), []);
  useEffect(() => { load().catch(() => {}); }, [load]);

  const view = async () => {
    setRecord(null);
    setDenied(null);
    setLoadingRecord(true);
    try {
      setRecord(await api<PatientFile>(`/v1/patients/record?mobile=${encodeURIComponent(mobile)}&hospital=${encodeURIComponent(hospital)}`));
    } catch (e) {
      setDenied((e as ApiError).message);
    } finally {
      setLoadingRecord(false);
    }
    load();
  };
  // One click from the consent list: the same consent check and access log as typing the mobile.
  const openConsent = async (c: Overview['consents'][number]) => {
    setRecord(null);
    setDenied(null);
    setHospital(c.granted_to);
    setLoadingRecord(true);
    try {
      setRecord(await api<PatientFile>(`/v1/patients/record/by-consent/${c.id}`));
    } catch (e) {
      setDenied((e as ApiError).message);
    } finally {
      setLoadingRecord(false);
    }
    load();
  };
  const addConsent = async () => {
    try {
      await api('/v1/patients/consent', { method: 'POST', body: JSON.stringify({ ...grant, via: 'staff' }) });
      setGrant({ mobile: '', hospital: '' });
      toast.success('Consent recorded successfully.');
      load();
    } catch (e) {
      setDenied((e as Error).message);
      toast.error((e as Error).message);
    }
  };
  const revoke = async (id: string) => {
    await api(`/v1/patients/consent/${id}/revoke`, { method: 'POST' });
    toast.info('Consent withdrawn.');
    load();
  };

  const active = data?.consents.filter((c) => !c.revoked_at).length ?? 0;
  const refused = data?.access_log.filter((l) => !l.allowed).length ?? 0;

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-6">
        <PageHeader eyebrow="Care" title="Patient Passport"
          description="A patient’s Veda file follows them to partner hospitals and second opinions, only after they agree on the call. Every look-up is written down." />

        <ol className="mt-6 grid gap-3 md:grid-cols-3">
          {[
            ['user', 'Identity checked in code', 'Mobile and date of birth must match before Veda mentions any past visit.'],
            ['mic', 'Consent given by voice', '“Shall I share your file with Sunrise Clinic?” The yes is saved with the call.'],
            ['lock', 'Shared, and logged', `${active} active consent${active === 1 ? '' : 's'} · ${refused} refused look-up${refused === 1 ? '' : 's'} so far.`],
          ].map(([icon, t, d], i) => (
            <li key={t} className={`flex gap-4 rounded-2xl p-5 ${i === 2 ? 'bg-forest text-white' : 'border border-border bg-white'}`}>
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${i === 2 ? 'bg-accent text-forest' : 'bg-accent/50 text-forest'}`}><Icon name={icon} className="h-5 w-5" /></span>
              <div>
                <p className="font-semibold">{t}</p>
                <p className={`mt-1 text-sm leading-relaxed ${i === 2 ? 'text-white/65' : 'text-muted-foreground'}`}>{d}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Card title="Partner hospital view" action={<Pill tone="info">Try a mobile with and without consent</Pill>}>
            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <select value={hospital} onChange={(e) => setHospital(e.target.value)} aria-label="Viewing as">
                {data?.partners.map((p) => <option key={p}>{p}</option>)}
              </select>
              <input placeholder="Patient mobile" inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} maxLength={16} />
              <button onClick={view} disabled={!mobile} className="btn">Open file</button>
            </div>
            {denied && (
              <div className="mt-4 flex gap-3 rounded-2xl border border-destructive/25 bg-destructive/5 p-4 text-sm text-destructive">
                <Icon name="lock" className="h-5 w-5 shrink-0" />
                <div><p className="font-semibold">Access refused</p><p className="mt-0.5">{denied}. This attempt was logged.</p></div>
              </div>
            )}
            {loadingRecord ? (
              <div className="mt-5 space-y-3">
                <CardSkeleton lines={2} />
                <CardSkeleton lines={3} />
              </div>
            ) : record ? (
              <div className="mt-5 space-y-3">
                <div className="overflow-hidden rounded-2xl bg-forest text-white">
                  <div className="flex items-start gap-4 p-5">
                    <span className="grid h-12 w-12 place-items-center rounded-full bg-accent text-lg font-bold text-forest">
                      {(record.patient.full_name ?? '?').split(' ').map((w) => w[0]).slice(0, 2).join('')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-lg font-semibold">{record.patient.full_name ?? 'Unknown'}</p>
                      <p className="text-sm text-white/60">Born {record.patient.date_of_birth ?? '—'} · {record.patient.mobile}</p>
                      <p className="text-sm text-white/60">Home hospital: {record.patient.home_hospital}</p>
                    </div>
                  </div>
                  <p className="flex items-center gap-2 bg-white/5 px-5 py-2.5 text-xs text-accent"><Icon name="check" className="h-3.5 w-3.5" /> Consent given {record.consent.granted_via === 'voice' ? 'by voice on the call' : 'at the desk'} · {when(record.consent.granted_at)}</p>
                </div>
                {record.visits.map((v, i) => (
                  <div key={i} className="rounded-2xl border border-border p-4">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Icon name="clock" className="h-3.5 w-3.5" /> {when(v.date)}
                      {v.is_urgent && <Pill tone="danger" dot>Red flag: {v.red_flag_reason}</Pill>}
                    </div>
                    {v.doctor_brief && <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-accent/25 p-3 font-sans text-sm leading-relaxed">{v.doctor_brief}</pre>}
                    {v.summary && <p className="mt-3 text-sm leading-relaxed">{v.summary}</p>}
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {v.enquiries.map((e) => <Pill key={e.ref}>{e.ref} · {label(e.category)}</Pill>)}
                    </div>
                  </div>
                ))}
              </div>
            ) : !denied && (
              <div className="mt-5 rounded-2xl border border-dashed border-border p-5">
                <p className="flex items-center gap-2 text-sm font-semibold"><Icon name="file" className="h-4 w-4 text-primary" /> Open a shared file</p>
                <p className="mt-1 text-sm text-muted-foreground">Type a mobile above, or open one of these as the partner hospital would see it.</p>
                <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                  {data?.consents.map((c) => (
                    <li key={c.id}>
                      <button onClick={() => openConsent(c)}
                        className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition hover:border-primary hover:bg-muted/50 ${c.revoked_at ? 'border-destructive/25' : 'border-border bg-white'}`}>
                        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold ${c.revoked_at ? 'bg-destructive/10 text-destructive' : 'bg-accent/60 text-forest'}`}>
                          {(c.patient ?? '?').split(' ').map((w) => w[0]).slice(0, 2).join('')}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{c.patient ?? 'Patient'}</span>
                          <span className="block truncate text-xs text-muted-foreground">{c.revoked_at ? 'Consent withdrawn: see the refusal' : `as ${c.granted_to}`}</span>
                        </span>
                        <Icon name={c.revoked_at ? 'lock' : 'arrow'} className="h-4 w-4 shrink-0 text-muted-foreground" />
                      </button>
                    </li>
                  ))}
                </ul>
                {!data?.consents.length && <p className="mt-2 text-sm text-muted-foreground">No consents yet. Record one on the right, or a patient gives it by voice on a call.</p>}
              </div>
            )}
          </Card>

          <div className="space-y-5">
            <Card title="Consents" action={<span className="text-xs text-muted-foreground">{active} active</span>}>
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <input placeholder="Patient mobile" value={grant.mobile} onChange={(e) => setGrant({ ...grant, mobile: e.target.value })} maxLength={16} />
                <input placeholder="Share with hospital" value={grant.hospital} onChange={(e) => setGrant({ ...grant, hospital: e.target.value })} maxLength={120} list="partners" />
                <datalist id="partners">{data?.partners.map((p) => <option key={p} value={p} />)}</datalist>
                <button onClick={addConsent} disabled={!grant.mobile || !grant.hospital} className="btn-ghost">Record</button>
              </div>
              {!data ? (
                <div className="mt-4"><ListSkeleton rows={3} compact /></div>
              ) : (
                <ul className="fade-in mt-4 space-y-2">
                  {data.consents.map((c) => (
                    <li key={c.id} className={`flex items-center gap-3 rounded-xl p-3 ${c.revoked_at ? 'bg-muted/50 opacity-60' : 'bg-muted'}`}>
                      <span className="grid h-8 w-8 place-items-center rounded-full bg-white text-primary ring-1 ring-border"><Icon name={c.granted_via === 'voice' ? 'mic' : 'user'} className="h-4 w-4" /></span>
                      <div className="min-w-0 flex-1 text-sm">
                        <p className={`truncate font-semibold ${c.revoked_at ? 'line-through' : ''}`}>{c.patient ?? 'Unknown'} → {c.granted_to}</p>
                        <p className="text-xs text-muted-foreground">{c.mobile} · {c.granted_via === 'voice' ? 'by voice' : 'by staff'}</p>
                      </div>
                      {c.revoked_at ? <Pill>Withdrawn</Pill> : <button onClick={() => revoke(c.id)} className="text-xs font-semibold text-muted-foreground hover:text-destructive">Withdraw</button>}
                    </li>
                  ))}
                  {!data.consents.length && <li className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">No consents yet. Ask Veda on a call: “Share my file with Sunrise Clinic.”</li>}
                </ul>
              )}
            </Card>

            <Card title="Access log" pad={false}>
              {!data ? (
                <div className="px-5 py-2"><ListSkeleton rows={4} compact /></div>
              ) : (
                <ul className="fade-in max-h-80 overflow-y-auto">
                  {data.access_log.map((l) => (
                    <li key={l.id} className="flex items-center gap-3 border-b border-border px-5 py-3 text-sm last:border-0">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${l.allowed ? 'bg-ok' : 'bg-destructive'}`} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{l.hospital}</p>
                        <p className="truncate text-xs text-muted-foreground">{label(l.action)}{l.patient ? ` · ${l.patient}` : ''}</p>
                      </div>
                      <Pill tone={l.allowed ? 'ok' : 'danger'}>{l.allowed ? 'Allowed' : 'Refused'}</Pill>
                      <span className="w-28 shrink-0 text-right text-xs text-muted-foreground">{when(l.at)}</span>
                    </li>
                  ))}
                  {!data.access_log.length && <li className="p-5 text-sm text-muted-foreground">No look-ups yet.</li>}
                </ul>
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
