import { AccessToken, RoomAgentDispatch, RoomConfiguration } from 'livekit-server-sdk';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const LANGS = ['en', 'hi', 'bn', 'ta', 'te', 'gu', 'kn', 'ml', 'mr', 'pa', 'od'];

const REQUIRED = ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'OPENAI_API_KEY', 'SARVAM_API_KEY'];

// On Render's free tier the voice agent sleeps when nobody pings it. The widget calls this route when the page
// opens (?probe), so a visit also wakes the agent (about a minute) before the caller presses the mic.
// AGENT_URL is optional: unset means the agent is always on (docker compose, paid plans).
let lastWake = 0;
function wakeAgent() {
  const url = process.env.AGENT_URL;
  if (!url || Date.now() - lastWake < 60_000) return;
  lastWake = Date.now();
  fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(120_000) }).catch(() => {});
}

// Each call costs speech and AI credit, so limit new calls per caller IP: 6 a minute and 40 an hour.
// In memory, per server instance: enough to stop a script looping on this route.
const LIMITS = [{ windowMs: 60_000, max: 6 }, { windowMs: 3_600_000, max: 40 }];
const hits = new Map<string, number[]>();
function limited(ip: string): number | null {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < LIMITS[LIMITS.length - 1].windowMs);
  for (const { windowMs, max } of LIMITS) {
    const inWindow = list.filter((t) => now - t < windowMs);
    if (inWindow.length >= max) return Math.ceil((inWindow[0] + windowMs - now) / 1000);
  }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 3_600_000)) hits.delete(k);
  return null;
}

export async function GET(req: Request) {
  const missing = REQUIRED.filter((k) => !process.env[k]);
  if (missing.length) return NextResponse.json({ error: 'keys_not_set', missing }, { status: 503 });
  wakeAgent();
  if (new URL(req.url).searchParams.has('probe')) return NextResponse.json({ ok: true });

  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('x-real-ip') || 'local';
  const wait = limited(ip);
  if (wait !== null) {
    return NextResponse.json({ error: 'too_many_calls', retry_after: wait }, { status: 429, headers: { 'Retry-After': String(wait) } });
  }

  const params = new URL(req.url).searchParams;
  const interpreter = params.get('mode') === 'interpreter';
  const a = params.get('a') ?? 'en';
  const b = params.get('b') ?? 'hi';
  if (interpreter && (!LANGS.includes(a) || !LANGS.includes(b) || a === b)) {
    return NextResponse.json({ error: 'pick two different supported languages' }, { status: 400 });
  }
  const metadata = interpreter ? JSON.stringify({ mode: 'interpreter', languages: [a, b] }) : undefined;
  const roomName = `${interpreter ? 'interp' : 'veda'}-${crypto.randomUUID()}`;
  const token = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
    identity: `caller-${crypto.randomUUID().slice(0, 8)}`,
    name: 'Caller',
    ttl: '15m',
  });
  token.addGrant({ room: roomName, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
  token.roomConfig = new RoomConfiguration({
    agents: [new RoomAgentDispatch({ agentName: process.env.LIVEKIT_AGENT_NAME || 'veda', metadata })],
  });
  return NextResponse.json(
    { serverUrl: process.env.LIVEKIT_URL, roomName, participantToken: await token.toJwt() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
