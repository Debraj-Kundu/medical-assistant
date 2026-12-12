'use client';

import { Info, X } from 'lucide-react';
import { useEffect, useState } from 'react';

const KEY = 'veda-hosting-banner-dismissed';

// Tells visitors the demo runs on Render's free tier. Shows on *.onrender.com, or anywhere when
// NEXT_PUBLIC_SHOW_HOSTING_NOTICE=true (a custom domain on the same hosting). Local docker never shows it.
// It decides in the browser, after load, so server and client markup match.
export default function HostingBanner() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const onRender = location.hostname.endsWith('.onrender.com') || process.env.NEXT_PUBLIC_SHOW_HOSTING_NOTICE === 'true';
    if (onRender && !sessionStorage.getItem(KEY)) setShow(true);
  }, []);

  if (!show) return null;
  return (
    <div role="status" className="flex shrink-0 items-start gap-3 border-b border-amber-200 bg-amber-50 px-5 py-2 text-sm text-amber-900">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p className="flex-1">
        <span className="font-semibold">Demo on Render&apos;s free tier.</span> The servers go to sleep after 15 minutes of inactivity,
        so the first page load or voice call can take up to a minute while they wake up. Please wait, it will start by itself.
      </p>
      <button
        onClick={() => { sessionStorage.setItem(KEY, '1'); setShow(false); }}
        aria-label="Dismiss notice"
        className="-m-1 rounded p-1 hover:bg-amber-100"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
