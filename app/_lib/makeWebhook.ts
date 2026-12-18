/**
 * Headers for calls to Make.com webhooks. When MAKE_WEBHOOK_API_KEY is set, it is
 * sent as Make's API key header, so the webhooks can be locked to this site
 * (Make: webhook settings, then API key restriction, using the same key).
 */
export function makeWebhookHeaders(json = false): Record<string, string> {
  const key = process.env.MAKE_WEBHOOK_API_KEY?.trim();
  return {
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(key ? { 'x-make-apikey': key } : {}),
  };
}
