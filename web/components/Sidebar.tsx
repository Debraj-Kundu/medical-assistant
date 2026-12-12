'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, LiveCall } from '@/lib/api';
import { Icon } from './ui';

const NAV: { href: string; label: string; icon: string; group: string }[] = [
  { href: '/insights', label: 'Insights', icon: 'chart', group: 'Dashboard' },
  { href: '/enquiries', label: 'Enquiries', icon: 'inbox', group: 'Front desk' },
  { href: '/live', label: 'Live calls', icon: 'live', group: 'Front desk' },
  { href: '/schedule-updates', label: 'Schedule updates', icon: 'clock', group: 'Front desk' },
  { href: '/followups', label: 'Follow-ups', icon: 'phone', group: 'Front desk' },
  { href: '/interpreter', label: 'Interpreter', icon: 'globe', group: 'Care' },
  { href: '/passport', label: 'Patient Passport', icon: 'shield', group: 'Care' },
  { href: '/hospital', label: 'Hospital view', icon: 'hospital', group: 'Hospital' },
];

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

  useEffect(() => {
    const load = () => api<LiveCall[]>('/v1/live').then((c) => setLive(c.filter((x) => !x.ended).length)).catch(() => {});
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);

  const groups = [...new Set(NAV.map((n) => n.group))];
  return (
    <aside className="flex w-60 shrink-0 flex-col bg-forest text-white/75">
      <Link href="/" className="px-5 pt-5 pb-6"><Logo dark /></Link>
      <nav className="flex-1 space-y-5 px-3" aria-label="Main">
        {groups.map((g) => (
          <div key={g}>
            <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[.14em] text-white/35">{g}</p>
            {NAV.filter((n) => n.group === g).map((n) => {
              const active = path.startsWith(n.href);
              return (
                <Link key={n.href} href={n.href}
                  className={`group flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${active ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white'}`}>
                  <Icon name={n.icon} className={`h-[18px] w-[18px] ${active ? 'text-accent' : 'text-white/50 group-hover:text-white/80'}`} />
                  {n.label}
                  {n.href === '/live' && live > 0 && (
                    <span className="ml-auto flex items-center gap-1.5 rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-forest">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-forest" />{live}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-3">
        <Link href="/configuration"
          className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium ${path.startsWith('/configuration') ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white'}`}>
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
