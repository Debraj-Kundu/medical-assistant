import { RoomServiceClient } from 'livekit-server-sdk';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

type HistoricalRoom = {
  name: string;
  status: 'active' | 'ended' | 'stale';
  lastEventAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
  participantCount: number;
  agentName: string | null;
  llmCost: Record<string, any> | null;
};

function livekitHost() {
  const url = process.env.LIVEKIT_URL;
  return url?.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
}

function isAgent(participant: any) {
  return Boolean(participant?.permission?.agent) || String(participant?.kind ?? '').toLowerCase().includes('agent');
}

async function historicalRooms(): Promise<{ rooms: HistoricalRoom[]; error: string | null }> {
  const upstream = (process.env.TELEMETRY_API_URL || process.env.API_URL || 'http://localhost:4000').replace(/\/$/, '');
  const secret = process.env.TELEMETRY_SHARED_SECRET || 'veda-local-telemetry';
  try {
    const response = await fetch(`${upstream}/v1/telemetry/rooms`, {
      headers: { 'x-telemetry-secret': secret },
      cache: 'no-store',
    });
    if (!response.ok) return { rooms: [], error: `Telemetry API returned ${response.status}` };
    const body = await response.json() as { rooms?: HistoricalRoom[] };
    return { rooms: body.rooms ?? [], error: null };
  } catch (error) {
    return { rooms: [], error: error instanceof Error ? error.message : 'Telemetry API unavailable.' };
  }
}

function historyToSummary(room: HistoricalRoom) {
  return {
    name: room.name,
    sid: `history-${room.name}`,
    numParticipants: room.participantCount ?? 0,
    createdAt: new Date(room.startedAt ?? (room.lastEventAt ? room.lastEventAt * 1000 : Date.now())).toISOString(),
    recording: false,
    agentIdentity: null,
    agentName: room.agentName,
    callerIdentity: null,
    status: room.status,
    endedAt: room.endedAt ? new Date(room.endedAt).toISOString() : null,
    lastEventAt: room.lastEventAt ? room.lastEventAt * 1000 : null,
    llmCost: room.llmCost,
  };
}

export async function GET() {
  const historical = await historicalRooms();
  const historySummaries = historical.rooms.map(historyToSummary);
  const host = livekitHost();
  const key = process.env.LIVEKIT_API_KEY;
  const secret = process.env.LIVEKIT_API_SECRET;

  if (!host || !key || !secret) {
    return NextResponse.json({ rooms: historySummaries, configured: false, error: 'LiveKit credentials are not configured.', telemetryError: historical.error }, { headers: { 'Cache-Control': 'no-store' } });
  }

  try {
    const service = new RoomServiceClient(host, key, secret);
    const rooms = await service.listRooms();
    const activeSummaries = await Promise.all(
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
            status: 'active' as const,
            endedAt: null,
            lastEventAt: null,
            llmCost: null,
          };
        }),
    );
    const activeNames = new Set(activeSummaries.map((room) => room.name));
    const merged = [...activeSummaries, ...historySummaries.filter((room) => !activeNames.has(room.name))]
      .sort((a, b) => (a.status === 'active' ? -1 : 1) - (b.status === 'active' ? -1 : 1) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return NextResponse.json({ rooms: merged, configured: true, demo: process.env.DASHBOARD_DEMO === 'true', telemetryError: historical.error }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({ rooms: historySummaries, configured: true, error: error instanceof Error ? error.message : 'Unable to list LiveKit rooms.', telemetryError: historical.error }, { headers: { 'Cache-Control': 'no-store' } });
  }
}
