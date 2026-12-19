import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { acceptDeadline } from './reservations';
import { formatDeadline } from './orderRequests';

const pi = (extra: Partial<Stripe.PaymentIntent>) =>
  ({ id: 'pi_1', created: 1_766_000_000, metadata: {}, latest_charge: null, ...extra }) as Stripe.PaymentIntent;

describe('acceptDeadline', () => {
  it("uses Stripe's capture deadline for card payments", () => {
    const charge = { payment_method_details: { card: { capture_before: 1_766_400_000 } } } as unknown as Stripe.Charge;
    expect(acceptDeadline(pi({ latest_charge: charge }))).toBe(1_766_400_000);
  });

  it('falls back to 7 days after ordering', () => {
    expect(acceptDeadline(pi({}))).toBe(1_766_000_000 + 7 * 24 * 60 * 60);
    expect(acceptDeadline(pi({ latest_charge: 'ch_1' }))).toBe(1_766_000_000 + 7 * 24 * 60 * 60);
  });
});

describe('formatDeadline', () => {
  it('shows UK time', () => {
    // 2025-12-24 14:30 UTC = 14:30 in London (winter)
    expect(formatDeadline(Date.UTC(2025, 11, 24, 14, 30) / 1000)).toBe('Wed 24 Dec at 14:30');
    // 2025-07-01 09:00 UTC = 10:00 in London (summer)
    expect(formatDeadline(Date.UTC(2025, 6, 1, 9, 0) / 1000)).toBe('Tue 1 Jul at 10:00');
  });
});
