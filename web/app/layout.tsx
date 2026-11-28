import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = { title: 'Veda Medical Hospital', description: 'Voice bot demo and enquiry inbox' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="flex h-screen flex-col">
        <header className="flex items-center gap-6 border-b border-border bg-card px-5 py-3">
          <Link href="/" className="font-semibold text-foreground">
            <span className="text-primary">●</span> Veda Medical Hospital
          </Link>
          <nav className="flex gap-4 text-sm text-muted-foreground">
            <Link href="/" className="hover:text-foreground">Enquiries</Link>
            <Link href="/hospital" className="hover:text-foreground">Hospital dashboard</Link>
          </nav>
          <Link href="/configuration" className="ml-auto rounded-md border border-border px-3 py-1.5 text-sm hover:border-primary">
            Configuration
          </Link>
        </header>
        <main className="min-h-0 flex-1">{children}</main>
      </body>
    </html>
  );
}
