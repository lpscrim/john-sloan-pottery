import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createServerSupabase } from '@/app/_lib/supabase';
import { cancelHoldsOnEtsySoldItems } from '@/app/_lib/reservations';

/**
 * Called by Make.com when an Etsy receipt is created (item sold on Etsy).
 * Sets the matching product's stock_level to 0 in Supabase, and cancels any
 * unpaid website checkout holding it, so it can't sell twice or come back on sale.
 *
 * Expected body: { listing_id: number | string }
 * Authorization: Bearer <ETSY_WEBHOOK_SECRET>
 */
export async function POST(req: NextRequest) {
  const secret = process.env.ETSY_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'ETSY_WEBHOOK_SECRET not configured' }, { status: 500 });
  }
  const authHeader = req.headers.get('authorization');
  if (authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const listingId = (body as Record<string, unknown>)?.listing_id;
  if (!listingId) {
    return NextResponse.json({ error: 'Missing listing_id' }, { status: 400 });
  }

  const supabase = createServerSupabase();
  const { data, error } = await supabase
    .from('products')
    .update({ stock_level: 0 })
    .eq('etsy_listing_id', String(listingId))
    .select('id, name, stripe_price_id');

  if (error) {
    console.error(`[ETSY SOLD] Failed to mark listing ${listingId} sold:`, error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!data || data.length === 0) {
    console.warn(`[ETSY SOLD] No product found for listing ${listingId} — may have been deleted or never imported`);
    return NextResponse.json({ warning: 'No matching product found', updated: 0 }, { status: 404 });
  }

  revalidatePath('/shop');
  revalidatePath('/');

  let holds = { cancelled: 0, failed: 0 };
  try {
    holds = await cancelHoldsOnEtsySoldItems(data.map((p) => p.stripe_price_id as string));
  } catch (err) {
    console.error(`[ETSY SOLD] Could not check website checkouts for listing ${listingId}:`, err);
  }

  console.log(`[ETSY SOLD] listing ${listingId} → stock set to 0`, data, holds);
  return NextResponse.json({ updated: data.length, checkoutsCancelled: holds.cancelled });
}
