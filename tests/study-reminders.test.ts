import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  formatTimeOfDay,
  isReminderDue,
  isValidTimeZone,
  localMoment,
  parseTimeOfDay,
  reminderMessage,
  streakBefore,
} from '../lib/study-reminders.ts';

const HK = 'Asia/Hong_Kong';

test('local time follows the student\'s zone, including the date', () => {
  // 17:30 UTC is 01:30 the next day in Hong Kong.
  assert.deepEqual(localMoment(new Date('2026-12-01T17:30:00Z'), HK), { date: '2026-12-02', minutes: 90 });
  assert.deepEqual(localMoment(new Date('2026-12-01T17:30:00Z'), 'Europe/London'), { date: '2026-12-01', minutes: 1050 });
});

test('due from the set time for an hour, once per local date', () => {
  const setting = { enabled: true, minuteOfDay: 19 * 60, timezone: HK, lastSentOn: null };
  assert.equal(isReminderDue(setting, new Date('2026-12-01T10:59:00Z')).due, false); // 18:59
  assert.equal(isReminderDue(setting, new Date('2026-12-01T11:00:00Z')).due, true); // 19:00
  assert.equal(isReminderDue(setting, new Date('2026-12-01T11:59:00Z')).due, true); // 19:59
  assert.equal(isReminderDue(setting, new Date('2026-12-01T12:00:00Z')).due, false); // 20:00, window over
  assert.equal(isReminderDue({ ...setting, lastSentOn: '2026-12-01' }, new Date('2026-12-01T11:10:00Z')).due, false);
  assert.equal(isReminderDue({ ...setting, enabled: false }, new Date('2026-12-01T11:10:00Z')).due, false);
});

test('the streak counts days before today in local time', () => {
  const activity = [
    new Date('2026-11-30T15:00:00Z'), // 30 Nov 23:00 HK
    new Date('2026-11-29T01:00:00Z'), // 29 Nov 09:00 HK
    new Date('2026-11-27T01:00:00Z'), // gap on 28 Nov
    new Date('2026-12-01T02:00:00Z'), // today -- not counted
  ];
  assert.equal(streakBefore(activity, '2026-12-01', HK), 2);
  assert.equal(streakBefore([], '2026-12-01', HK), 0);
});

test('a streak of two or more is named in the message', () => {
  assert.match(reminderMessage(5).title, /5-day streak/);
  assert.doesNotMatch(reminderMessage(1).title, /streak/);
});

test('times of day and zones are validated', () => {
  assert.equal(parseTimeOfDay('19:30'), 1170);
  assert.equal(parseTimeOfDay('24:00'), null);
  assert.equal(parseTimeOfDay('7:30'), null);
  assert.equal(formatTimeOfDay(1170), '19:30');
  assert.equal(isValidTimeZone(HK), true);
  assert.equal(isValidTimeZone('Mars/Olympus'), false);
});
