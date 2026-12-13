import HospitalSidebar from '@/components/HospitalSidebar';

export default function HospitalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-screen">
      <HospitalSidebar />
      <main className="min-w-0 flex-1 overflow-hidden bg-white">{children}</main>
    </div>
  );
}
