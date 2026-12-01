import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { formatTimeOfDay, isValidTimeZone, localMoment, parseTimeOfDay } from '@/lib/study-reminders';

export const dynamic = 'force-dynamic';

/** GET -- the signed-in user's daily reminder ({ reminder: null } when never set). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const row = await prisma.studyReminder.findUnique({ where: { userId: user.id } });
  return NextResponse.json({
    reminder: row ? { enabled: row.enabled, time: formatTimeOfDay(row.minuteOfDay), timezone: row.timezone } : null,
  });
}

/** PUT { enabled, time: "HH:MM", timezone } */
export async function PUT(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { enabled?: unknown; time?: unknown; timezone?: unknown } | null;
  const minuteOfDay = typeof body?.time === 'string' ? parseTimeOfDay(body.time) : null;
  const timezone = typeof body?.timezone === 'string' ? body.timezone : '';
  if (typeof body?.enabled !== 'boolean' || minuteOfDay === null || !isValidTimeZone(timezone)) {
    return NextResponse.json({ error: 'Send enabled, a time as HH:MM and a valid time zone.' }, { status: 400 });
  }
  // Moving the time to later today should still fire today, so a changed
  // time clears today's "already sent" mark -- unless the new time has passed.
  const existing = await prisma.studyReminder.findUnique({ where: { userId: user.id } });
  const local = localMoment(new Date(), timezone);
  const lastSentOn =
    existing?.lastSentOn === local.date && minuteOfDay > local.minutes ? null : (existing?.lastSentOn ?? null);
  const row = await prisma.studyReminder.upsert({
    where: { userId: user.id },
    create: { userId: user.id, enabled: body.enabled, minuteOfDay, timezone },
    update: { enabled: body.enabled, minuteOfDay, timezone, lastSentOn },
  });
  return NextResponse.json({
    reminder: { enabled: row.enabled, time: formatTimeOfDay(row.minuteOfDay), timezone: row.timezone },
  });
}
