import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { reportError } from '@/lib/error-reporting';
import { isReminderDue, localMoment, reminderMessage, streakBefore } from '@/lib/study-reminders';
import { sendPushToUser } from '@/lib/web-push';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * GET /api/cron/reminders -- send the daily study reminders that are due.
 *
 * Called every 10 minutes by the ykpao-reminders systemd timer on the VPS
 * with `Authorization: Bearer $CRON_SECRET` (an admin may call it by hand).
 * Each reminder goes out at most once per local date; a student who has
 * already practised today is skipped for the day without a notification.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorized =
    (Boolean(secret) && request.headers.get('authorization') === `Bearer ${secret}`) ||
    Boolean(await requireAdmin());
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const now = new Date();
  const candidates = await prisma.studyReminder.findMany({
    where: { enabled: true, user: { banned: false, pushSubscriptions: { some: {} } } },
  });
  const counts = { due: 0, sent: 0, skippedPractised: 0, noDevice: 0, failed: 0 };
  const since = new Date(now.getTime() - 40 * 24 * 60 * 60 * 1000);

  for (const reminder of candidates) {
    const { due, localDate } = isReminderDue(reminder, now);
    if (!due) continue;
    counts.due += 1;
    try {
      const [bank, papers, sessions] = await Promise.all([
        prisma.bankQuestionAttempt.findMany({ where: { userId: reminder.userId, createdAt: { gte: since } }, select: { createdAt: true } }),
        prisma.pastPaperAttempt.findMany({ where: { userId: reminder.userId, attemptedAt: { gte: since } }, select: { attemptedAt: true } }),
        prisma.studySession.findMany({ where: { userId: reminder.userId, startTime: { gte: since } }, select: { startTime: true } }),
      ]);
      const activity = [...bank.map((a) => a.createdAt), ...papers.map((a) => a.attemptedAt), ...sessions.map((s) => s.startTime)];
      const practisedToday = activity.some((at) => localMoment(at, reminder.timezone).date === localDate);
      if (practisedToday) {
        counts.skippedPractised += 1;
      } else {
        const result = await sendPushToUser(reminder.userId, {
          ...reminderMessage(streakBefore(activity, localDate, reminder.timezone)),
          url: '/?tab=practice',
          tag: 'study-reminder',
        });
        if (result.sent > 0) counts.sent += 1;
        else counts.noDevice += 1;
      }
      // Marked either way: one decision per local date.
      await prisma.studyReminder.update({ where: { userId: reminder.userId }, data: { lastSentOn: localDate } });
    } catch (error) {
      counts.failed += 1;
      void reportError(error, { path: '/api/cron/reminders', source: 'study-reminders' });
    }
  }
  console.log('[reminders] %s', JSON.stringify(counts));
  return NextResponse.json(counts);
}
