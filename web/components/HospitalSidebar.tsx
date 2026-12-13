'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, Followup, LiveCall, Row } from '@/lib/api';
import { inRange, TODAY } from './Filters';
import { Logo } from './Sidebar';
import { Icon } from './ui';

const NAV: { href: string; label: string; short: string; icon: string; group: string }[] = [
  { href: '/hospital/insights', label: 'Insights & analytics', short: 'Insights', icon: 'chart', group: 'Dashboard' },
  { href: '/hospital/enquiries', label: 'Enquiries & transfers', short: 'Enquiries', icon: 'inbox', group: 'Front desk' },
  { href: '/hospital/schedule-updates', label: 'Schedule updates', short: 'Schedule', icon: 'clock', group: 'Outreach' },
  { href: '/hospital/interpreter', label: 'Interpreter', short: 'Interpreter', icon: 'globe', group: 'Care' },
  { href: '/hospital/voice-notes', label: 'Voice notes', short: 'Notes', icon: 'note', group: 'Care' },
  { href: '/hospital/teach', label: 'Teach Veda', short: 'Teach', icon: 'book', group: 'Knowledge' },
];

type Badge = { n: number; title: string; alert?: boolean };

export default function HospitalSidebar() {
  const path = usePathname();
  const [slim, setSlim] = useState(false);
  const [interp, setInterp] = useState(0);
  const [counts, setCounts] = useState<Record<string, Badge>>({});

  useEffect(() => {
    setSlim(localStorage.getItem('hospital-sidebar') === 'slim');
  }, []);

  const toggleSlim = () => {
    setSlim(!slim);
    localStorage.setItem('hospital-sidebar', slim ? 'wide' : 'slim');
  };

  useEffect(() => {
    const load = () =>
      api<LiveCall[]>('/v1/live')
        .then((c) => setInterp(c.filter((x) => !x.ended && x.kind === 'interpreter').length))
        .catch(() => {});
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const load = async () => {
      const [sub, tr, fus, notes, gaps] = await Promise.all([
        api<Row[]>('/v1/enquiries?section=submitted').catch(() => null),
        api<Row[]>('/v1/enquiries?section=transferred').catch(() => null),
        api<Followup[]>('/v1/followups').catch(() => null),
        api<{ created_at: string }[]>('/v1/notes').catch(() => null),
        api<{ gaps: { answered: boolean; last_asked: string }[] }>('/v1/insights').catch(() => null),
      ]);
      const today = (iso: string | null | undefined) => inRange(iso, TODAY);
      const next: Record<string, Badge> = {};
      if (sub || tr) {
        const all = [...(sub ?? []), ...(tr ?? [])].filter((r) => today(r.created_at));
        next['/hospital/enquiries'] = {
          n: all.length,
          title: 'submitted & transferred today',
          alert: all.some((r) => r.is_urgent),
        };
      }
      if (fus) {
        const g = fus.filter((f) => f.kind === 'notice' && !f.notice?.campaign && today(f.due_at));
        const att = g.filter((f) => f.needs_attention).length;
        next['/hospital/schedule-updates'] = {
          n: g.length,
          title: `schedule updates today${att ? `, ${att} need attention` : ''}`,
          alert: att > 0,
        };
      }
      if (notes) next['/hospital/voice-notes'] = { n: notes.filter((x) => today(x.created_at)).length, title: 'notes today' };
      if (gaps) {
        const open = gaps.gaps.filter((g) => !g.answered && today(g.last_asked)).length;
        next['/hospital/teach'] = { n: open, title: 'new questions Veda could not answer today', alert: open > 0 };
      }
      setCounts(next);
    };
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, []);

  const groups = [...new Set(NAV.map((n) => n.group))];
  const badgeOf = (href: string) => {
    if (href === '/hospital/interpreter') {
      return { n: interp, title: `${interp} in call`, live: interp > 0, alert: false };
    }
    const c = counts[href];
    return c ? { n: c.n, title: `${c.n} ${c.title}`, live: false, alert: !!c.alert } : null;
  };

  const toggleBtn = (
    <button
      onClick={toggleSlim}
      aria-label={slim ? 'Open side menu' : 'Close side menu'}
      title={slim ? 'Open side menu' : 'Close side menu'}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/55 transition hover:bg-white/10 hover:text-white"
    >
      <Icon name="panel" className="h-[18px] w-[18px]" />
    </button>
  );

  if (slim) {
    return (
      <aside className="flex w-[84px] shrink-0 flex-col items-center bg-forest text-white/75">
        <div className="flex flex-col items-center gap-2 pt-4 pb-2">
          <Link href="/hospital/enquiries" aria-label="Hospital portal">
            <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-accent text-forest">
              <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" /></svg>
            </span>
          </Link>
          {toggleBtn}
        </div>
        <nav className="min-h-0 w-full flex-1 space-y-1 overflow-y-auto px-2" aria-label="Hospital portal">
          {groups.map((g, gi) => (
            <div key={g} className={gi ? 'mt-1 border-t border-white/10 pt-1' : ''}>
              {NAV.filter((n) => n.group === g).map((n) => {
                const active = path.startsWith(n.href);
                const b = badgeOf(n.href);
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    title={b ? `${n.label} · ${b.title}` : n.label}
                    className={`group flex flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 transition-colors ${active ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white'}`}
                  >
                    <span className="relative">
                      <Icon name={n.icon} className={`h-5 w-5 ${active ? 'text-accent' : 'text-white/55 group-hover:text-white/85'}`} />
                      {b && (b.n > 0 || b.alert) && (
                        <span className={`absolute -top-1.5 -right-2.5 min-w-[16px] rounded-full px-1 text-center text-[9px] font-bold leading-4 tabular-nums ${b.live ? 'animate-pulse bg-accent text-forest' : b.alert ? 'bg-[#ff6b5e] text-white' : 'bg-white/20 text-white'}`}>
                          {b.n}
                        </span>
                      )}
                    </span>
                    <span className="w-full truncate text-center text-[10px] font-medium leading-tight">{n.short}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="flex w-full flex-col items-center border-t border-white/10 px-2 py-3">
          <span title="Veda Medical Hospital · Hospital management" className="grid h-7 w-7 place-items-center rounded-full bg-accent/90 text-[11px] font-bold text-forest">
            HM
          </span>
        </div>
      </aside>
    );
  }

  return (
    <aside className="flex w-60 shrink-0 flex-col bg-forest text-white/75">
      <div className="flex items-center justify-between pt-5 pr-3 pb-6 pl-5">
        <Link href="/hospital/enquiries">
          <Logo dark />
        </Link>
        {toggleBtn}
      </div>
      <nav className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3" aria-label="Hospital portal">
        {groups.map((g) => (
          <div key={g}>
            <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[.14em] text-white/35">{g}</p>
            {NAV.filter((n) => n.group === g).map((n) => {
              const active = path.startsWith(n.href);
              const b = badgeOf(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={`group flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${active ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white'}`}
                >
                  <Icon name={n.icon} className={`h-[18px] w-[18px] ${active ? 'text-accent' : 'text-white/50 group-hover:text-white/80'}`} />
                  <span className="min-w-0 truncate">{n.label}</span>
                  {b && (
                    <span
                      title={b.title}
                      className={`ml-auto flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${b.live ? 'bg-accent text-forest' : 'bg-white/10 text-white/70'}`}
                    >
                      {b.live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-forest" />}
                      {b.alert && <span className="h-1.5 w-1.5 rounded-full bg-[#ff6b5e]" />}
                      {b.n}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-3">
        <div className="flex items-center gap-3 rounded-xl bg-white/5 px-3 py-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-accent/90 text-xs font-bold text-forest">HM</span>
          <div className="min-w-0 text-xs">
            <p className="truncate font-semibold text-white">Veda Medical Hospital</p>
            <p className="text-white/45">Hospital management</p>
          </div>
        </div>
      </div>
    </aside>
  );
}
