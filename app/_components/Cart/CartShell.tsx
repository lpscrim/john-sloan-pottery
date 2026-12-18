import { CartProvider } from './CartContext';
import { CartDrawer } from './CartDrawer';
import { getShippingRatePence, getShippingRegion } from '@/app/_lib/shippingSettings';

export async function CartShell({ children }: { children: React.ReactNode }) {
  const [shippingRate, shippingRegion] = await Promise.all([getShippingRatePence(), getShippingRegion()]);
  return (
    <CartProvider shippingRate={shippingRate}>
      {children}
      <CartDrawer shippingRegion={shippingRegion} />
    </CartProvider>
  );
}
