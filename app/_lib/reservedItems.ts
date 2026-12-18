/** One line of an order, stored on the PaymentIntent as `reserved_items`. */
export interface ReservedItem {
  /** Missing for custom mugs, which are made to order and have no stock */
  stripe_price_id?: string;
  title: string;
  qty: number;
  /** Line total in pence */
  price: number;
  image?: string;
  type?: string;
}

type Metadata = Record<string, string> | null | undefined;

const KEY = 'reserved_items';

// Stripe allows 500 characters per metadata value and 50 keys. Longer orders are
// split across reserved_items_0, reserved_items_1, … leaving keys spare for the rest.
const MAX_VALUE_LENGTH = 500;
const MAX_CHUNKS = 40;

function toMetadata(items: ReservedItem[]): Record<string, string> | null {
  const json = JSON.stringify(items);
  if (json.length <= MAX_VALUE_LENGTH) return { [KEY]: json };

  const metadata: Record<string, string> = {};
  let count = 0;
  for (let start = 0; start < json.length; ) {
    if (count === MAX_CHUNKS) return null;
    let end = start + MAX_VALUE_LENGTH;
    // Don't cut an emoji in half
    const last = json.charCodeAt(end - 1);
    if (end < json.length && last >= 0xd800 && last <= 0xdbff) end--;
    metadata[`${KEY}_${count++}`] = json.slice(start, end);
    start = end;
  }
  return metadata;
}

/**
 * Metadata for an order's items, leaving out images if they don't all fit.
 * Returns null if the order is too large to store at all.
 */
export function reservedItemsMetadata(items: ReservedItem[]): Record<string, string> | null {
  return (
    toMetadata(items) ??
    toMetadata(items.map((item) => ({ ...item, image: undefined })))
  );
}

/** Reads an order's items back. Throws if they can't be read. */
export function readReservedItems(metadata: Metadata): ReservedItem[] {
  if (!metadata) return [];
  let json = metadata[KEY] ?? '';
  if (!json) {
    for (let i = 0; metadata[`${KEY}_${i}`] !== undefined; i++) json += metadata[`${KEY}_${i}`];
  }
  return json ? (JSON.parse(json) as ReservedItem[]) : [];
}

/** The items that hold stock, in the form reserve_stock and restore_stock expect. */
export function stockItems(items: ReservedItem[]): { stripe_price_id: string; qty: number }[] {
  return items.flatMap(({ stripe_price_id, qty }) =>
    stripe_price_id ? [{ stripe_price_id, qty }] : []
  );
}

/** Combines lines for the same product, as reserve_stock checks each line separately. */
export function combineRepeats<T extends { priceId: string; quantity: number }>(items: T[]): T[] {
  const combined = new Map<string, T>();
  for (const item of items) {
    const existing = combined.get(item.priceId);
    combined.set(
      item.priceId,
      existing ? { ...existing, quantity: existing.quantity + item.quantity } : item
    );
  }
  return [...combined.values()];
}

const ETSY_SOLD_KEY = 'etsy_sold';

/** Price IDs in a checkout that sold on Etsy while it was held, so must not be put back on sale. */
export function etsySoldPriceIds(metadata: Metadata): Set<string> {
  return new Set((metadata?.[ETSY_SOLD_KEY] ?? '').split(',').filter(Boolean));
}

/** Metadata recording that these price IDs sold on Etsy, added to any already recorded. */
export function etsySoldMetadata(metadata: Metadata, priceIds: string[]): Record<string, string> {
  const ids = [...new Set([...etsySoldPriceIds(metadata), ...priceIds])];
  // Keep within Stripe's 500 characters by dropping whole IDs, never cutting one
  while (ids.join(',').length > 500) ids.pop();
  return { [ETSY_SOLD_KEY]: ids.join(',') };
}

/** The stock to put back when a checkout is released: everything held, except pieces that sold on Etsy meanwhile. */
export function stockItemsToRestore(metadata: Metadata): { stripe_price_id: string; qty: number }[] {
  const sold = etsySoldPriceIds(metadata);
  return stockItems(readReservedItems(metadata)).filter((item) => !sold.has(item.stripe_price_id));
}
