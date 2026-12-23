import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { rateLimitResponse } from '@/app/_lib/rateLimit';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

export async function POST(req: NextRequest) {
  // Public form: cap submissions per visitor to slow down spam.
  const limited = rateLimitResponse(req, 'contact', 5, 10 * 60 * 1000);
  if (limited) return limited;

  let name: string, email: string, message: string;
  try {
    const body = await req.json();
    name = typeof body?.name === 'string' ? body.name.trim() : '';
    email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    message = typeof body?.message === 'string' ? body.message.trim() : '';
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  if (!name || !email || !message) {
    return NextResponse.json({ error: 'All fields are required' }, { status: 400 });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Invalid email address' }, { status: 400 });
  }

  if (message.length > 2000) {
    return NextResponse.json({ error: 'Message too long' }, { status: 400 });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const notifyEmail = process.env.NOTIFY_EMAIL;
  const fromEmail = process.env.RESEND_FROM_EMAIL;

  if (!apiKey || !notifyEmail || !fromEmail) {
    console.error('[CONTACT] Missing RESEND_API_KEY, NOTIFY_EMAIL, or RESEND_FROM_EMAIL env vars');
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
  }

  const resend = new Resend(apiKey);
  const recipients = notifyEmail.split(',').map((e) => e.trim()).filter(Boolean);

  try {
    // Resend reports most failures in result.error rather than throwing.
    const { error } = await resend.emails.send({
      from: fromEmail,
      to: recipients,
      replyTo: email,
      subject: `New enquiry from ${name}`,
      text: `Name: ${name}\nEmail: ${email}\n\n${message}`,
      html: `<p><strong>Name:</strong> ${escapeHtml(name)}</p><p><strong>Email:</strong> <a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a></p><hr/><p>${escapeHtml(message).replace(/\n/g, '<br/>')}</p>`,
    });
    if (error) {
      console.error('[CONTACT] Resend error:', error.name, error.message);
      return NextResponse.json({ error: 'Failed to send message' }, { status: 502 });
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[CONTACT] Resend error:', err);
    return NextResponse.json({ error: 'Failed to send message' }, { status: 500 });
  }
}
