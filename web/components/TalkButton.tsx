'use client';

import { Icon } from './ui';

export default function TalkButton({ label = 'Talk to Veda now', className = 'btn btn-lime' }: { label?: string; className?: string }) {
  return (
    <button onClick={() => window.dispatchEvent(new Event('veda:open'))} className={className}>
      <Icon name="mic" /> {label}
    </button>
  );
}
