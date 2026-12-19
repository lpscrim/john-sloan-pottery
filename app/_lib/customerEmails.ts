import type Stripe from 'stripe';
import { Resend } from 'resend';
import { escapeHtml } from './escapeHtml';
import { readReservedItems, type ReservedItem } from './reservedItems';

export type CustomerEmailKind = 'received' | 'confirmed' | 'declined';

/** The address emails are sent from, e.g. "John Sloan Pottery <orders@example.com>". */
export function fromAddress(): string {
  return process.env.RESEND_FROM_EMAIL?.trim() || 'onboarding@resend.dev';
}

/** Where customers' replies go: ORDER_REPLY_TO_EMAIL, else the order notification address. */
export function customerReplyTo(): string | undefined {
  const explicit = process.env.ORDER_REPLY_TO_EMAIL?.trim();
  if (explicit) return explicit;
  return process.env.NOTIFY_EMAIL?.split(',').map((e) => e.trim()).find(Boolean);
}

const fmt = (pence: number) => `£${(pence / 100).toFixed(2)}`;

const SUBJECTS: Record<CustomerEmailKind, string> = {
  received: 'Order received — John Sloan Pottery',
  confirmed: 'Order confirmed — John Sloan Pottery',
  declined: 'About your order — John Sloan Pottery',
};

function intro(kind: CustomerEmailKind, total: string): string {
  const p = (t: string) => `<p style="font-size:15px;line-height:1.5;margin:0 0 12px">${t}</p>`;
  if (kind === 'received') {
    return (
      p('Thank you for your order.') +
      p('Your card has been approved but <strong>not charged yet</strong>. Each piece is one of a kind, so I check it&rsquo;s ready to send before taking payment. I&rsquo;ll confirm your order, usually within a few days, and you&rsquo;ll only be charged then.') +
      p('If I can&rsquo;t fulfil it, the approval is released and you won&rsquo;t be charged.')
    );
  }
  if (kind === 'confirmed') {
    return (
      p('Good news: your order is confirmed.') +
      p(`Your card has now been charged ${total}. I&rsquo;ll get your order packed and posted soon.`)
    );
  }
  return (
    p('I&rsquo;m sorry, I&rsquo;m not able to fulfil your order this time. My pieces are one of a kind and are sometimes sold elsewhere at the same moment.') +
    p('The approval on your card has been released, so <strong>you have not been charged</strong>. Your bank may take a few days to remove the pending amount from your statement.')
  );
}

