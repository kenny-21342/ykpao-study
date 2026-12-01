import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { sendPushToUser } from '@/lib/web-push';

export const dynamic = 'force-dynamic';

/** POST -- send a test notification to the signed-in user's devices. */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const result = await sendPushToUser(user.id, {
      title: 'Reminders are on',
      body: 'This is how your daily study reminder will look.',
      url: '/?tab=practice',
      tag: 'study-reminder-test',
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 503 });
  }
}
