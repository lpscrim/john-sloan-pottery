import { describe, expect, it } from 'vitest';
import { planEtsyStockSync, type LinkedProduct } from './etsyStockSync';

const product = (n: number, stock: number): LinkedProduct => ({
  id: `p${n}`,
  stock_level: stock,
  etsy_listing_id: `${n}`,
  stripe_price_id: `price_${n}`,
});
const products = [product(1, 1), product(2, 1), product(3, 5), product(4, 1), product(5, 1), product(6, 1), product(7, 1), product(8, 1)];
const allActive = products.map((p) => ({ listing_id: Number(p.etsy_listing_id), quantity: p.stock_level ?? 0 }));
const allIds = products.map((p) => String(p.etsy_listing_id));

describe('planEtsyStockSync', () => {
  it('marks a piece sold out when it drops off a complete list it was on last time', () => {
    const listings = allActive.filter((l) => l.listing_id !== 2);
    const plan = planEtsyStockSync({ listings, count: listings.length, products, previousActiveIds: allIds });
    expect(plan.soldOut.map((s) => s.id)).toEqual(['p2']);
    expect(plan.activeIdsToStore).not.toContain('2');
  });

  it('changes nothing for missing pieces when the list is only one page', () => {
    const listings = allActive.slice(0, 3);
    const plan = planEtsyStockSync({ listings, count: 8, products, previousActiveIds: allIds });
    expect(plan.complete).toBe(false);
    expect(plan.soldOut).toEqual([]);
    expect(plan.activeIdsToStore).toBeNull();
  });

  it('changes nothing for missing pieces when Make sends no count', () => {
    const listings = allActive.filter((l) => l.listing_id !== 2);
    const plan = planEtsyStockSync({ listings, count: undefined, products, previousActiveIds: allIds });
    expect(plan.soldOut).toEqual([]);
    expect(plan.activeIdsToStore).toBeNull();
  });

  it('only remembers the list on the first complete sync', () => {
    const listings = allActive.filter((l) => l.listing_id !== 2);
    const plan = planEtsyStockSync({ listings, count: listings.length, products, previousActiveIds: null });
    expect(plan.soldOut).toEqual([]);
    expect(plan.activeIdsToStore).toHaveLength(7);
  });

  it('leaves alone a piece restocked on the website whose Etsy listing was already inactive', () => {
    const listings = allActive.filter((l) => l.listing_id !== 2);
    const previous = allIds.filter((id) => id !== '2');
    const plan = planEtsyStockSync({ listings, count: listings.length, products, previousActiveIds: previous });
    expect(plan.soldOut).toEqual([]);
  });

  it('refuses to mark lots of pieces sold out at once', () => {
    const listings = allActive.slice(0, 2);
    const plan = planEtsyStockSync({ listings, count: 2, products, previousActiveIds: allIds });
    expect(plan.tooManyGone).toBe(true);
    expect(plan.soldOut).toEqual([]);
    expect(plan.activeIdsToStore).toBeNull();
  });

  it('lowers stock when Etsy has fewer, and never raises it', () => {
    const listings = allActive.map((l) => (l.listing_id === 3 ? { ...l, quantity: 2 } : l.listing_id === 1 ? { ...l, quantity: 4 } : l));
    const plan = planEtsyStockSync({ listings, count: listings.length, products, previousActiveIds: allIds });
    expect(plan.reductions).toEqual([{ id: 'p3', listing_id: '3', from: 5, to: 2 }]);
    expect(plan.soldOut).toEqual([]);
  });

  it('treats a quantity of 0 as sold out, even when already 0 on the website', () => {
    const listings = allActive.map((l) => (l.listing_id === 4 ? { ...l, quantity: 0 } : l));
    const plan = planEtsyStockSync({
      listings,
      count: listings.length,
      products: products.map((p) => (p.id === 'p4' ? { ...p, stock_level: 0 } : p)),
      previousActiveIds: allIds,
    });
    expect(plan.soldOut.map((s) => s.id)).toEqual(['p4']);
  });
});
