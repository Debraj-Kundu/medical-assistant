'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, Followup, LiveCall, Row } from '@/lib/api';
import { Icon } from './ui';
import { inRange, TODAY } from './Filters';
import { toast } from './Toast';

const NAV: { href: string; label: string; short: string; icon: string; group: string }[] = [
  { href: '/admin/insights', label: 'Insights', short: 'Insights', icon: 'chart', group: 'Dashboard' },
  { href: '/admin/enquiries', label: 'Enquiries', short: 'Enquiries', icon: 'inbox', group: 'Front desk' },
  { href: '/admin/live', label: 'Live calls', short: 'Live', icon: 'live', group: 'Front desk' },
  { href: '/admin/followups', label: 'Follow-ups', short: 'Follow-ups', icon: 'phone', group: 'Front desk' },
  { href: '/admin/reminders', label: 'Appointment reminders', short: 'Reminders', icon: 'bell', group: 'Outreach' },
  { href: '/admin/reports', label: 'Reports ready', short: 'Reports', icon: 'flask', group: 'Outreach' },
  { href: '/admin/schedule-updates', label: 'Schedule updates', short: 'Schedule', icon: 'clock', group: 'Outreach' },
  { href: '/admin/health-camps', label: 'Health camps', short: 'Camps', icon: 'megaphone', group: 'Outreach' },
  { href: '/admin/interpreter', label: 'Interpreter', short: 'Interpreter', icon: 'globe', group: 'Care' },
  { href: '/admin/voice-notes', label: 'Voice notes', short: 'Notes', icon: 'note', group: 'Care' },
  { href: '/admin/passport', label: 'Patient Passport', short: 'Passport', icon: 'shield', group: 'Care' },
  { href: '/admin/teach', label: 'Teach Veda', short: 'Teach', icon: 'book', group: 'Knowledge' },
];

type Badge = { n: number; title: string; alert?: boolean };

export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-accent text-forest">
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" /></svg>
      </span>
      <span className={`text-[19px] font-bold tracking-tight ${dark ? 'text-white' : 'text-foreground'}`}>veda</span>
    </span>
  );
}

