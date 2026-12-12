'use client';

import { Play, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

// Bottom-left "Watch demo" button; opens the YouTube demo (DEMO_VIDEO_URL in .env) in a centred modal.
export default function DemoVideo() {
  const [embedUrl, setEmbedUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    fetch('/api/demo-video').then((r) => r.json()).then((d) => setEmbedUrl(d.embedUrl)).catch(() => {});
  }, []);

  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);

  if (!embedUrl) return null; // not configured: no widget

  return (
    <>
      <button onClick={() => setOpen(true)} aria-haspopup="dialog"
        className="btn btn-lg fixed bottom-6 left-6 z-50 h-12 rounded-full border border-border bg-background pr-5 pl-2 shadow-lg shadow-primary/20 hover:bg-accent">
        <span className="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground [&_svg]:size-4 [&_svg]:translate-x-px"><Play fill="currentColor" /></span>
        Watch demo
      </button>

      {/* Native <dialog>: centred, focus-trapped, Esc closes. Clicking the backdrop closes too. */}
      <dialog ref={dialog} onClose={() => setOpen(false)} onClick={(e) => e.target === dialog.current && setOpen(false)}
        aria-label="Product demo video"
        className="m-auto w-[min(960px,92vw)] overflow-visible bg-transparent p-0 backdrop:bg-black/70 backdrop:backdrop-blur-sm">
        <div className="relative overflow-hidden rounded-xl bg-black shadow-2xl">
          <button onClick={() => setOpen(false)} aria-label="Close demo video"
            className="btn btn-icon absolute top-2 right-2 z-10 rounded-full bg-black/60 text-white hover:bg-black/80">
            <X />
          </button>
          {/* Mounted only while open, so closing stops playback. */}
          {open && (
            <iframe src={embedUrl} title="Veda demo video" className="aspect-video w-full"
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
          )}
        </div>
      </dialog>
    </>
  );
}
