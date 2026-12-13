'use client';

import { useEffect, useState } from 'react';
import { Icon } from './ui';

type Kind = 'success' | 'error' | 'info';
type Item = { id: number; kind: Kind; message: string };

let nextId = 1;
const listeners = new Set<(item: Item) => void>();

function emit(kind: Kind, message: string) {
  const item: Item = { id: nextId++, kind, message };
  listeners.forEach((fn) => fn(item));
}

export const toast = {
  success: (message: string) => emit('success', message),
  error: (message: string) => emit('error', message),
  info: (message: string) => emit('info', message),
};

export function Toaster() {
  const [items, setItems] = useState<Item[]>([]);

  useEffect(() => {
    const onItem = (item: Item) => {
      setItems((prev) => [...prev.slice(-3), item]);
      setTimeout(() => {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
      }, 3600);
    };
    listeners.add(onItem);
    return () => { listeners.delete(onItem); };
  }, []);

  if (!items.length) return null;

  return (
    <div
      className="pointer-events-none fixed right-5 bottom-5 z-50 flex w-[min(360px,calc(100vw-2.5rem))] flex-col gap-2.5"
      role="status"
      aria-live="polite"
    >
      {items.map((t) => {
        const cls =
          t.kind === 'success'
            ? 'border-forest bg-forest text-white shadow-[0_14px_34px_-12px_rgb(15_31_16/.55)]'
            : t.kind === 'error'
              ? 'border-destructive/30 bg-white text-[#a8201a] shadow-[0_14px_34px_-12px_rgb(217_45_32/.25)]'
              : 'border-primary/25 bg-white text-foreground shadow-[0_14px_34px_-12px_rgb(15_31_16/.2)]';
        const badge =
          t.kind === 'success'
            ? 'bg-accent text-forest'
            : t.kind === 'error'
              ? 'bg-destructive text-white'
              : 'bg-primary/10 text-primary';
        return (
          <div
            key={t.id}
            className={`toast-in pointer-events-auto flex items-center gap-3 rounded-2xl border px-4 py-3 text-sm font-medium ${cls}`}
          >
            <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${badge}`}>
              <Icon name={t.kind === 'error' ? 'alert' : t.kind === 'info' ? 'spark' : 'check'} className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1 leading-snug">{t.message}</span>
            <button
              type="button"
              onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}
              aria-label="Dismiss notification"
              className={`ml-1 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs transition ${t.kind === 'success' ? 'text-white/60 hover:bg-white/10 hover:text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}
            >
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}
