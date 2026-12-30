import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * Email one-time-code (second factor) for the admin login.
 *
 * State is kept in signed, httpOnly cookies — never in the database — so turning
 * 2FA on needs no schema change and never touches live data:
 *   • admin_otp   — the pending challenge (hashed code + expiry + attempts), ~10 min
 *   • admin_2fa   — "this browser already passed 2FA for <email>", ~7 days
 *
 * Both are signed with a key derived from SUPABASE_SERVICE_ROLE_KEY (already a
 * server-only secret), so there is no extra env var to set and no risk of the
 * owner being locked out because one was forgotten.
 */

export const OTP_COOKIE = 'admin_otp';
export const TRUSTED_COOKIE = 'admin_2fa';

export const CODE_TTL_MS = 10 * 60 * 1000; // code valid for 10 minutes
export const TRUSTED_TTL_MS = 7 * 24 * 60 * 60 * 1000; // remember device 7 days
export const MAX_ATTEMPTS = 5; // wrong-code tries before the code is burned

function signingKey(): Buffer {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  return createHmac('sha256', secret).update('admin-otp-v1').digest();
}

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

/** `<base64url(json)>.<base64url(hmac)>`; returns null if tampered or malformed. */
export function sign(payload: Record<string, unknown>): string {
  const body = b64url(JSON.stringify(payload));
  const mac = b64url(createHmac('sha256', signingKey()).update(body).digest());
  return `${body}.${mac}`;
}

export function verify<T = Record<string, unknown>>(token: string | undefined | null): T | null {
  if (!token || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const expected = createHmac('sha256', signingKey()).update(body).digest();
  let given: Buffer;
  try {
    given = Buffer.from(mac, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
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

export function codesMatch(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export type OtpState = { email: string; hash: string; exp: number; attempts: number };
export type TrustedState = { email: string; exp: number };

/** True when this browser's trusted-device cookie still vouches for `email`. */
export function isTrusted(cookieValue: string | undefined, email: string): boolean {
  const state = verify<TrustedState>(cookieValue);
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
