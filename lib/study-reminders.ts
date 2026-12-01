/**
 * When a daily study reminder is due, and what it says.
 *
 * Pure functions only -- the cron route (app/api/cron/reminders) does the
 * database work. A reminder is set as a local time in the student's own IANA
 * time zone, so "19:00" stays 19:00 for a student in Hong Kong and one in
 * London, and across daylight-saving changes.
 */

/** Minutes after the set time a reminder may still go out (missed timer runs). */
export const SEND_WINDOW_MINUTES = 60;

export type LocalMoment = { date: string; minutes: number };

/** The local date (YYYY-MM-DD) and minute of the day at `now` in `timeZone`. */
export function localMoment(now: Date, timeZone: string): LocalMoment {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || timeZone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export type ReminderSetting = {
  enabled: boolean;
  minuteOfDay: number;
  timezone: string;
  lastSentOn: string | null;
};

/**
 * Due when the local time has reached the set time today, by no more than the
 * send window, and nothing has gone out for this local date. The window keeps
 * a reminder switched on at 21:00 for 19:00 from firing straight away.
 */
export function isReminderDue(setting: ReminderSetting, now: Date): { due: boolean; localDate: string } {
  const local = localMoment(now, setting.timezone);
  if (!setting.enabled || setting.lastSentOn === local.date) return { due: false, localDate: local.date };
  const late = local.minutes - setting.minuteOfDay;
  return { due: late >= 0 && late < SEND_WINDOW_MINUTES, localDate: local.date };
}

/** The day before a YYYY-MM-DD date. */
function previousDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Consecutive days with activity ending yesterday (today is what the reminder
 * is about, so it never counts). `activity` holds instants; they are bucketed
 * into local dates in `timeZone`.
 */
export function streakBefore(activity: Date[], today: string, timeZone: string): number {
  const days = new Set(activity.map((at) => localMoment(at, timeZone).date));
  let streak = 0;
  for (let day = previousDay(today); days.has(day) && streak < 365; day = previousDay(day)) streak += 1;
  return streak;
}

export function reminderMessage(streak: number): { title: string; body: string } {
  if (streak >= 2) {
    return {
      title: `Keep your ${streak}-day streak`,
      body: 'Ten minutes of practice today keeps it going.',
    };
  }
  return {
    title: 'Time for ten minutes of practice',
    body: 'A few questions today adds up by exam day.',
  };
}

/** "19:30" -> 1170; null for anything that is not a valid HH:MM. */
export function parseTimeOfDay(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function formatTimeOfDay(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
