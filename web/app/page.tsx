import DemoVideo from '@/components/DemoVideo';
import Inbox from '@/components/Inbox';
import VoiceWidget from '@/components/VoiceWidget';

export default function Home() {
  return (
    <>
      <Inbox mode="staff" />
      <VoiceWidget />
      <DemoVideo />
    </>
  );
}
