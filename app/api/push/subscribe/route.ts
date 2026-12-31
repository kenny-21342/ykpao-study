import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { pushPublicKey } from '@/lib/web-push';
import { validateBaseUrl } from '@/lib/ai-credentials';
import { assertPublicHost } from '@/lib/safe-fetch';

export const dynamic = 'force-dynamic';

/** GET -- the VAPID public key the browser subscribes with (null when push is off). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const devices = await prisma.pushSubscription.count({ where: { userId: user.id } });
  return NextResponse.json({ publicKey: pushPublicKey(), devices });
}

function readSubscription(body: unknown) {
  const sub = (body as { subscription?: unknown })?.subscription as
    | { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
    | undefined;
  const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint : '';
  const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh : '';
  const auth = typeof sub?.keys?.auth === 'string' ? sub.keys.auth : '';
  // Push services are all https; anything else is not a browser subscription.
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || p256dh.length > 200 || !auth || auth.length > 100) {
    return null;
  }
  return { endpoint, p256dh, auth };
}

/** POST { subscription } -- register (or move to this user) one device. */
export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const sub = readSubscription(await request.json().catch(() => null));
  // The server will POST to this URL, so it must not point into our network.
  const reachable = sub && validateBaseUrl(sub.endpoint)
    ? await assertPublicHost(sub.endpoint).then(() => true, () => false)
    : false;
  if (!sub || !reachable) return NextResponse.json({ error: 'Not a push subscription.' }, { status: 400 });
  const userAgent = request.headers.get('user-agent')?.slice(0, 300) ?? null;
  // Upsert on the endpoint: the same phone re-subscribing, or a shared device
  // now signed in as someone else, keeps one row owned by the current user.
  await prisma.pushSubscription.upsert({
    where: { endpoint: sub.endpoint },
    create: { userId: user.id, ...sub, userAgent },
    update: { userId: user.id, p256dh: sub.p256dh, auth: sub.auth, userAgent, failures: 0 },
  });
  return NextResponse.json({ ok: true });
}

/** DELETE { endpoint } -- forget one device of this user's. */
export async function DELETE(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (typeof body?.endpoint !== 'string') return NextResponse.json({ error: 'endpoint required' }, { status: 400 });
  await prisma.pushSubscription.deleteMany({ where: { userId: user.id, endpoint: body.endpoint } });
  return NextResponse.json({ ok: true });
}
