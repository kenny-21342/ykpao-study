import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/auth';
import { EmailNotConfiguredError, sendEmail } from '@/lib/email';
import { rateLimit } from '@/lib/rate-limit';
import { reportError } from '@/lib/error-reporting';

export const dynamic = 'force-dynamic';

/**
 * Student feedback, emailed to the site owner.
 *
 * The recipient is FEEDBACK_TO in the server environment, never in code: this
 * repository is public and the address is a personal one.
 */
const feedbackLimiter = rateLimit({ intervalMs: 60 * 60_000, max: 5 });

const Body = z.object({
  message: z.string().trim().min(3, 'Please write a little more.').max(4000),
  page: z.string().max(300).optional(),
});

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

export async function POST(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Please sign in to send feedback.' }, { status: 401 });

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid feedback' }, { status: 400 });
  }

  const to = process.env.FEEDBACK_TO?.trim();
  if (!to) return NextResponse.json({ error: 'Feedback is not set up yet.' }, { status: 503 });

  if (!(await feedbackLimiter.check(`feedback:${user.id}`))) {
    return NextResponse.json({ error: 'Thanks! You have sent a lot of feedback this hour; please try again later.' }, { status: 429 });
  }

  const { message, page } = parsed.data;
  const who = `${user.name ?? 'Student'} <${user.email ?? 'no email'}>`;
  const sentAt = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Hong_Kong' });
  const lines = [`From: ${who}`, `Page: ${page || 'unknown'}`, `Sent: ${sentAt} (HK)`];

  try {
    await sendEmail({
      to,
      subject: `YKPao Study feedback from ${user.name ?? user.email ?? 'a student'}`,
      text: `${lines.join('\n')}\n\n${message}`,
      html:
        `<p style="color:#666;font-size:13px">${lines.map(escapeHtml).join('<br>')}</p>` +
        `<p style="white-space:pre-wrap;font-size:15px">${escapeHtml(message)}</p>`,
    });
  } catch (error) {
    if (!(error instanceof EmailNotConfiguredError)) {
      await reportError(error, { routePath: '/api/feedback', source: 'route' });
    }
    return NextResponse.json({ error: 'Could not send your feedback just now. Please try again.' }, { status: 502 });
  }

  return NextResponse.json({ ok: true });
}
