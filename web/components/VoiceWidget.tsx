'use client';

import {
  BarVisualizer,
  LiveKitRoom,
  RoomAudioRenderer,
  useLocalParticipant,
  useTranscriptions,
  useVoiceAssistant,
} from '@livekit/components-react';
import { useEffect, useRef, useState } from 'react';
import { Spinner, useAfter } from './Loading';

type Conn = { serverUrl: string; participantToken: string };

export default function VoiceWidget() {
  const [open, setOpen] = useState(false);
  const [missing, setMissing] = useState<string[] | null>(null);
  const [conn, setConn] = useState<Conn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    fetch('/api/token?probe=1')
      .then(async (r) => setMissing(r.status === 503 ? (await r.json()).missing : []))
      .catch(() => setMissing([]));
  }, []);

  const start = async () => {
    setError(null);
    setStarting(true);
    try {
      const r = await fetch('/api/token', { cache: 'no-store' });
      const body = await r.json().catch(() => ({}));
      if (r.status === 503) return setMissing(body.missing);
      if (!r.ok) return setError('Could not start the call.');
      setConn(body);
    } catch {
      setError('Could not start the call.');
    } finally {
      setStarting(false);
    }
  };

  const disabled = !!missing?.length;

  return (
    <div className="fixed right-6 bottom-6 z-50 flex flex-col items-end gap-3">
      {open && (
        <div className="flex h-[480px] w-[360px] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl shadow-black/60">
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <span className="h-2 w-2 rounded-full bg-primary" />
            <span className="font-semibold">Talk to Veda</span>
            <span className="ml-auto text-xs text-muted-foreground">English · हिन्दी</span>
          </div>
          {disabled ? (
            <p className="m-4 rounded-md border border-border p-3 text-sm text-muted-foreground">
              Voice disabled: keys not set ({missing!.join(', ')}). Add them to <code>.env</code> and restart.
            </p>
          ) : conn ? (
            <LiveKitRoom serverUrl={conn.serverUrl} token={conn.participantToken} connect audio onDisconnected={() => setConn(null)}
              onError={(e) => setError(e.message)} className="flex min-h-0 flex-1 flex-col">
              <CallPanel onEnd={() => setConn(null)} />
              <RoomAudioRenderer />
            </LiveKitRoom>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
              <p className="text-sm text-muted-foreground">Book an appointment, ask about test prices, timings or jobs. Speak in English, Hindi or Hinglish.</p>
              <button onClick={start} disabled={starting} className="btn btn-primary btn-lg rounded-full">
                {starting ? <><Spinner /> Connecting…</> : 'Start call'}
              </button>
              {error && <p className="text-sm text-destructive">{error}</p>}
            </div>
          )}
        </div>
      )}
      <button
        onClick={() => setOpen(!open)}
        aria-label={open ? 'Close voice assistant' : 'Open voice assistant'}
        className="grid h-20 w-20 place-items-center overflow-hidden rounded-full border-2 border-primary bg-white text-2xl text-primary shadow-lg shadow-primary/30 transition hover:scale-105"
      >
        {open ? '✕' : (
          <video src="/veda-bot.mp4?v=2" autoPlay loop muted playsInline aria-hidden className="h-full w-full scale-125 object-cover"
            // React doesn't render the `muted` attribute, and browsers only autoplay muted video, so set it and start it here.
            ref={(v) => { if (v) { v.muted = true; v.play().catch(() => {}); } }} />
        )}
      </button>
    </div>
  );
}

function CallPanel({ onEnd }: { onEnd: () => void }) {
  const { state, audioTrack } = useVoiceAssistant();
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const lines = useTranscriptions();
  const end = useRef<HTMLDivElement>(null);
  // Until Veda joins and is ready, say so. A sleeping free-tier agent can take about a minute.
  const joining = state === 'disconnected' || state === 'connecting' || state === 'initializing';
  const slowJoin = useAfter(joining, 8000);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [lines]);

  return (
    <>
      <div className="flex h-12 items-center justify-center gap-3 border-b border-border [--lk-fg:var(--color-primary)] [--lk-va-bg:var(--color-muted)]">
        <BarVisualizer state={state} trackRef={audioTrack} barCount={7} className="h-8 w-40 [&>span]:rounded-full [&>span]:bg-primary/30 [&>span[data-lk-highlighted=true]]:bg-primary" />
        <span className="w-20 text-xs text-muted-foreground capitalize">{state}</span>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 text-sm">
        {joining && (
          <p role="status" className="flex items-start gap-2 rounded-md border border-border bg-muted/50 p-3 text-muted-foreground">
            <Spinner className="mt-0.5 text-primary" />
            <span>
              {slowJoin
                ? 'Veda is waking up. Free hosting sleeps after 15 minutes of inactivity, so this can take up to a minute. Please stay on the call.'
                : 'Connecting to Veda…'}
            </span>
          </p>
        )}
        {lines.map((l) => {
          const mine = l.participantInfo.identity === localParticipant.identity;
          return (
            <p key={l.streamInfo.id} className={`max-w-[85%] rounded-xl px-3 py-2 ${mine ? 'ml-auto bg-primary/15 text-foreground' : 'bg-muted'}`}>
              {l.text}
            </p>
          );
        })}
        <div ref={end} />
      </div>
      <div className="flex gap-2 border-t border-border p-3">
        <button onClick={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)} className="btn btn-outline flex-1">
          {isMicrophoneEnabled ? 'Mute' : 'Unmute'}
        </button>
        <button onClick={onEnd} className="btn btn-destructive flex-1">End call</button>
      </div>
    </>
  );
}
