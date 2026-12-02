'use client';

import { useEffect, useState } from 'react';

export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-md bg-muted ${className}`} />;
}

export function Spinner({ className = '' }: { className?: string }) {
  return <span role="status" aria-label="Loading" className={`inline-block size-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} />;
}

// True once `active` has stayed true for `ms` without a break. Used to tell the user the server is probably waking up.
export function useAfter(active: boolean, ms: number) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active) return setLate(false);
    const t = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(t);
  }, [active, ms]);
  return late;
}

// Shown when a request is taking long. On Render's free tier a sleeping server needs up to a minute to start.
export function WakeNotice({ className = '' }: { className?: string }) {
  return (
    <div role="status" className={`flex items-start gap-3 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm ${className}`}>
      <Spinner className="mt-0.5 text-primary" />
      <p>
        <span className="font-medium">Waking up the server.</span>{' '}
        <span className="text-muted-foreground">Free hosting puts it to sleep after 15 minutes of inactivity. This can take up to a minute, and it will load by itself.</span>
      </p>
    </div>
  );
}

// Placeholder rows for the enquiry list.
export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <ul aria-busy aria-label="Loading enquiries" className="min-h-0 flex-1 overflow-hidden">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="space-y-2.5 border-b border-border px-4 py-3">
          <div className="flex items-center gap-2"><Skeleton className="h-4 w-36" /><Skeleton className="ml-auto h-3 w-10" /></div>
          <div className="flex gap-2"><Skeleton className="h-5 w-24" /><Skeleton className="h-5 w-16 rounded-full" /><Skeleton className="ml-auto h-4 w-20" /></div>
        </li>
      ))}
    </ul>
  );
}

// Placeholder for the enquiry detail pane.
export function DetailSkeleton() {
  return (
    <div aria-busy aria-label="Loading enquiry" className="space-y-6 p-6">
      <div className="flex items-center gap-3"><Skeleton className="h-7 w-56" /><Skeleton className="h-6 w-20 rounded-full" /></div>
      <div className="flex gap-2"><Skeleton className="h-8 w-24" /><Skeleton className="h-8 w-28" /></div>
      <div className="grid gap-4 sm:grid-cols-2">
        {Array.from({ length: 6 }, (_, i) => <div key={i} className="space-y-2"><Skeleton className="h-3 w-24" /><Skeleton className="h-5 w-40" /></div>)}
      </div>
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
