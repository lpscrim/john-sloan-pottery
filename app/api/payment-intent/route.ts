import { NextRequest, NextResponse } from 'next/server';
import { getStripe } from '@/app/_lib/stripe';
import { createServerSupabase } from '@/app/_lib/supabase';
import { getShippingRates, resolveShippingRate } from '@/app/_lib/shippingSettings';
import { RESERVATION_MINUTES } from '@/app/_lib/reservations';
import { combineRepeats, reservedItemsMetadata } from '@/app/_lib/reservedItems';
import type Stripe from 'stripe';
import type { CustomMugDetails } from '@/app/_components/Cart/CartContext';
import { rateLimitResponse } from '@/app/_lib/rateLimit';

interface CartLineItem {
  priceId: string;
  quantity: number;
  customMug?: CustomMugDetails;
}

export async function POST(req: NextRequest) {
  // Each checkout reserves stock for 30 minutes, so cap how often one visitor can do it.
  const limited = rateLimitResponse(req, 'checkout', 10, 10 * 60 * 1000);
  if (limited) return limited;

  const supabase = createServerSupabase();
  let activeReservations: { stripe_price_id: string; qty: number }[] = [];

  // Puts reserved stock back when checkout can't continue
  async function releaseActiveReservations() {
    if (activeReservations.length === 0) return;
    const { error } = await supabase.rpc('restore_stock', { items: activeReservations });
    if (error) console.error('[PAYMENT-INTENT] Failed to restore stock after error:', error.message);
    activeReservations = [];
  }

  try {
    const body = await req.json();

    let lineItems: CartLineItem[];
    if (Array.isArray(body.items)) {
      lineItems = body.items as CartLineItem[];
    } else {
      return NextResponse.json({ error: 'Missing items' }, { status: 400 });
    }

    if (lineItems.length === 0) {
      return NextResponse.json({ error: 'Cart is empty' }, { status: 400 });
    }

    for (const item of lineItems) {
      if (typeof item.priceId !== 'string' || !item.priceId) {
        return NextResponse.json({ error: 'Invalid price ID' }, { status: 400 });
      }
      if (!Number.isInteger(item.quantity) || item.quantity < 1) {
        return NextResponse.json({ error: 'Quantity must be a positive integer' }, { status: 400 });
      }
    }

    // ── Separate custom-mug items from regular shop items ───────────
    const regularItems = combineRepeats(lineItems.filter((i) => !i.customMug));
    const customMugItems = lineItems.filter((i) => i.customMug);

    const clientAccountId = process.env.STRIPE_CONNECT_CLIENT_ACCOUNT_ID?.trim() || undefined;
    const stripe = getStripe();

    // ── Reserve stock atomically (regular items only) ───────────────
    type ReservedRow = { stripe_price_id: string; title: string; reserved: boolean };
    let enrichedReservations: { stripe_price_id: string; qty: number; title: string; price: number; image: string }[] = [];

    if (regularItems.length > 0) {
      const reservations = regularItems.map((i) => ({
        stripe_price_id: i.priceId,
        qty: i.quantity,
      }));

      const { data: result, error: reserveError } = await supabase.rpc(
        'reserve_stock',
        { items: reservations }
      );

      if (reserveError) {
        return NextResponse.json({ error: 'Failed to verify stock' }, { status: 500 });
      }

      const failed = (result as ReservedRow[]).filter((r) => !r.reserved);

      if (failed.length > 0) {
        return NextResponse.json(
          {
            error: `Out of stock: ${failed.map((f) => f.title).join(', ')}`,
            outOfStock: failed.map((f) => f.title),
          },
          { status: 409 }
        );
      }

      // Track reserved items so stock can be restored if a later step throws
      activeReservations = reservations;

      // ── Fetch Stripe price + product data for regular items ─────────
      const prices = await Promise.all(
        regularItems.map((item) =>
          stripe.prices.retrieve(
            item.priceId,
            { expand: ['product'] },
            clientAccountId ? { stripeAccount: clientAccountId } : undefined,
          )
        )
      );

      enrichedReservations = reservations.map((r, i) => ({
        ...r,
        title: (prices[i].product as Stripe.Product)?.name ?? 'Unknown',
        price: (prices[i].unit_amount ?? 0) * regularItems[i].quantity,
        image: ((prices[i].product as Stripe.Product)?.images?.[0] ?? '') as string,
      }));

      // Fetch glaze notes from Supabase to include in John's order email
      const priceIds = enrichedReservations.map((r) => r.stripe_price_id);
      const { data: glazeRows } = await supabase
        .from('products')
        .select('stripe_price_id, glaze')
        .in('stripe_price_id', priceIds);

      if (glazeRows) {
        type GlazeEntry = { name: string; note: string };
        const glazeMap = new Map(
          glazeRows.map((p) => [
            p.stripe_price_id,
            ((p.glaze ?? []) as GlazeEntry[]).map((g) => g.note).filter(Boolean).join(', '),
          ])
        );
        enrichedReservations = enrichedReservations.map((r) => ({
          ...r,
          type: glazeMap.get(r.stripe_price_id) || undefined,
        }));
      }
    }

    // ── Resolve custom mug prices from Supabase (server-authoritative) ─
    let customMugTotal = 0;
    type EnrichedCustomItem = { title: string; qty: number; price: number; image: string; type?: string };
    const enrichedCustomItems: EnrichedCustomItem[] = [];

    if (customMugItems.length > 0) {
      const shapeIds = [...new Set(customMugItems.map((i) => i.customMug!.shapeId))];
      const { data: shapeData, error: shapeError } = await supabase
        .from('mug_shapes')
        .select('id, name, price_pence')
        .in('id', shapeIds)
        .eq('active', true);

      if (shapeError || !shapeData) {
        await releaseActiveReservations();
        return NextResponse.json({ error: 'Failed to load mug types' }, { status: 500 });
      }

      const shapeMap = new Map(shapeData.map((s) => [s.id, s]));

      // Glaze names and notes come from the database, not from the browser
      const glazeSlugs = [...new Set(customMugItems.flatMap((i) => [i.customMug!.glaze1Slug, i.customMug!.glaze2Slug]))]
        .filter((slug): slug is string => typeof slug === 'string' && slug.length > 0);
      const { data: glazeData, error: glazeError } = glazeSlugs.length
        ? await supabase.from('glazes').select('slug, name, note').in('slug', glazeSlugs).eq('active', true)
        : { data: [], error: null };

      if (glazeError || !glazeData) {
        await releaseActiveReservations();
        return NextResponse.json({ error: 'Failed to load glazes' }, { status: 500 });
      }

      const glazeMap = new Map(glazeData.map((g) => [g.slug, g as { slug: string; name: string; note: string | null }]));

      for (const item of customMugItems) {
        const mugShape = shapeMap.get(item.customMug!.shapeId);
        if (!mugShape) {
          await releaseActiveReservations();
          return NextResponse.json({ error: 'Invalid mug type' }, { status: 400 });
        }
        const glaze1 = glazeMap.get(item.customMug!.glaze1Slug);
        const glaze2 = glazeMap.get(item.customMug!.glaze2Slug);
        if (!glaze1 || !glaze2) {
          await releaseActiveReservations();
          return NextResponse.json({ error: 'A glaze in your basket is no longer available' }, { status: 400 });
        }
        const itemPrice = mugShape.price_pence * item.quantity;
        customMugTotal += itemPrice;
        enrichedCustomItems.push({
          title: `Custom ${mugShape.name} Mug`,
          qty: item.quantity,
          price: itemPrice,
          image: '',
          type: [
            `${glaze1.name} (base) — ${glaze1.note || glaze1.name}`,
            `${glaze2.name} (accent) — ${glaze2.note || glaze2.name}`,
          ].join(', '),
        });
      }
    }

    // ── Calculate totals ────────────────────────────────────────────
    const shippingRates = await getShippingRates();
    const shippingRatePence = resolveShippingRate(shippingRates);
    const regularSubtotal = enrichedReservations.reduce((sum, r) => sum + r.price, 0);
    const totalAmount = regularSubtotal + customMugTotal + shippingRatePence;

    // ── Create PaymentIntent ────────────────────────────────────────
    const applicationFeeAmount = clientAccountId
      ? Math.round(totalAmount * 0.065)
      : undefined;

    const cancelToken = crypto.randomUUID();

    // Stored on the payment so the order email and orders page can list the items
    const itemsMetadata = reservedItemsMetadata([...enrichedReservations, ...enrichedCustomItems]);
    if (!itemsMetadata) {
      await releaseActiveReservations();
      return NextResponse.json({ error: 'Order too large to process — please contact us' }, { status: 400 });
    }

    const paymentIntent = await stripe.paymentIntents.create(
      {
        amount: totalAmount,
        currency: 'gbp',
        automatic_payment_methods: { enabled: true },
        // The card is approved now and only charged when John accepts the order
        capture_method: 'manual',
        ...(applicationFeeAmount !== undefined
          ? { application_fee_amount: applicationFeeAmount }
          : {}),
        metadata: {
          ...itemsMetadata,
          shipping_amount: String(shippingRatePence),
          cancel_token: cancelToken,
          reservation_expires_at: String(Math.floor(Date.now() / 1000) + RESERVATION_MINUTES * 60),
        },
      },
      clientAccountId ? { stripeAccount: clientAccountId } : undefined,
    );

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      cancelToken,
      total: totalAmount,
      shippingRate: shippingRatePence,
      stripeAccount: clientAccountId ?? null,
    });
  } catch (err: unknown) {
    await releaseActiveReservations();
    const message = err instanceof Error ? err.message : 'Failed to create payment';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
