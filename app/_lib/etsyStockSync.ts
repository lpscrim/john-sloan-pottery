/**
 * Decides what the 4-hourly Etsy sync should change on the website. Kept free of
 * database calls so it can be tested on its own.
 *
 * Make.com sends Etsy's ACTIVE listings. A piece that sells out on Etsy stops being
 * active, so it drops off that list. It is only treated as sold out when:
 *  - the list is complete (as many listings as Etsy's own count), and
 *  - it was on the previous complete list, so a piece restocked on the website
 *    whose Etsy listing was already inactive is not knocked back to 0 every sync.
 * If a list would mark an unusually large number of pieces sold out at once, nothing
 * is marked, in case Make.com sent the wrong shop or a broken list.
 */

export interface EtsyListingQuantity {
  listing_id: number | string;
  quantity: number;
}

export interface LinkedProduct {
  id: string;
  stock_level: number | null;
  etsy_listing_id: string | number;
  stripe_price_id: string | null;
}

export interface StockSyncPlan {
  /** True when every active listing was sent */
  complete: boolean;
  /** Etsy has fewer than the website: lower the website's stock to match */
  reductions: { id: string; listing_id: string; from: number; to: number }[];
  /** Sold out on Etsy: set to 0 on the website and cancel any checkout holding it */
  soldOut: { id: string; listing_id: string; stripe_price_id: string | null; from: number }[];
  /** Too many pieces would have been marked sold out at once, so none were */
  tooManyGone: boolean;
  /** The active listing IDs to remember for next time, or null to keep the old ones */
  activeIdsToStore: string[] | null;
}

export function planEtsyStockSync(input: {
  listings: EtsyListingQuantity[];
  count: unknown;
  products: LinkedProduct[];
  previousActiveIds: string[] | null;
}): StockSyncPlan {
  const { listings, count, products, previousActiveIds } = input;
  const etsy = new Map(listings.map((l) => [String(l.listing_id), Number(l.quantity)]));
  const complete = typeof count === 'number' && Number.isFinite(count) && listings.length >= count;
  const previous = new Set(previousActiveIds ?? []);

  const reductions: StockSyncPlan['reductions'] = [];
  const soldOut: StockSyncPlan['soldOut'] = [];
  const gone: StockSyncPlan['soldOut'] = [];

  for (const product of products) {
    const listingId = String(product.etsy_listing_id);
    const stock = product.stock_level ?? 0;
    const qty = etsy.get(listingId);
    const entry = { id: product.id, listing_id: listingId, stripe_price_id: product.stripe_price_id, from: stock };

    if (qty === undefined) {
      if (complete && previous.has(listingId)) gone.push(entry);
    } else if (!Number.isFinite(qty)) {
      continue;
    } else if (qty <= 0) {
      soldOut.push(entry);
    } else if (qty < stock) {
      reductions.push({ id: product.id, listing_id: listingId, from: stock, to: qty });
    }
  }

  const tooManyGone = gone.length > Math.max(3, Math.floor(products.length / 2));
  if (!tooManyGone) soldOut.push(...gone);

  return {
    complete,
    reductions,
    soldOut,
    tooManyGone,
    activeIdsToStore: complete && !tooManyGone ? [...etsy.keys()] : null,
  };
}
