import { describe, expect, it } from 'vitest';
import { rateLimitResponse } from './rateLimit';

function requestFrom(ip: string) {
  return new Request('https://example.com/api/test', {
    method: 'POST',
    headers: { 'x-forwarded-for': `${ip}, 10.0.0.1` },
  });
}

describe('rateLimitResponse', () => {
  it('allows requests up to the limit, then returns 429', async () => {
    for (let i = 0; i < 3; i++) {
      expect(rateLimitResponse(requestFrom('1.1.1.1'), 'test-a', 3, 60_000)).toBeNull();
    }
    const limited = rateLimitResponse(requestFrom('1.1.1.1'), 'test-a', 3, 60_000);
    expect(limited?.status).toBe(429);
    expect(limited?.headers.get('Retry-After')).toBe('60');
    expect((await limited?.json()).error).toMatch(/too many requests/i);
  });

  it('counts each visitor and each route separately', () => {
    for (let i = 0; i < 3; i++) rateLimitResponse(requestFrom('2.2.2.2'), 'test-b', 3, 60_000);
    expect(rateLimitResponse(requestFrom('2.2.2.2'), 'test-b', 3, 60_000)).not.toBeNull();
    expect(rateLimitResponse(requestFrom('3.3.3.3'), 'test-b', 3, 60_000)).toBeNull();
    expect(rateLimitResponse(requestFrom('2.2.2.2'), 'test-c', 3, 60_000)).toBeNull();
  });
});
