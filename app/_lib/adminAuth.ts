import { cookies } from 'next/headers';
import { createServerSupabase } from './supabase';
import { TRUSTED_COOKIE, isTrusted } from './adminOtp';

function getAllowlist() {
  const raw = process.env.ADMIN_EMAIL_ALLOWLIST ?? '';
  const list = raw
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  if (list.length === 0) {
    console.error('[adminAuth] ADMIN_EMAIL_ALLOWLIST is not configured — all admin access denied');
  }
  return list;
}

function isAllowedEmail(email: string | null | undefined) {
  const allowlist = getAllowlist();
  if (allowlist.length === 0) return false;
  if (!email) return false;
  return allowlist.includes(email.toLowerCase());
}

/**
 * The signed-in admin, or null. The access token alone only proves the password, and
 * anyone can set that cookie by hand, so the signed 2FA cookie is required as well.
 */
export async function getAdminUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get('admin_access_token')?.value;
  if (!token) return null;

  const supabase = createServerSupabase();
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return null;
  if (!data.user.email || !isAllowedEmail(data.user.email)) return null;
  if (!isTrusted(cookieStore.get(TRUSTED_COOKIE)?.value, data.user.email)) return null;
  return data.user;
}

export async function requireAdminUser() {
  const user = await getAdminUser();
  if (!user) {
    throw new Error('Unauthorized');
  }
  return user;
}
