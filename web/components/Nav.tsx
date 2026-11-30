'use client';

import { BarChart3, Building2, Inbox, Settings } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/', label: 'Enquiries', icon: Inbox },
  { href: '/hospital', label: 'Hospital dashboard', icon: Building2 },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
];

export default function Nav() {
  const path = usePathname();
  return (
    <header className="flex h-14 shrink-0 items-center gap-6 border-b border-border bg-background px-5">
      <Link href="/" className="flex items-center gap-2.5">
        <img src="/veda-icon.jpg" alt="" className="size-8 rounded-full ring-1 ring-border" />
        <span className="leading-tight">
          <span className="block text-sm font-semibold">Veda Medical Hospital</span>
          <span className="block text-xs text-muted-foreground">Voice assistant console</span>
        </span>
      </Link>
      <nav className="flex items-center gap-1">
        {LINKS.map(({ href, label, icon: Icon }) => {
          const active = href === '/' ? path === '/' : path.startsWith(href);
          return (
            <Link key={href} href={href} aria-current={active ? 'page' : undefined}
              className={`btn btn-sm ${active ? 'bg-primary/10 text-primary' : 'btn-ghost text-muted-foreground'}`}>
              <Icon /> {label}
            </Link>
          );
        })}
      </nav>
      <Link href="/configuration" aria-current={path.startsWith('/configuration') ? 'page' : undefined}
        className={`btn btn-sm ml-auto ${path.startsWith('/configuration') ? 'btn-primary' : 'btn-outline'}`}>
        <Settings /> Configuration
      </Link>
    </header>
  );
}
