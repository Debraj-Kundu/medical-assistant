'use client';

import { LiveKitRoom, RoomAudioRenderer } from '@livekit/components-react';
import { Join } from '@/lib/api';
import { CallPanel } from './VoiceWidget';

/** A browser call into a room the api prepared (follow-up test, interpreter). */
export default function RoomCall({ join, onEnd, className = 'h-[420px]' }: { join: Join; onEnd: () => void; className?: string }) {
  return (
    <div className={`flex flex-col overflow-hidden rounded-xl border border-border bg-card ${className}`}>
      <LiveKitRoom serverUrl={join.serverUrl} token={join.participantToken} connect audio onDisconnected={onEnd} className="flex min-h-0 flex-1 flex-col">
        <CallPanel onEnd={onEnd} />
        <RoomAudioRenderer />
      </LiveKitRoom>
    </div>
  );
}
