import { NextResponse } from 'next/server';
import { youtubeEmbed } from '@/lib/youtube';

export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json({ embedUrl: youtubeEmbed(process.env.DEMO_VIDEO_URL) });
}
