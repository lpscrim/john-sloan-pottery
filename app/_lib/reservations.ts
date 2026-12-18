import type Stripe from 'stripe';
import { revalidatePath } from 'next/cache';
import { getStripe } from './stripe';
import { createServerSupabase } from './supabase';
import { etsySoldMetadata, readReservedItems, stockItems, stockItemsToRestore } from './reservedItems';

/** How long an unpaid checkout may hold stock. */
export const RESERVATION_MINUTES = 30;

/** Extra time for customers part-way through a bank check or on a payment page such as Klarna. */
const AUTHENTICATING_EXTRA_MINUTES = 30;

const CANCELLABLE = ['requires_payment_method', 'requires_confirmation', 'requires_action'];

export function connectOptions(): Stripe.RequestOptions | undefined {
  const stripeAccount = process.env.STRIPE_CONNECT_CLIENT_ACCOUNT_ID?.trim();
  return stripeAccount ? { stripeAccount } : undefined;
}

/**
 * Cancels an unpaid PaymentIntent and puts its stock back.
 * Returns false if it can no longer be cancelled (paid, processing or already cancelled).
 *
 * Stripe only lets a PaymentIntent be cancelled once, so if two callers race,
 * only the one whose cancel succeeds restores the stock.
 */
export async function releaseReservation(pi: Stripe.PaymentIntent): Promise<boolean> {
  if (!CANCELLABLE.includes(pi.status)) return false;

  const stripe = getStripe();
  const opts = connectOptions();

  // Flag first, so the payment_intent.canceled webhook skips its own restore.
  await stripe.paymentIntents.update(pi.id, { metadata: { stock_restored: 'true' } }, opts);

  let cancelled: Stripe.PaymentIntent;
  try {
    cancelled = await stripe.paymentIntents.cancel(pi.id, {}, opts);
  } catch (err) {
    const latest = await stripe.paymentIntents.retrieve(pi.id, {}, opts);
    if (!CANCELLABLE.includes(latest.status)) return false;
    // Still open: clear the flag so a later cancellation restores the stock.
    await stripe.paymentIntents.update(pi.id, { metadata: { stock_restored: '' } }, opts);
    throw err;
  }

  // Read the items from Stripe's reply, which has the latest metadata, so a piece
  // marked as sold on Etsy a moment ago is not put back on sale
  const reserved = stockItemsToRestore(cancelled.metadata);
  if (reserved.length > 0) {
    const { error } = await createServerSupabase().rpc('restore_stock', { items: reserved });
    if (error) throw new Error(`Failed to restore stock for ${pi.id}: ${error.message}`);
    revalidatePath('/shop');
    revalidatePath('/');
  }
  return true;
}

/**
 * Releases unpaid checkouts whose reservation has run out. Only touches
 * PaymentIntents with reservation_expires_at, so ones created before this
 * existed (whose stock may have been corrected by hand) are left alone.
 */
export async function releaseExpiredReservations(now = Date.now()) {
  const nowSeconds = Math.floor(now / 1000);
  let released = 0;
  let failed = 0;

  const recent = getStripe().paymentIntents.list(
    { limit: 100, created: { gte: nowSeconds - 3 * 24 * 60 * 60 } },
    connectOptions(),
  );
  for await (const pi of recent) {
    const expiresAt = Number(pi.metadata?.reservation_expires_at);
    if (!expiresAt) continue;
    const extraSeconds = pi.status === 'requires_action' ? AUTHENTICATING_EXTRA_MINUTES * 60 : 0;
    if (expiresAt + extraSeconds > nowSeconds) continue;
    try {
      if (await releaseReservation(pi)) released++;
    } catch (err) {
      failed++;
      console.error(`[RESERVATIONS] Failed to release ${pi.id}:`, err);
    }
  }
  return { released, failed };
}

/**
 * Called when pieces sell on Etsy. Any unpaid website checkout holding one of them
 * is cancelled, as the piece is gone, and its other items are put back on sale.
 * The Etsy-sold pieces are recorded on the checkout first, so they are never put back.
 * Paid orders are left alone.
 */
export async function cancelHoldsOnEtsySoldItems(priceIds: string[], now = Date.now()) {
  const sold = new Set(priceIds.filter(Boolean));
  let cancelled = 0;
  let failed = 0;
  if (sold.size === 0) return { cancelled, failed };

  const stripe = getStripe();
  const opts = connectOptions();
  const recent = stripe.paymentIntents.list(
    { limit: 100, created: { gte: Math.floor(now / 1000) - 3 * 24 * 60 * 60 } },
    opts,
  );
  for await (const pi of recent) {
    if (!CANCELLABLE.includes(pi.status)) continue;
    let held: string[];
    try {
      held = stockItems(readReservedItems(pi.metadata))
        .map((item) => item.stripe_price_id)
        .filter((id) => sold.has(id));
    } catch {
      continue;
    }
    if (held.length === 0) continue;

    try {
      const marked = await stripe.paymentIntents.update(
        pi.id,
        { metadata: etsySoldMetadata(pi.metadata, held) },
        opts,
      );
      if (await releaseReservation(marked)) cancelled++;
      console.log(`[RESERVATIONS] Cancelled checkout ${pi.id}: ${held.join(', ')} sold on Etsy`);
    } catch (err) {
      failed++;
      console.error(`[RESERVATIONS] Failed to cancel checkout ${pi.id} after an Etsy sale:`, err);
    }
  }
  return { cancelled, failed };
}
