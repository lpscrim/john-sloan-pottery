'use server';
import { revalidatePath } from 'next/cache';
import { createServerSupabase } from '@/app/_lib/supabase';
import { requireAdminUser } from '@/app/_lib/adminAuth';
import { acceptOrderRequest, declineOrderRequest } from '@/app/_lib/reservations';
import { sendCustomerEmailFor } from '@/app/_lib/customerEmails';

export async function setDispatched(sessionId: string, dispatched: boolean) {
  await requireAdminUser();
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 255 || typeof dispatched !== 'boolean') {
    throw new Error('Invalid order');
  }

  const supabase = createServerSupabase();
  const { error } = await supabase.from('order_tracking').upsert(
    {
      stripe_session_id: sessionId,
      dispatched,
      dispatched_at: dispatched ? new Date().toISOString() : null,
    },
    { onConflict: 'stripe_session_id' }
  );
  if (error) throw new Error(error.message);
  revalidatePath('/admin/orders');
}

function checkPaymentIntentId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !/^pi_[A-Za-z0-9_]{1,250}$/.test(id)) throw new Error('Invalid order');
}

/** Takes the payment for an order request. */
export async function acceptOrder(paymentIntentId: string): Promise<{ ok: boolean; message?: string }> {
  await requireAdminUser();
  checkPaymentIntentId(paymentIntentId);
  const ok = await acceptOrderRequest(paymentIntentId);
  revalidatePath('/admin/orders');
  if (!ok) return { ok, message: 'This order is no longer waiting. Refresh the page.' };
  const emailed = await sendCustomerEmailFor('confirmed', paymentIntentId);
  return emailed ? { ok } : { ok, message: 'Payment taken, but the confirmation email to the customer could not be sent. Please email them.' };
}

/** Releases the card hold (customer not charged) and puts the pieces back on sale. */
export async function declineOrder(paymentIntentId: string): Promise<{ ok: boolean; message?: string }> {
  await requireAdminUser();
  checkPaymentIntentId(paymentIntentId);
  const ok = await declineOrderRequest(paymentIntentId);
  revalidatePath('/admin/orders');
  revalidatePath('/shop');
  revalidatePath('/');
  if (!ok) return { ok, message: 'This order is no longer waiting. Refresh the page.' };
  const emailed = await sendCustomerEmailFor('declined', paymentIntentId);
  return emailed ? { ok } : { ok, message: 'Order declined, but the email to the customer could not be sent. Please let them know.' };
}
