import { AccessToken, RoomAgentDispatch, RoomConfiguration } from 'livekit-server-sdk';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const REQUIRED = ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'OPENAI_API_KEY', 'DEEPGRAM_API_KEY', 'ELEVEN_API_KEY'];

export async function GET(req: Request) {
  const missing = REQUIRED.filter((k) => !process.env[k]);
  if (missing.length) return NextResponse.json({ error: 'keys_not_set', missing }, { status: 503 });
  if (new URL(req.url).searchParams.has('probe')) return NextResponse.json({ ok: true });

  const roomName = `veda-${crypto.randomUUID()}`;
  const token = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
    identity: `caller-${crypto.randomUUID().slice(0, 8)}`,
    name: 'Caller',
    ttl: '15m',
  });
  token.addGrant({ room: roomName, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
  token.roomConfig = new RoomConfiguration({
    agents: [new RoomAgentDispatch({ agentName: process.env.LIVEKIT_AGENT_NAME || 'veda' })],
  });
  return NextResponse.json(
    { serverUrl: process.env.LIVEKIT_URL, roomName, participantToken: await token.toJwt() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
