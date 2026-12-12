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

type Conn = { serverUrl: string; participantToken: string };
type Ended = { seconds: number; failed?: string; last?: string };

const AGENT_JOIN_MS = 15_000;

/** Ask for the microphone before connecting, so a blocked or missing mic gets a clear message, not a silent call. */
async function micProblem(): Promise<string | null> {
  if (!navigator.mediaDevices?.getUserMedia) return 'This browser cannot use a microphone here. Open the page over https or on localhost.';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    return null;
  } catch (e) {
    const name = (e as DOMException).name;
    if (name === 'NotAllowedError' || name === 'SecurityError') return 'Microphone is blocked. Click the lock icon in the address bar, allow the microphone, then try again.';
    if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone found. Plug one in or check your sound settings.';
    if (name === 'NotReadableError') return 'Another app is using the microphone. Close it and try again.';
    return 'Could not open the microphone. Check your browser settings and try again.';
  }
}

export default function VoiceWidget() {
  const [open, setOpen] = useState(false);
  const [missing, setMissing] = useState<string[] | null>(null);
  const [conn, setConn] = useState<Conn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ended, setEnded] = useState<Ended | null>(null);
  const startedAt = useRef(0);
  const lastLine = useRef('');

  // Any page can open the widget: window.dispatchEvent(new Event('veda:open')).
  useEffect(() => {
    const o = () => setOpen(true);
    window.addEventListener('veda:open', o);
    return () => window.removeEventListener('veda:open', o);
  }, []);

  useEffect(() => {
    fetch('/api/token?probe=1')
      .then(async (r) => setMissing(r.status === 503 ? (await r.json()).missing : []))
      .catch(() => setMissing([]));
  }, []);

  const start = async () => {
    setError(null);
    setEnded(null);
    setBusy(true);
    try {
      const mic = await micProblem();
      if (mic) return setError(mic);
      const r = await fetch('/api/token', { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      const body = await r.json().catch(() => ({}));
      if (r.status === 503) return setMissing(body.missing);
      if (r.status === 429) return setError(`Too many calls from this connection. Please wait ${Math.ceil((body.retry_after ?? 60) / 60)} minute(s) and try again.`);
      if (!r.ok) return setError('Could not start the call. Please try again in a moment.');
      startedAt.current = Date.now();
      lastLine.current = '';
      setConn(body);
    } catch (e) {
      setError((e as Error).name === 'TimeoutError' ? 'The server is taking too long to answer. Check your internet and try again.' : 'Could not reach the server. Check your internet and try again.');
    } finally {
      setBusy(false);
    }
  };

  const finish = (failed?: string) => {
    setConn(null);
    setEnded({ seconds: Math.round((Date.now() - startedAt.current) / 1000), failed, last: lastLine.current || undefined });
  };

  const disabled = !!missing?.length;

  return (
    <div className="fixed right-6 bottom-6 z-50 flex flex-col items-end gap-3">
      {open && (
        <div className="flex h-[480px] w-[360px] flex-col overflow-hidden rounded-3xl border border-border bg-card shadow-[0_30px_70px_-25px_rgb(15_31_16/.55)]">
          <div className="flex items-center gap-2 bg-forest px-4 py-3 text-white">
            <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />
            <span className="font-semibold">Talk to Veda</span>
            <span className="ml-auto text-xs text-white/60">English · हिन्दी · 9 more</span>
          </div>
          {disabled ? (
            <p className="m-4 rounded-md border border-border p-3 text-sm text-muted-foreground">
              Voice disabled: keys not set ({missing!.join(', ')}). Add them to <code>.env</code> and restart.
            </p>
          ) : conn ? (
            <LiveKitRoom serverUrl={conn.serverUrl} token={conn.participantToken} connect audio onDisconnected={() => finish()}
              onError={() => finish('The connection dropped. Please start the call again.')}
              onMediaDeviceFailure={() => finish('The microphone stopped working. Check it and start the call again.')}
              className="flex min-h-0 flex-1 flex-col">
              <CallPanel onEnd={() => finish()} onFail={finish} onAgentLine={(t) => (lastLine.current = t)} />
              <RoomAudioRenderer />
            </LiveKitRoom>
          ) : ended ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
              <span className={`grid h-14 w-14 place-items-center rounded-full text-2xl ${ended.failed ? 'bg-destructive/10 text-destructive' : 'bg-accent/60 text-forest'}`}>{ended.failed ? '!' : '✓'}</span>
              <div>
                <p className="font-semibold">{ended.failed ? 'The call could not continue' : 'Call ended'}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {ended.failed ?? `${Math.floor(ended.seconds / 60)}m ${String(ended.seconds % 60).padStart(2, '0')}s · Veda has passed your details to the hospital team. They will call you if anything is needed.`}
                </p>
              </div>
              {ended.last && !ended.failed && (
                <p className="w-full rounded-2xl rounded-bl-md bg-muted px-3.5 py-2.5 text-left text-sm"><span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Veda said</span>{ended.last}</p>
              )}
              <button onClick={start} disabled={busy} className="btn">{busy ? 'Connecting…' : ended.failed ? 'Try again' : 'Start a new call'}</button>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
              <p className="text-sm text-muted-foreground">Book an appointment, ask about test prices, timings or jobs. Speak in English, Hindi or Hinglish.</p>
              <button onClick={start} disabled={busy} className="btn px-6 py-3">{busy ? 'Connecting…' : 'Start call'}</button>
              {error && <p role="alert" className="rounded-xl bg-destructive/5 px-3 py-2 text-sm text-[#a8201a]">{error}</p>}
            </div>
          )}
        </div>
      )}
      <button
        onClick={() => setOpen(!open)}
        aria-label={open ? 'Close voice assistant' : 'Open voice assistant'}
        className="grid h-16 w-16 place-items-center rounded-full bg-forest text-accent shadow-[0_14px_30px_-10px_rgb(15_31_16/.7)] ring-4 ring-accent/40 transition hover:-translate-y-0.5 active:scale-95"
      >
        {open ? <span className="text-xl text-white">✕</span> : <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" /></svg>}
      </button>
    </div>
  );
}

export function CallPanel({ onEnd, onFail, onAgentLine }: { onEnd: () => void; onFail?: (msg: string) => void; onAgentLine?: (text: string) => void }) {
  const { state, audioTrack, agent } = useVoiceAssistant();

  // If Veda never joins (agent down or busy), say so instead of leaving the caller in a silent room.
  const fail = useRef(onFail);
  fail.current = onFail;
  const joined = !!agent;
  useEffect(() => {
    if (joined || !fail.current) return;
    const t = setTimeout(() => fail.current?.("Veda didn't join the call. Please try again in a minute."), AGENT_JOIN_MS);
    return () => clearTimeout(t);
  }, [joined]);
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const lines = useTranscriptions();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
    // Remember Veda's latest words, so the end card can still show them (for example the 108 / 112 advice).
    const last = [...lines].reverse().find((l) => l.participantInfo.identity !== localParticipant.identity && l.text.trim());
    if (last) onAgentLine?.(last.text);
  }, [lines, localParticipant.identity, onAgentLine]);

  return (
    <>
      <div className="flex h-24 items-center justify-center gap-3 border-b border-border [--lk-fg:var(--color-primary)] [--lk-va-bg:var(--color-muted)]">
        <BarVisualizer state={state} trackRef={audioTrack} barCount={7} className="h-14 w-40 [&>span]:rounded-full [&>span]:bg-primary/20 [&>span[data-lk-highlighted=true]]:bg-primary" />
        <span className="w-20 text-xs text-muted-foreground capitalize">{agent ? state : 'Waiting for Veda…'}</span>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 text-sm">
        {lines.map((l) => {
          const mine = l.participantInfo.identity === localParticipant.identity;
          return (
            <p key={l.streamInfo.id} className={`max-w-[85%] rounded-xl px-3 py-2 ${mine ? 'ml-auto rounded-br-md bg-forest text-white' : 'rounded-bl-md bg-muted'}`}>
              {l.text}
            </p>
          );
        })}
        <div ref={end} />
      </div>
      <div className="flex gap-2 border-t border-border p-3">
        <button onClick={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)} className="btn-ghost flex-1">
          {isMicrophoneEnabled ? 'Mute' : 'Unmute'}
        </button>
        <button onClick={onEnd} className="btn btn-danger flex-1">End call</button>
      </div>
    </>
  );
}
