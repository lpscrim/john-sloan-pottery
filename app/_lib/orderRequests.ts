import type Stripe from 'stripe';
import { Resend } from 'resend';
import { escapeHtml } from './escapeHtml';

/** Link to the admin orders page, for emails. */
export function adminOrdersUrl(): string {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '') ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '');
  return `${base.replace(/\/$/, '')}/admin/orders`;
}

/** e.g. "Tue 24 Dec at 14:30" in UK time. */
export function formatDeadline(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const opts = { timeZone: 'Europe/London' } as const;
  return (
    d.toLocaleDateString('en-GB', { ...opts, weekday: 'short', day: 'numeric', month: 'short' }) +
    ' at ' +
    d.toLocaleTimeString('en-GB', { ...opts, hour: '2-digit', minute: '2-digit' })
  );
}

/** Emails the order notification address when an order request is close to its deadline. */
export async function sendOrderRequestReminder(pi: Stripe.PaymentIntent, deadline: number): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const notifyEmail = process.env.NOTIFY_EMAIL;
  if (!apiKey || !notifyEmail) return;

  const charge = pi.latest_charge && typeof pi.latest_charge !== 'string' ? pi.latest_charge : null;
  const who = charge?.billing_details?.name ?? charge?.billing_details?.email ?? 'a customer';
  const total = `£${(pi.amount / 100).toFixed(2)}`;
  const link = adminOrdersUrl();

  const { error } = await new Resend(apiKey).emails.send({
    from: process.env.RESEND_FROM_EMAIL ?? 'onboarding@resend.dev',
    to: notifyEmail.split(',').map((e) => e.trim()).filter(Boolean),
    subject: `Reminder: accept or decline the order from ${who} by ${formatDeadline(deadline)}`,
    html: `
      <p>The order from <strong>${escapeHtml(who)}</strong> (${total}) is still waiting for you.</p>
      <p>Please accept or decline it by <strong>${formatDeadline(deadline)}</strong> (UK time).
      If you don't, it will be declined automatically: the customer won't be charged and the pieces go back on sale.</p>
      <p><a href="${escapeHtml(link)}">Open orders</a></p>
    `,
  });
  if (error) throw new Error(`Reminder email failed: ${error.message}`);
}
