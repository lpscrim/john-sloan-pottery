import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * Email one-time-code (second factor) for the admin login.
 *
 *   • The pending code (hashed), its expiry and the number of tries live in the
 *     admin_otp table, so they can't be reset from the browser.
 *     See docs/migrations/add-admin-otp.sql, which also sets the limits.
 *   • admin_2fa is a signed, httpOnly cookie: "this browser already passed 2FA
 *     for <email>", ~7 days.
 *
 * Hashes and signatures use a key derived from SUPABASE_SERVICE_ROLE_KEY (already a
 * server-only secret), so there is no extra env var to set.
 */

export const TRUSTED_COOKIE = 'admin_2fa';

export const TRUSTED_TTL_MS = 7 * 24 * 60 * 60 * 1000; // remember device 7 days

function signingKey(): Buffer {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  return createHmac('sha256', secret).update('admin-otp-v1').digest();
}

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

/** "trusted." is part of the signature, so nothing else signed with this key can pass as this cookie. */
function mac(body: string): Buffer {
  return createHmac('sha256', signingKey()).update(`trusted.${body}`).digest();
}

/** `<base64url(json)>.<base64url(hmac)>` */
export function signTrusted(payload: TrustedState): string {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${b64url(mac(body))}`;
}

/** Returns null if tampered or malformed. */
function verifyTrusted(token: string | undefined): TrustedState | null {
  if (!token || !token.includes('.')) return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = mac(body);
  let given: Buffer;
  try {
    given = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TrustedState;
  } catch {
    return null;
  }
}

/** A 6-digit code, uniformly random, zero-padded. */
export function generateCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Hash a code so the plaintext is never stored, bound to the email it was sent for. */
export function hashCode(email: string, code: string): string {
  return createHmac('sha256', signingKey())
    .update(`${email.trim().toLowerCase()}:${code}`)
    .digest('base64url');
}

export type TrustedState = { email: string; exp: number };

/** True when this browser's trusted-device cookie still vouches for `email`. */
export function isTrusted(cookieValue: string | undefined, email: string): boolean {
  const state = verifyTrusted(cookieValue);
  if (!state) return false;
  if (state.exp < Date.now()) return false;
  return state.email.trim().toLowerCase() === email.trim().toLowerCase();
}

export function cookieOptions(maxAgeMs: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: Math.floor(maxAgeMs / 1000),
  };
}
