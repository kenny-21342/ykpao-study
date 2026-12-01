/**
 * Web Push delivery (VAPID). Keys live in the server env:
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto: or https: URL)
 * Generate a pair with `npx web-push generate-vapid-keys`. The public key is
 * served to browsers at runtime by /api/push/subscribe, so changing keys needs
 * no rebuild -- but it does orphan every existing subscription.
 */
import webpush from 'web-push';
import { prisma } from '@/lib/prisma';

export type PushPayload = { title: string; body: string; url?: string; tag?: string };

let configured: boolean | null = null;

export function pushPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null;
}

function configure(): boolean {
  if (configured !== null) return configured;
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'https://study.ykpao.com';
  configured = Boolean(publicKey && privateKey);
  if (configured) webpush.setVapidDetails(subject, publicKey!, privateKey!);
  return configured;
}

/** After this many consecutive failures (other than "gone") a subscription is dropped. */
const MAX_FAILURES = 5;

/**
 * Send to every device the user has subscribed. Returns how many accepted it.
 * A 404/410 from the push service means the browser unsubscribed or the app
 * was uninstalled: that row is deleted at once.
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<{ sent: number; devices: number }> {
  if (!configure()) throw new Error('Push is not configured (VAPID keys missing).');
  const subscriptions = await prisma.pushSubscription.findMany({ where: { userId } });
  let sent = 0;
  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 4, urgency: 'normal' },
      );
      sent += 1;
      await prisma.pushSubscription.update({ where: { id: sub.id }, data: { lastSuccessAt: new Date(), failures: 0 } });
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410 || sub.failures + 1 >= MAX_FAILURES) {
        await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
      } else {
        await prisma.pushSubscription.update({ where: { id: sub.id }, data: { failures: { increment: 1 } } });
      }
    }
  }
  return { sent, devices: subscriptions.length };
}
