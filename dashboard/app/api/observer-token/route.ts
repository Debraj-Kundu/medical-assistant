import { AccessToken } from 'livekit-server-sdk';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const room = new URL(request.url).searchParams.get('room');
  const serverUrl = process.env.LIVEKIT_URL;
  const key = process.env.LIVEKIT_API_KEY;
  const secret = process.env.LIVEKIT_API_SECRET;

  if (!room || !/^veda-[a-zA-Z0-9-]+$/.test(room)) {
    return NextResponse.json({ error: 'A valid room is required.' }, { status: 400 });
  }
  if (!serverUrl || !key || !secret) {
    return NextResponse.json({ error: 'LiveKit credentials are not configured.' }, { status: 503 });
  }

  const token = new AccessToken(key, secret, {
    identity: `dashboard-${crypto.randomUUID().slice(0, 12)}`,
    name: 'Veda Signal observer',
    ttl: '10m',
  });
  token.addGrant({
    room,
    roomJoin: true,
    canPublish: false,
    canSubscribe: true,
    canPublishData: true,
    hidden: true,
  });

  return NextResponse.json({ serverUrl, participantToken: await token.toJwt() }, { headers: { 'Cache-Control': 'no-store' } });
}
