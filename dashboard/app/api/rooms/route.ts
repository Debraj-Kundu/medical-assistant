import { RoomServiceClient } from 'livekit-server-sdk';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function livekitHost() {
  const url = process.env.LIVEKIT_URL;
  return url?.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
}

function isAgent(participant: any) {
  return Boolean(participant?.permission?.agent) || String(participant?.kind ?? '').toLowerCase().includes('agent');
}

export async function GET() {
  const host = livekitHost();
  const key = process.env.LIVEKIT_API_KEY;
  const secret = process.env.LIVEKIT_API_SECRET;

  if (!host || !key || !secret) {
    return NextResponse.json({ rooms: [], configured: false, error: 'LiveKit credentials are not configured.' });
  }

  try {
    const service = new RoomServiceClient(host, key, secret);
    const rooms = await service.listRooms();
    const summaries = await Promise.all(
      rooms
        .filter((room: any) => String(room.name).startsWith('veda-'))
        .map(async (room: any) => {
          const participants = await service.listParticipants(room.name);
          const agent = participants.find(isAgent);
          const caller = participants.find((participant: any) => !isAgent(participant) && !String(participant.identity).startsWith('dashboard-'));
          const creationTime = Number(room.creationTime ?? Math.floor(Date.now() / 1000));
          return {
            name: room.name,
            sid: room.sid,
            numParticipants: room.numParticipants ?? participants.length,
            createdAt: new Date(creationTime < 10_000_000_000 ? creationTime * 1000 : creationTime).toISOString(),
            recording: Boolean(room.activeRecording),
            agentIdentity: agent?.identity ?? null,
            agentName: agent?.name ?? null,
            callerIdentity: caller?.identity ?? null,
          };
        }),
    );
    return NextResponse.json({ rooms: summaries, configured: true, demo: process.env.DASHBOARD_DEMO === 'true' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({ rooms: [], configured: true, error: error instanceof Error ? error.message : 'Unable to list LiveKit rooms.' }, { status: 502 });
  }
}
