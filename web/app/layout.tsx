import type { Metadata } from 'next';
import { Figtree } from 'next/font/google';
import { Toaster } from '@/components/Toast';
import './globals.css';

// Proxima Nova is an Adobe Fonts face: set NEXT_PUBLIC_TYPEKIT_ID to your kit and it loads first.
// Figtree is the free stand-in with the same geometric shapes, used until then.
const figtree = Figtree({ subsets: ['latin'], variable: '--font-figtree', display: 'swap' });
const typekit = process.env.NEXT_PUBLIC_TYPEKIT_ID;

export const metadata: Metadata = {
  title: 'Veda · Voice front desk for Indian hospitals',
  description: 'Veda answers every hospital call in English, Hindi and 9 more Indian languages, books appointments, catches emergencies and hands staff a finished enquiry.',
  themeColor: '#0f1f10',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={figtree.variable}>
      <head>{typekit ? <link rel="stylesheet" href={`https://use.typekit.net/${typekit}.css`} /> : null}</head>
      <body>{children}<Toaster /></body>
    </html>
  );
}
