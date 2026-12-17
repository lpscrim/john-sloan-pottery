import CheckoutClient from './CheckoutClient';
import { getShippingRegion, ALLOWED_COUNTRIES } from '@/app/_lib/shippingSettings';

export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ payment?: string }>;
}) {
  const [region, { payment }] = await Promise.all([getShippingRegion(), searchParams]);
  return (
    <CheckoutClient
      allowedCountries={ALLOWED_COUNTRIES[region]}
      paymentFailed={payment === 'failed'}
    />
  );
}
