import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createServerSupabase } from '@/app/_lib/supabase';
import { cancelHoldsOnEtsySoldItems } from '@/app/_lib/reservations';
import { planEtsyStockSync, type EtsyListingQuantity, type LinkedProduct } from '@/app/_lib/etsyStockSync';

/**
 * Called by Make.com on a schedule (every 4 hours) with Etsy's active listings.
 * Reduces website stock where Etsy has fewer, and marks pieces sold out once they
 * drop off Etsy's active list (see planEtsyStockSync for the safety rules).
 * Never increases website stock, and never changes anything on Etsy.
 *
 * Expected body: the raw Etsy GET /listings response — { count: number; results: Array<{ listing_id: number | string; quantity: number }> }
 * Authorization: Bearer <ETSY_WEBHOOK_SECRET>
 */

const ACTIVE_IDS_KEY = 'etsy_active_listing_ids';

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

  const parsed = body as Record<string, unknown>;
  // Accept either { results: [...] } (raw Etsy response) or { listings: [...] }
  const listings = (parsed?.results ?? parsed?.listings) as EtsyListingQuantity[] | undefined;
  if (!Array.isArray(listings) || listings.length === 0) {
    return NextResponse.json({ error: 'Missing or empty listings array' }, { status: 400 });
  }

  const supabase = createServerSupabase();
  const [{ data: products, error }, { data: stored }] = await Promise.all([
    supabase
      .from('products')
      .select('id, stock_level, etsy_listing_id, stripe_price_id')
      .not('etsy_listing_id', 'is', null),
    supabase.from('settings').select('value').eq('key', ACTIVE_IDS_KEY).maybeSingle(),
  ]);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!products || products.length === 0) {
    return NextResponse.json({ synced: 0, message: 'No Etsy-linked products found' });
  }

  let previousActiveIds: string[] | null = null;
  try {
    const value = stored?.value ? JSON.parse(stored.value) : null;
    if (Array.isArray(value)) previousActiveIds = value.map(String);
  } catch {
    previousActiveIds = null;
  }

  const plan = planEtsyStockSync({
    listings,
    count: parsed.count,
    products: products as LinkedProduct[],
    previousActiveIds,
  });

  for (const r of plan.reductions) {
    const { error: updateError } = await supabase.from('products').update({ stock_level: r.to }).eq('id', r.id);
    if (updateError) console.error(`[ETSY SYNC] Failed to lower stock for listing ${r.listing_id}:`, updateError.message);
  }

  for (const s of plan.soldOut) {
    if (s.from <= 0) continue;
    const { error: updateError } = await supabase.from('products').update({ stock_level: 0 }).eq('id', s.id);
    if (updateError) console.error(`[ETSY SYNC] Failed to mark listing ${s.listing_id} sold out:`, updateError.message);
  }

  let holds = { cancelled: 0, failed: 0 };
  if (plan.soldOut.length > 0) {
    try {
      holds = await cancelHoldsOnEtsySoldItems(
        plan.soldOut.map((s) => s.stripe_price_id).filter((id): id is string => Boolean(id)),
      );
    } catch (err) {
      console.error('[ETSY SYNC] Could not check website checkouts for sold pieces:', err);
    }
  }

  if (plan.activeIdsToStore) {
    const { error: storeError } = await supabase
      .from('settings')
      .upsert({ key: ACTIVE_IDS_KEY, value: JSON.stringify(plan.activeIdsToStore) }, { onConflict: 'key' });
    if (storeError) console.error('[ETSY SYNC] Failed to remember active listings:', storeError.message);
  }

  if (plan.tooManyGone) {
    console.error('[ETSY SYNC] Too many pieces missing from Etsy at once; none marked sold out. Check the Make.com scenario.');
  }

  const changed = plan.reductions.length + plan.soldOut.filter((s) => s.from > 0).length;
  if (changed > 0) {
    revalidatePath('/shop');
    revalidatePath('/');
  }

  return NextResponse.json({
    synced: changed,
    complete: plan.complete,
    results: plan.reductions,
    soldOut: plan.soldOut.map((s) => ({ listing_id: s.listing_id, from: s.from })),
    checkoutsCancelled: holds.cancelled,
    ...(plan.tooManyGone ? { warning: 'Too many pieces missing from Etsy at once; none marked sold out' } : {}),
  });
}
