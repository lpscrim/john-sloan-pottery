import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { buildCustomerEmail } from './customerEmails';

const pi = {
  id: 'pi_1',
  amount: 5100,
  metadata: {
    shipping_amount: '600',
    reserved_items: JSON.stringify([{ stripe_price_id: 'price_1', qty: 1, title: 'Bowl <b>', price: 4500, image: '' }]),
  },
} as unknown as Stripe.PaymentIntent;
const charge = {
  billing_details: { name: 'Ann <script>Buyer', email: 'ann@example.com' },
  shipping: { address: { line1: '1 High St', city: 'Portree', postal_code: 'IV51', country: 'GB' } },
} as unknown as Stripe.Charge;

describe('buildCustomerEmail', () => {
  it('order received: not charged yet, with items, totals and address', () => {
    const e = buildCustomerEmail('received', pi, charge)!;
    expect(e.to).toBe('ann@example.com');
    expect(e.subject).toBe('Order received — John Sloan Pottery');
    expect(e.html).toContain('not charged yet');
    expect(e.html).toContain('£51.00');
    expect(e.html).toContain('£6.00');
    expect(e.html).toContain('Portree');
  });

  it('confirmed: says the card has been charged', () => {
    const e = buildCustomerEmail('confirmed', pi, charge)!;
    expect(e.subject).toBe('Order confirmed — John Sloan Pottery');
    expect(e.html).toContain('charged £51.00');
  });

  it('declined: says not charged, no shipping address', () => {
    const e = buildCustomerEmail('declined', pi, charge)!;
    expect(e.subject).toBe('About your order — John Sloan Pottery');
    expect(e.html).toContain('you have not been charged');
    expect(e.html).not.toContain('Portree');
  });

  it('escapes customer and item text', () => {
    const e = buildCustomerEmail('received', pi, charge)!;
    expect(e.html).not.toContain('<script>');
    expect(e.html).toContain('Bowl &lt;b&gt;');
  });

  it('no email address: nothing to send', () => {
    expect(buildCustomerEmail('received', pi, { billing_details: {} } as Stripe.Charge)).toBeNull();
  });
});
