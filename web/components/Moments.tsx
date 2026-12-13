'use client';

import { useEffect } from 'react';

/** Mounts the page's dealt scroll moment from the design kit (public/assets/moments). */
export default function Moments() {
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add('mo-js');
    const t = setTimeout(() => html.classList.add('mo-safe'), 2500);
    const s = document.createElement('script');
    s.type = 'module';
    s.src = '/assets/moments/moments.js';
    document.body.appendChild(s);
    return () => { clearTimeout(t); s.remove(); };
  }, []);
  return null;
}
