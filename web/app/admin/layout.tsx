import Sidebar from '@/components/Sidebar';
import VoiceWidget from '@/components/VoiceWidget';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-screen">
      <Sidebar />
      <main className="min-w-0 flex-1 overflow-hidden bg-white">{children}</main>
      <VoiceWidget />
    </div>
  );
}
