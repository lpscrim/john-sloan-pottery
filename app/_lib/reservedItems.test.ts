import { describe, expect, it } from 'vitest';
import {
  combineRepeats,
  etsySoldMetadata,
  stockItemsToRestore,
  readReservedItems,
  reservedItemsMetadata,
  stockItems,
  type ReservedItem,
} from './reservedItems';

const item = (n: number, extra: Partial<ReservedItem> = {}): ReservedItem => ({
  stripe_price_id: `price_${n}`,
  title: `Stoneware bowl ${n}`,
  qty: 1,
  price: 4500,
  image: `https://example.com/${'a'.repeat(120)}.jpg`,
  ...extra,
});
const items = (count: number, extra?: Partial<ReservedItem>) =>
  Array.from({ length: count }, (_, n) => item(n, extra));

describe('reserved items metadata', () => {
  it('keeps small orders in one value, as before', () => {
    expect(Object.keys(reservedItemsMetadata([item(1)])!)).toEqual(['reserved_items']);
  });

  it.each([1, 2, 5, 20])('stores and reads back %i items within Stripe limits', (count) => {
    const metadata = reservedItemsMetadata(items(count))!;
    expect(Object.keys(metadata).length).toBeLessThanOrEqual(40);
    for (const value of Object.values(metadata)) expect(value.length).toBeLessThanOrEqual(500);
    expect(readReservedItems(metadata)).toEqual(items(count));
  });

  it('never cuts an emoji in half', () => {
    for (let pad = 0; pad < 4; pad++) {
      const order = items(4, { title: 'x'.repeat(pad) + '🏺'.repeat(150) });
      const metadata = reservedItemsMetadata(order)!;
      for (const value of Object.values(metadata)) expect(() => encodeURIComponent(value)).not.toThrow();
      expect(readReservedItems(metadata)).toEqual(order);
    }
  });

  it('drops images when a large order would not fit, then gives up', () => {
    const stored = readReservedItems(reservedItemsMetadata(items(100)));
    expect(stored).toHaveLength(100);
    expect(stored[0].image).toBeUndefined();
    expect(reservedItemsMetadata(items(1000))).toBeNull();
  });

  it('reads nothing from missing metadata', () => {
    expect(readReservedItems(null)).toEqual([]);
    expect(readReservedItems({})).toEqual([]);
  });
});

it('leaves custom mugs out of stock changes', () => {
  expect(stockItems([item(1), { title: 'Custom Mug', qty: 2, price: 100 }])).toEqual([
    { stripe_price_id: 'price_1', qty: 1 },
  ]);
});

it('combines repeated products', () => {
  expect(
    combineRepeats([
      { priceId: 'a', quantity: 1 },
      { priceId: 'b', quantity: 1 },
      { priceId: 'a', quantity: 2 },
    ])
  ).toEqual([
    { priceId: 'a', quantity: 3 },
    { priceId: 'b', quantity: 1 },
  ]);
});

describe('pieces sold on Etsy while held', () => {
  const items: ReservedItem[] = [
    { stripe_price_id: 'price_a', title: 'A', qty: 1, price: 100 },
    { stripe_price_id: 'price_b', title: 'B', qty: 2, price: 200 },
    { title: 'Custom mug', qty: 1, price: 300 },
  ];
  const metadata = reservedItemsMetadata(items)!;

  it('puts everything back when nothing sold on Etsy', () => {
    expect(stockItemsToRestore(metadata)).toEqual([
      { stripe_price_id: 'price_a', qty: 1 },
      { stripe_price_id: 'price_b', qty: 2 },
    ]);
  });

  it('never puts back a piece that sold on Etsy', () => {
    const marked = { ...metadata, ...etsySoldMetadata(metadata, ['price_a']) };
    expect(stockItemsToRestore(marked)).toEqual([{ stripe_price_id: 'price_b', qty: 2 }]);
  });

  it('adds to pieces already recorded, without repeats', () => {
    const once = { ...metadata, ...etsySoldMetadata(metadata, ['price_a']) };
    expect(etsySoldMetadata(once, ['price_b', 'price_a'])).toEqual({ etsy_sold: 'price_a,price_b' });
  });

  it('stays within 500 characters without cutting an ID', () => {
    const ids = Array.from({ length: 30 }, (_, i) => `price_1QabcdefGHIJKLmnopqrst${i}`);
    const value = etsySoldMetadata(null, ids).etsy_sold;
    expect(value.length).toBeLessThanOrEqual(500);
    expect(value.split(',').every((id) => ids.includes(id))).toBe(true);
  });
});
