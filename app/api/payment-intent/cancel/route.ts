import { NextRequest, NextResponse } from 'next/server';
import { getStripe } from '@/app/_lib/stripe';
import { connectOptions, releaseReservation } from '@/app/_lib/reservations';

export async function POST(req: NextRequest) {
  try {
    const { paymentIntentId, cancelToken } = await req.json();
    if (typeof paymentIntentId !== 'string' || !paymentIntentId) {
      return NextResponse.json({ error: 'Missing paymentIntentId' }, { status: 400 });
    }
    if (typeof cancelToken !== 'string' || !cancelToken) {
      return NextResponse.json({ error: 'Missing cancelToken' }, { status: 400 });
    }

    const stripe = getStripe();

    const pi = await stripe.paymentIntents.retrieve(paymentIntentId, {}, connectOptions());

    if (pi.metadata?.cancel_token !== cancelToken) {
      return NextResponse.json({ error: 'Invalid cancel token' }, { status: 403 });
    }

    if (!(await releaseReservation(pi))) {
      return NextResponse.json({ cancelled: false, reason: 'not_cancellable' });
    }

    return NextResponse.json({ cancelled: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to cancel payment';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
