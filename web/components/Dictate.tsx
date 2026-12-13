'use client';

import { useRef, useState } from 'react';
import { api } from '@/lib/api';

type Result = { transcript: string; engine: 'wispr' | 'openai'; patch: Record<string, unknown>; note: string | null };

/** Any recording -> 16 kHz mono PCM16 WAV, base64 (the format Wispr Flow's API takes). */
export async function toWav16k(blob: Blob): Promise<string> {
  const decoded = await new AudioContext().decodeAudioData(await blob.arrayBuffer());
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const pcm = (await offline.startRendering()).getChannelData(0);
  const buf = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); buf.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  buf.setUint32(16, 16, true); buf.setUint16(20, 1, true); buf.setUint16(22, 1, true); buf.setUint32(24, 16000, true);
  buf.setUint32(28, 32000, true); buf.setUint16(32, 2, true); buf.setUint16(34, 16, true); str(36, 'data'); buf.setUint32(40, pcm.length * 2, true);
  pcm.forEach((s, i) => buf.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  let bin = '';
  const bytes = new Uint8Array(buf.buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export default function Dictate({ enquiryId, current, onPatch }: { enquiryId: string; current: Record<string, unknown>; onPatch: (patch: Record<string, unknown>) => void }) {
  const [state, setState] = useState<'idle' | 'recording' | 'working'>('idle');
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);

  const start = async () => {
    setError(null);
    setResult(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const r = new MediaRecorder(stream);
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setState('working');
        try {
          const audio = await toWav16k(new Blob(chunks, { type: r.mimeType }));
          const res = await api<Result>(`/v1/enquiries/${enquiryId}/dictate`, { method: 'POST', body: JSON.stringify({ audio, current }) });
          setResult(res);
          onPatch(res.patch);
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setState('idle');
        }
      };
      rec.current = r;
      r.start();
      setState('recording');
    } catch {
      setError('Microphone permission is needed to dictate.');
    }
  };

  return (
    <div className="rounded-2xl border border-[#cfe9b4] bg-accent/25 p-4">
      <div className="flex items-center gap-3">
        <button type="button" disabled={state === 'working'} onClick={() => (state === 'recording' ? rec.current?.stop() : start())}
          className={`rounded-full px-4 py-2 text-sm font-semibold text-white ${state === 'recording' ? 'animate-pulse bg-destructive' : 'bg-forest'} disabled:opacity-60`}>
          {state === 'recording' ? '■ Stop' : state === 'working' ? 'Understanding…' : '🎙 Dictate changes'}
        </button>
        <p className="text-xs text-muted-foreground">Say what to change, e.g. “mobile is 98765 43210, move it to next Monday at 5 pm”. Powered by Wispr Flow.</p>
      </div>
      {result && (
        <div className="mt-2 text-sm">
          <p><span className="text-xs font-semibold uppercase text-forest">{result.engine === 'wispr' ? 'Wispr Flow' : 'Fallback STT'}:</span> “{result.transcript}”</p>
          <p className="text-xs text-muted-foreground">
            {Object.keys(result.patch).length ? `Filled ${Object.keys(result.patch).length} field(s) below, highlighted. Check, then Save.` : 'No field changes found.'}
            {result.note ? ` ${result.note}` : ''}
          </p>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </div>
  );
}
