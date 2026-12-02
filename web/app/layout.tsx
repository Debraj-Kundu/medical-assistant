import type { Metadata } from 'next';
import HostingBanner from '@/components/HostingBanner';
import Nav from '@/components/Nav';
import './globals.css';

export const metadata: Metadata = { title: 'Veda Medical Hospital', description: 'Voice bot demo and enquiry inbox' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="flex h-screen flex-col">
        <HostingBanner />
        <Nav />
        <main className="min-h-0 flex-1">{children}</main>
      </body>
    </html>
  );
}
