import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const room = params.get('room');
  const after = params.get('after') ?? '0';
  const upstream = (process.env.TELEMETRY_API_URL || process.env.API_URL || 'http://localhost:4000').replace(/\/$/, '');
  const secret = process.env.TELEMETRY_SHARED_SECRET || 'veda-local-telemetry';

  if (!room || !/^veda-[a-zA-Z0-9-]+$/.test(room)) {
    return NextResponse.json({ error: 'A valid room is required.' }, { status: 400 });
  }
  if (!/^\d+$/.test(after)) {
    return NextResponse.json({ error: 'after must be a non-negative integer.' }, { status: 400 });
  }

  try {
    const response = await fetch(`${upstream}/v1/telemetry?room=${encodeURIComponent(room)}&after=${after}`, {
      headers: { 'x-telemetry-secret': secret },
      cache: 'no-store',
    });
    const body = await response.json();
    return NextResponse.json(body, { status: response.status, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Telemetry API unavailable.' }, { status: 502 });
  }
}
