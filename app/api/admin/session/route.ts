import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { createServerSupabase } from '@/app/_lib/supabase';
import { rateLimitResponse } from '@/app/_lib/rateLimit';
import {
  TRUSTED_COOKIE,
  TRUSTED_TTL_MS,
  signTrusted,
  generateCode,
  hashCode,
  isTrusted,
  cookieOptions,
} from '@/app/_lib/adminOtp';

export const runtime = 'nodejs';

function getAllowlist() {
  return (process.env.ADMIN_EMAIL_ALLOWLIST ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function isAllowedEmail(email: string | null | undefined) {
  const allowlist = getAllowlist();
  if (allowlist.length === 0 || !email) return false;
  return allowlist.includes(email.toLowerCase());
}

/** The short-lived session cookie that getAdminUser reads — only ever set after 2FA. */
function sessionCookie() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60,
  };
}

function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  if (!domain) return 'your email';
  const shown = name.slice(0, 1);
  return `${shown}${'•'.repeat(Math.max(name.length - 1, 1))}@${domain}`;
}

async function sendCode(email: string, code: string): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error('[admin 2FA] RESEND_API_KEY not set — cannot send code');
    return false;
  }
  const from = process.env.RESEND_FROM_EMAIL ?? 'onboarding@resend.dev';
  const resend = new Resend(apiKey);
  const { error } = await resend.emails.send({
    from,
    to: [email],
    subject: `Your admin sign-in code: ${code}`,
    html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;color:#111">
      <h1 style="font-size:20px">Admin sign-in code</h1>
      <p style="color:#555">Enter this code to finish signing in. It expires in 10 minutes.</p>
      <p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:24px 0">${code}</p>
      <p style="color:#888;font-size:13px">If you didn't try to sign in, you can ignore this email and your account stays safe.</p>
    </div>`,
  });
  if (error) {
    console.error('[admin 2FA] Resend error:', error.name, error.message);
    return false;
  }
  return true;
}

/** Validate the Supabase token and allowlist; returns the email or an error response. */
async function authEmail(accessToken: unknown): Promise<{ email: string } | { error: NextResponse }> {
  if (!accessToken || typeof accessToken !== 'string') {
    return { error: NextResponse.json({ error: 'Missing access token.' }, { status: 400 }) };
  }
  const supabase = createServerSupabase();
  const { data, error } = await supabase.auth.getUser(accessToken);
  if (error || !data?.user) {
    return { error: NextResponse.json({ error: 'Invalid session.' }, { status: 401 }) };
  }
  if (!isAllowedEmail(data.user.email)) {
    const res = NextResponse.json({ error: 'Not authorized.' }, { status: 403 });
    res.cookies.set('admin_access_token', '', { ...sessionCookie(), maxAge: 0 });
    return { error: res };
  }
  return { email: data.user.email as string };
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const action: string = typeof body?.action === 'string' ? body.action : 'check';

  const result = await authEmail(body?.accessToken);
  if ('error' in result) return result.error;
  const { email } = result;
  const accessToken = body.accessToken as string;
  const trusted = isTrusted(request.cookies.get(TRUSTED_COOKIE)?.value, email);

  // ── check: is this browser already past 2FA? ───────────────────────────────
  if (action === 'check') {
    if (trusted) {
      const res = NextResponse.json({ ok: true });
      res.cookies.set('admin_access_token', accessToken, sessionCookie());
      return res;
    }
    return NextResponse.json({ otpRequired: true, email: maskEmail(email) });
  }

  // ── request: email a fresh code (unless already trusted) ────────────────────
  if (action === 'request') {
    if (trusted) {
      const res = NextResponse.json({ ok: true });
      res.cookies.set('admin_access_token', accessToken, sessionCookie());
      return res;
    }
    const limited = rateLimitResponse(request, 'admin-otp', 5, 10 * 60 * 1000);
    if (limited) return limited as unknown as NextResponse;

    const code = generateCode();
    const { data: issued, error } = await createServerSupabase().rpc('issue_admin_otp', {
      p_email: email,
      p_code_hash: hashCode(email, code),
    });
    if (error) {
      console.error('[admin 2FA] Could not store the code:', error.message);
      return NextResponse.json({ error: 'Could not send the code. Try again shortly.' }, { status: 500 });
    }
    if (issued !== true) {
      return NextResponse.json(
        { error: 'Too many codes requested. Try again in an hour.' },
        { status: 429 },
      );
    }

    const sent = await sendCode(email, code);
    if (!sent) {
      return NextResponse.json({ error: 'Could not send the code. Try again shortly.' }, { status: 502 });
    }
    return NextResponse.json({ requested: true, email: maskEmail(email) });
  }

  // ── verify: check the code, then grant the session + trust this browser ─────
  if (action === 'verify') {
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!/^\d{6}$/.test(code)) {
      return NextResponse.json({ error: 'Enter the 6-digit code.' }, { status: 400 });
    }

    // 100 = correct, -1 = no usable code, otherwise the tries left (see add-admin-otp.sql)
    const { data: outcome, error } = await createServerSupabase().rpc('check_admin_otp', {
      p_email: email,
      p_code_hash: hashCode(email, code),
    });
    if (error) {
      console.error('[admin 2FA] Could not check the code:', error.message);
      return NextResponse.json({ error: 'Could not check the code. Try again shortly.' }, { status: 500 });
    }
    if (outcome === -1) {
      return NextResponse.json({ error: 'Your code has expired. Request a new one.' }, { status: 400 });
    }
    if (outcome === 0) {
      return NextResponse.json({ error: 'Too many tries. Request a new code.' }, { status: 429 });
    }
    if (outcome !== 100) {
      return NextResponse.json({ error: `Incorrect code. Tries left: ${outcome}.` }, { status: 401 });
    }

    const res = NextResponse.json({ ok: true });
    res.cookies.set(TRUSTED_COOKIE, signTrusted({ email, exp: Date.now() + TRUSTED_TTL_MS }), cookieOptions(TRUSTED_TTL_MS));
    res.cookies.set('admin_access_token', accessToken, sessionCookie());
    return res;
  }

  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  const kill = { ...sessionCookie(), maxAge: 0 };
  res.cookies.set('admin_access_token', '', kill);
  // Deliberately keep TRUSTED_COOKIE so signing out doesn't force a code next time
  // on the same browser (it still expires on its own after 7 days).
  return res;
}