export default function Sidebar() {
  const path = usePathname();
  const [live, setLive] = useState(0);
  const [on, setOn] = useState<boolean | null>(null);
  // Collapsed: a narrow rail with each icon and one word under it. Remembered on this computer.
  const [slim, setSlim] = useState(false);
  useEffect(() => { setSlim(localStorage.getItem('sidebar') === 'slim'); }, []);
  const toggleSlim = () => { setSlim(!slim); localStorage.setItem('sidebar', slim ? 'wide' : 'slim'); };
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<Record<string, string>>('/v1/configuration').then((c) => setOn(c.service_status !== 'off')).catch(() => {});
  }, []);

  const toggle = async () => {
    if (on && !window.confirm('Switch Veda off? Phone calls will go straight to reception and outbound calls will pause.')) return;
    setSaving(true);
    try {
      const c = await api<Record<string, string>>('/v1/configuration', { method: 'PUT', body: JSON.stringify({ service_status: on ? 'off' : 'on' }) });
      setOn(c.service_status !== 'off');
      toast.success(c.service_status !== 'off' ? 'Veda is now answering calls.' : 'Veda switched off.');
    } finally {
      setSaving(false);
    }
  };

  const [interp, setInterp] = useState(0);
  useEffect(() => {
    const load = () => api<LiveCall[]>('/v1/live').then((c) => {
      const on = c.filter((x) => !x.ended);
      setLive(on.length);
      setInterp(on.filter((x) => x.kind === 'interpreter').length);
    }).catch(() => {});
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);

  // A number beside every page: what it holds, with a red dot when something there needs the team.
  const [counts, setCounts] = useState<Record<string, Badge>>({});
  useEffect(() => {
    const load = async () => {
      const [rows, fus, notes, gaps, pp] = await Promise.all([
        api<Row[]>('/v1/enquiries').catch(() => null),
        api<Followup[]>('/v1/followups').catch(() => null),
        api<{ created_at: string }[]>('/v1/notes').catch(() => null),
        api<{ gaps: { answered: boolean; last_asked: string }[] }>('/v1/insights').catch(() => null),
        api<{ consents: { revoked_at: string | null; granted_at: string }[] }>('/v1/patients/overview').catch(() => null),
      ]);
      // Every number counts today only (India time), the same as each page's default date.
      const today = (iso: string | null | undefined) => inRange(iso, TODAY);
      const next: Record<string, Badge> = {};
      if (rows) { const t = rows.filter((r) => today(r.created_at) && r.section === 'inbox'); next['/admin/enquiries'] = { n: t.length, title: 'waiting to submit today', alert: t.some((r) => r.is_urgent) }; }
      if (fus) {
        const group = (href: string, pick: (f: Followup) => boolean) => {
          const g = fus.filter((f) => pick(f) && today(f.due_at)), att = g.filter((f) => f.needs_attention).length;
          next[href] = { n: g.length, title: `calls today${att ? `, ${att} need attention` : ''}`, alert: att > 0 };
        };
        group('/admin/followups', (f) => f.kind !== 'notice');
        group('/admin/reminders', (f) => f.kind === 'notice' && f.notice?.campaign === 'reminder');
        group('/admin/reports', (f) => f.kind === 'notice' && f.notice?.campaign === 'report');
        group('/admin/health-camps', (f) => f.kind === 'notice' && f.notice?.campaign === 'camp');
        group('/admin/schedule-updates', (f) => f.kind === 'notice' && !f.notice?.campaign);
      }
      if (notes) next['/admin/voice-notes'] = { n: notes.filter((x) => today(x.created_at)).length, title: 'notes today' };
      if (gaps) { const open = gaps.gaps.filter((g) => !g.answered && today(g.last_asked)).length; next['/admin/teach'] = { n: open, title: 'new questions Veda could not answer today', alert: open > 0 }; }
      if (pp) next['/admin/passport'] = { n: pp.consents.filter((c) => !c.revoked_at && today(c.granted_at)).length, title: 'sharing consents given today' };
      setCounts(next);
    };
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, []);

  const groups = [...new Set(NAV.map((n) => n.group))];
  // The number for one page: live calls pulse lime; other pages show a red dot when something needs the team.
  const badgeOf = (href: string) => {
    if (href === '/admin/live' || href === '/admin/interpreter') {
      const n = href === '/admin/live' ? live : interp;
      return { n, title: `${n} in call`, live: n > 0, alert: false };
    }
    const c = counts[href];
    return c ? { n: c.n, title: `${c.n} ${c.title}`, live: false, alert: !!c.alert } : null;
  };
  const toggleBtn = (
    <button onClick={toggleSlim} aria-label={slim ? 'Open side menu' : 'Close side menu'} title={slim ? 'Open side menu' : 'Close side menu'}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/55 transition hover:bg-white/10 hover:text-white">
      <Icon name="panel" className="h-[18px] w-[18px]" />
    </button>
  );

  if (slim) return (
    <aside className="flex w-[84px] shrink-0 flex-col items-center bg-forest text-white/75">
      <div className="flex flex-col items-center gap-2 pt-4 pb-2">
        <Link href="/" aria-label="Veda home">
          <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-accent text-forest">
            <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" /></svg>
          </span>
        </Link>
        {toggleBtn}
      </div>
      <nav className="min-h-0 w-full flex-1 space-y-1 overflow-y-auto px-2" aria-label="Main">
        {groups.map((g, gi) => (
          <div key={g} className={gi ? 'mt-1 border-t border-white/10 pt-1' : ''}>
            {NAV.filter((n) => n.group === g).map((n) => {
              const active = path.startsWith(n.href);
              const b = badgeOf(n.href);
              return (
                <Link key={n.href} href={n.href} title={b ? `${n.label} · ${b.title}` : n.label}
                  className={`group flex flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 transition-colors ${active ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white'}`}>
                  <span className="relative">
                    <Icon name={n.icon} className={`h-5 w-5 ${active ? 'text-accent' : 'text-white/55 group-hover:text-white/85'}`} />
                    {b && (b.n > 0 || b.alert) && (
                      <span className={`absolute -top-1.5 -right-2.5 min-w-[16px] rounded-full px-1 text-center text-[9px] font-bold leading-4 tabular-nums ${b.live ? 'animate-pulse bg-accent text-forest' : b.alert ? 'bg-[#ff6b5e] text-white' : 'bg-white/20 text-white'}`}>{b.n}</span>
                    )}
                  </span>
                  <span className="w-full truncate text-center text-[10px] font-medium leading-tight">{n.short}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="flex w-full flex-col items-center border-t border-white/10 px-2 py-2">
        <button onClick={toggle} disabled={on === null || saving} role="switch" aria-checked={!!on} title={on ? 'Veda is answering. Click to switch off.' : 'Veda is off. Click to switch on.'}
          className="flex w-full flex-col items-center gap-0.5 rounded-xl py-1.5 transition hover:bg-white/5 disabled:opacity-60">
          <span className={`relative h-4 w-7 rounded-full transition-colors ${on ? 'bg-accent' : 'bg-white/20'}`}>
            <span className={`absolute top-0.5 h-3 w-3 rounded-full shadow transition-all ${on ? 'left-[14px] bg-forest' : 'left-0.5 bg-white'}`} />
          </span>
          <span className="text-[10px] font-medium">{on ? 'On' : 'Off'}</span>
        </button>
        <Link href="/admin/configuration" title="Configuration"
          className={`flex w-full flex-col items-center gap-0.5 rounded-xl py-1.5 ${path.startsWith('/admin/configuration') ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white'}`}>
          <Icon name="settings" className="h-5 w-5 text-white/55" />
          <span className="text-[10px] font-medium">Settings</span>
        </Link>
        <span title="Veda Medical Hospital · Front desk" className="mt-1 grid h-7 w-7 place-items-center rounded-full bg-accent/90 text-[11px] font-bold text-forest">VM</span>
      </div>
    </aside>
  );

  return (
    <aside className="flex w-60 shrink-0 flex-col bg-forest text-white/75">
      <div className="flex items-center justify-between pt-5 pr-3 pb-6 pl-5">
        <Link href="/"><Logo dark /></Link>
        {toggleBtn}
      </div>
      <nav className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3" aria-label="Main">
        {groups.map((g) => (
          <div key={g}>
            <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[.14em] text-white/35">{g}</p>
            {NAV.filter((n) => n.group === g).map((n) => {
              const active = path.startsWith(n.href);
              const b = badgeOf(n.href);
              return (
                <Link key={n.href} href={n.href}
                  className={`group flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${active ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white'}`}>
                  <Icon name={n.icon} className={`h-[18px] w-[18px] ${active ? 'text-accent' : 'text-white/50 group-hover:text-white/80'}`} />
                  <span className="min-w-0 truncate">{n.label}</span>
                  {b && (
                    <span title={b.title}
                      className={`ml-auto flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${b.live ? 'bg-accent text-forest' : 'bg-white/10 text-white/70'}`}>
                      {b.live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-forest" />}
                      {b.alert && <span className="h-1.5 w-1.5 rounded-full bg-[#ff6b5e]" />}{b.n}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-3">
        <button onClick={toggle} disabled={on === null || saving} role="switch" aria-checked={!!on}
          className="mb-2 flex w-full items-center gap-3 rounded-xl bg-white/5 px-3 py-2.5 text-left transition hover:bg-white/10 disabled:opacity-60">
          <span className={`h-2.5 w-2.5 rounded-full ${on ? 'animate-pulse bg-accent' : 'bg-white/30'}`} />
          <span className="min-w-0 flex-1 text-xs">
            <span className="block font-semibold text-white">{on === null ? 'Veda' : on ? 'Veda is answering' : 'Veda is off'}</span>
            <span className="text-white/45">{on ? 'Calls handled by voice' : 'Calls go to reception'}</span>
          </span>
          <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? 'bg-accent' : 'bg-white/20'}`}>
            <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px] bg-forest' : 'left-0.5'}`} />
          </span>
        </button>
        <Link href="/admin/configuration"
          className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium ${path.startsWith('/admin/configuration') ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white'}`}>
          <Icon name="settings" className="h-[18px] w-[18px] text-white/50" /> Configuration
        </Link>
        <div className="mt-3 flex items-center gap-3 rounded-xl bg-white/5 px-3 py-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-accent/90 text-xs font-bold text-forest">VM</span>
          <div className="min-w-0 text-xs">
            <p className="truncate font-semibold text-white">Veda Medical Hospital</p>
            <p className="text-white/45">Front desk</p>
          </div>
        </div>
      </div>
    </aside>
  );
}
