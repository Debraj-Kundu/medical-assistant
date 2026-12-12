import Link from 'next/link';
import type { ReactNode } from 'react';

/** A patient's name that opens their enquiry (with its follow-ups), or plain text when no enquiry is linked. */
export default function PatientLink({ enquiryId, children, className = '' }: { enquiryId?: string | null; children: ReactNode; className?: string }) {
  if (!enquiryId) return <span className={className}>{children}</span>;
  return (
    <Link href={`/enquiries?enquiry=${enquiryId}`} onClick={(e) => e.stopPropagation()} title="Open their enquiry"
      className={`${className} underline-offset-2 hover:text-primary hover:underline`}>
      {children}
    </Link>
  );
}
