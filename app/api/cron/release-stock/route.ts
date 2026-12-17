import { NextRequest, NextResponse } from 'next/server';
import { releaseExpiredReservations } from '@/app/_lib/reservations';

export const dynamic = 'force-dynamic';

/** Called by Vercel Cron (see vercel.json), which sends CRON_SECRET as a bearer token. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 500 });
  }
  if (req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const result = await releaseExpiredReservations();
  return NextResponse.json(result, { status: result.failed > 0 ? 500 : 200 });
}
