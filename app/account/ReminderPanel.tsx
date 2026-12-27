'use client';
import { useTranslations } from '@/app/components/Language';

import { useEffect, useState } from 'react';
import { Bell, BellOff, Check, Loader2, Send } from 'lucide-react';

type Reminder = { enabled: boolean; time: string; timezone: string };

/** The browser's VAPID key form: base64url text -> bytes. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function deviceZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

type Support = 'checking' | 'ok' | 'ios-needs-install' | 'unsupported';

function detectSupport(): Support {
  const hasPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (hasPush) return 'ok';
  // iPhone/iPad Safari only offers push to a site added to the Home Screen.
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return ios ? 'ios-needs-install' : 'unsupported';
}

/**
 * Account settings: a daily push reminder to practise, at a time the student
 * picks, skipped on days they have already practised (app/api/cron/reminders).
 */
export default function ReminderPanel() {
  const tr = useTranslations();
  const [support, setSupport] = useState<Support>('checking');
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [subscribedHere, setSubscribedHere] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | 'unknown'>('unknown');
  const [reminder, setReminder] = useState<Reminder | null>(null);
  const [time, setTime] = useState('19:00');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'save' | 'off' | 'test' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const found = detectSupport();
    (async () => {
      try {
        const [keyRes, reminderRes] = await Promise.all([fetch('/api/push/subscribe'), fetch('/api/reminders')]);
        if (!keyRes.ok || !reminderRes.ok) throw new Error(tr('load failed'));
        const keyData = (await keyRes.json()) as { publicKey: string | null };
        const reminderData = (await reminderRes.json()) as { reminder: Reminder | null };
        let here = false;
        if (found === 'ok') {
          const registration = await navigator.serviceWorker.getRegistration();
          here = Boolean(await registration?.pushManager.getSubscription());
        }
        if (cancelled) return;
        setSupport(found);
        setPermission(found === 'ok' ? Notification.permission : 'unknown');
        setPublicKey(keyData.publicKey);
        setSubscribedHere(here);
        setReminder(reminderData.reminder);
        if (reminderData.reminder) setTime(reminderData.reminder.time);
      } catch {
        if (!cancelled) {
          setSupport(found);
          setError(tr('Could not load your reminder settings. Reload the page to try again.'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tr]);

  const subscribeThisDevice = async (key: string) => {
    const result = await Notification.requestPermission();
    setPermission(result);
    if (result !== 'granted') {
      throw new Error(
        result === 'denied'
          ? tr('Notifications are blocked for this site. Allow them in your browser or phone settings, then try again.')
          : tr('Notifications were not allowed.'),
      );
    }
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });
    if (!res.ok) throw new Error(tr('Could not register this device for notifications.'));
    setSubscribedHere(true);
  };

  const saveReminder = async (enabled: boolean) => {
    const res = await fetch('/api/reminders', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled, time, timezone: deviceZone() }),
    });
    const data = (await res.json().catch(() => ({}))) as { reminder?: Reminder; error?: string };
    if (!res.ok || !data.reminder) throw new Error(data.error || tr('Could not save your reminder.'));
    setReminder(data.reminder);
  };

  const turnOn = async () => {
    if (!publicKey) return;
    setBusy('save');
    setError(null);
    setMessage(null);
    try {
      if (!subscribedHere) await subscribeThisDevice(publicKey);
      await saveReminder(true);
      setMessage(`${tr("Saved. You'll get a reminder at ")}${time}${tr(" on days you haven't practised yet.")}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const turnOff = async () => {
    setBusy('off');
    setError(null);
    setMessage(null);
    try {
      await saveReminder(false);
      setMessage(tr('Reminders are off.'));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const sendTest = async () => {
    setBusy('test');
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/push/test', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as { sent?: number; error?: string };
      if (!res.ok) throw new Error(data.error || tr('The test could not be sent.'));
      setMessage(data.sent ? tr('Test sent. It should arrive in a few seconds.') : tr('No device is registered. Turn reminders on first.'));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const on = Boolean(reminder?.enabled);
  const zoneChanged = on && reminder?.timezone !== deviceZone();

  return (
    <section className="border border-line bg-surface rounded-lg p-6 space-y-4">
      <div className="flex items-center gap-2">
        {on ? <Bell className="w-5 h-5 text-accent-text" /> : <BellOff className="w-5 h-5 text-muted" />}
        <h2 className="text-lg font-bold text-primary">{tr("Daily reminder")}</h2>
      </div>
      <p className="text-sm text-secondary">
        {tr("A notification on this device at the time you choose, reminding you to practise. It is skipped on days you have already practised.")}
      </p>

      {loading || support === 'checking' ? (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="w-4 h-4 animate-spin" /> {tr("Loading…")}
        </p>
      ) : support === 'ios-needs-install' ? (
        <p className="text-sm text-secondary">
          {tr("On iPhone and iPad, notifications only work once this site is on your Home Screen: tap Share, then")}
          <span className="font-semibold"> {tr("Add to Home Screen")}</span>{tr(", open the app from there and come back to this page.")}
        </p>
      ) : support === 'unsupported' ? (
        <p className="text-sm text-secondary">{tr("This browser cannot receive notifications. Try Chrome, Edge, Firefox or Safari.")}</p>
      ) : !publicKey ? (
        <p className="text-sm text-secondary">{tr("Reminders are not available yet.")}</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm font-medium text-secondary">
              <span className="block mb-1.5">{tr("Time")}</span>
              <input
                type="time"
                value={time}
                onChange={(event) => setTime(event.target.value)}
                className="px-3 py-2 bg-surface-raised border border-line rounded-lg text-sm text-primary"
              />
            </label>
            <button
              type="button"
              onClick={turnOn}
              disabled={busy !== null || !/^\d{2}:\d{2}$/.test(time)}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-accent rounded-lg shadow disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              {on ? (subscribedHere ? tr('Save time') : tr('Use this device too')) : tr('Turn on')}
            </button>
            {on && (
              <button
                type="button"
                onClick={turnOff}
                disabled={busy !== null}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-secondary border border-line rounded-lg disabled:opacity-50"
              >
                {busy === 'off' ? <Loader2 className="w-4 h-4 animate-spin" /> : <BellOff className="w-4 h-4" />}
                {tr("Turn off")}
              </button>
            )}
            {on && subscribedHere && (
              <button
                type="button"
                onClick={sendTest}
                disabled={busy !== null}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-secondary border border-line rounded-lg disabled:opacity-50"
              >
                {busy === 'test' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                {tr("Send a test")}
              </button>
            )}
          </div>
          {on && (
            <p className="text-xs text-muted">
              {tr("On at")} {reminder?.time} ({reminder?.timezone}).
              {zoneChanged && tr(' This device is in a different time zone; press Save time to use it.')}
            </p>
          )}
          {permission === 'denied' && (
            <p className="text-xs text-warning">
              {tr("Notifications are blocked for this site. Allow them in your browser or phone settings.")}
            </p>
          )}
        </div>
      )}

      {message && <p className="text-sm text-accent-text">{message}</p>}
      {error && <p className="text-sm text-danger">{tr(error)}</p>}
    </section>
  );
}