/** Builds a customer email for an order. Returns null if there is no customer address. */
export function buildCustomerEmail(
  kind: CustomerEmailKind,
  pi: Stripe.PaymentIntent,
  charge: Stripe.Charge | null,
): { to: string; subject: string; html: string } | null {
  const to = charge?.billing_details?.email ?? pi.receipt_email ?? null;
  if (!to) return null;

  const name = charge?.billing_details?.name ?? null;
  let items: ReservedItem[] = [];
  try {
    items = readReservedItems(pi.metadata);
  } catch {
    /* the email still goes, without the item list */
  }
  const shippingCost = pi.metadata?.shipping_amount ? parseInt(pi.metadata.shipping_amount, 10) : null;
  const total = pi.amount;
  const subtotal = shippingCost !== null ? total - shippingCost : null;
  const address = charge?.shipping?.address ?? pi.shipping?.address;
  const addressLine = address
    ? [address.line1, address.line2, address.city, address.postal_code, address.country].filter(Boolean).join(', ')
    : null;

  const itemsHtml = items
    .map(
      (i) => `<div style="margin-bottom:24px">
        ${i.image ? `<img src="${escapeHtml(encodeURI(i.image))}" alt="${escapeHtml(i.title)}" width="520" style="width:100%;max-width:520px;height:auto;display:block;border-radius:6px;margin-bottom:10px">` : ''}
        <p style="margin:0 0 4px;font-size:16px;font-weight:600">${escapeHtml(i.title)}</p>
        ${i.type ? `<p style="margin:0 0 4px;color:#888;font-size:13px">${escapeHtml(i.type)}</p>` : ''}
        <p style="margin:0;color:#555;font-size:14px">Qty: ${i.qty} &mdash; ${fmt(i.price)}</p>
      </div>`,
    )
    .join('');

  const hr = '<hr style="border:none;border-top:1px solid #eee;margin:24px 0">';
  const html = `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#111">
      <h1 style="font-size:22px;font-weight:600;margin:0 0 16px">${name ? `Hi ${escapeHtml(name.split(' ')[0])},` : 'Hello,'}</h1>
      ${intro(kind, fmt(total))}
      ${hr}
      <h2 style="font-size:16px;font-weight:600;margin:0 0 16px">Your order</h2>
      ${itemsHtml}
      <table style="width:100%;max-width:400px;border-collapse:collapse;font-size:14px">
        ${subtotal !== null ? `<tr><td style="color:#555;padding:4px 0">Subtotal</td><td style="text-align:right">${fmt(subtotal)}</td></tr>` : ''}
        ${shippingCost !== null ? `<tr><td style="color:#555;padding:4px 0">Shipping</td><td style="text-align:right">${shippingCost === 0 ? 'Free' : fmt(shippingCost)}</td></tr>` : ''}
        <tr><td style="padding:8px 0 4px;font-weight:600">Total${kind === 'declined' ? ' (not charged)' : kind === 'received' ? ' (charged once confirmed)' : ''}</td><td style="text-align:right;font-weight:600;padding-top:8px">${fmt(total)}</td></tr>
      </table>
      ${addressLine && kind !== 'declined' ? `${hr}<p style="font-size:14px;margin:0"><strong>Shipping to</strong><br><span style="color:#555">${escapeHtml(addressLine)}</span></p>` : ''}
      ${hr}
      <p style="font-size:14px;margin:0 0 8px">${kind === 'declined' ? 'Sorry again. ' : 'Thank you for supporting my work. '}If you have any questions, just reply to this email.</p>
      <p style="font-size:14px;margin:0">John<br><span style="color:#888">John Sloan Pottery</span></p>
    </div>`;

  return { to, subject: SUBJECTS[kind], html };
}

/**
 * Sends one customer email for an order, at most once (Resend idempotency key per
 * order and kind). Returns false if it could not be sent; true if sent, already sent,
 * or there is no customer address or email set-up.
 */
export async function sendCustomerEmail(
  kind: CustomerEmailKind,
  pi: Stripe.PaymentIntent,
  charge: Stripe.Charge | null,
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return true;
  const email = buildCustomerEmail(kind, pi, charge);
  if (!email) return true;

  try {
    const { data, error } = await new Resend(apiKey).emails.send(
      { from: fromAddress(), to: [email.to], replyTo: customerReplyTo(), subject: email.subject, html: email.html },
      { idempotencyKey: `customer-${kind}/${pi.id}` },
    );
    // Already sent on an earlier attempt
    if (error?.name === 'invalid_idempotent_request') return true;
    if (error) {
      console.error(`[CUSTOMER EMAIL FAILED] ${kind}`, pi.id, error.name, error.message);
      return false;
    }
    console.log(`[CUSTOMER EMAIL SENT] ${kind}`, pi.id, data?.id);
    return true;
  } catch (err) {
    console.error(`[CUSTOMER EMAIL FAILED] ${kind}`, pi.id, err);
    return false;
  }
}

/** Looks up the order in Stripe, then sends the customer email (see sendCustomerEmail). */
export async function sendCustomerEmailFor(kind: CustomerEmailKind, paymentIntentId: string): Promise<boolean> {
  const { getStripe } = await import('./stripe');
  const { connectOptions } = await import('./reservations');
  try {
    const pi = await getStripe().paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] }, connectOptions());
    const charge = pi.latest_charge && typeof pi.latest_charge !== 'string' ? pi.latest_charge : null;
    return await sendCustomerEmail(kind, pi, charge);
  } catch (err) {
    console.error(`[CUSTOMER EMAIL FAILED] ${kind}`, paymentIntentId, err);
    return false;
  }
}
