import { NextRequest, NextResponse } from 'next/server';
import { handleOrderRequestDeadlines, releaseExpiredReservations } from '@/app/_lib/reservations';
import { sendOrderRequestReminder } from '@/app/_lib/orderRequests';
import { sendCustomerEmailFor } from '@/app/_lib/customerEmails';

export const dynamic = 'force-dynamic';

/**
 * Releases unpaid checkouts, and reminds John about / auto-declines order requests near their deadline.
 * Called by Vercel Cron (see vercel.json), which sends CRON_SECRET as a bearer token. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 500 });
  }
  if (req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const result = await releaseExpiredReservations();
  const requests = await handleOrderRequestDeadlines(sendOrderRequestReminder, (pi) =>
    sendCustomerEmailFor('declined', pi.id),
  );
  const failed = result.failed + requests.failed;
  return NextResponse.json({ ...result, requests }, { status: failed > 0 ? 500 : 200 });
}
