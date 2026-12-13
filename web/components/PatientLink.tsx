'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

/** A patient's name that opens their enquiry in the current portal, or plain text when no enquiry is linked. */
export default function PatientLink({ enquiryId, children, className = '' }: { enquiryId?: string | null; children: ReactNode; className?: string }) {
  const path = usePathname();
  if (!enquiryId) return <span className={className}>{children}</span>;
  const base = path.startsWith('/hospital') ? '/hospital/enquiries' : '/admin/enquiries';
  return (
    <Link href={`${base}?enquiry=${enquiryId}`} onClick={(e) => e.stopPropagation()} title="Open their enquiry"
      className={`${className} underline-offset-2 hover:text-primary hover:underline`}>
      {children}
    </Link>
  );
}
