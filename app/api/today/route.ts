/** "Today's 10 minutes" for the signed-in student: see lib/todays-ten-set. */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { reportError } from '@/lib/error-reporting';
import { buildTodaySet } from '@/lib/todays-ten-set';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
    const zone = new URL(request.url).searchParams.get('tz') ?? '';
    return NextResponse.json(await buildTodaySet(user.id, zone));
  } catch (error) {
    reportError(error, { routePath: '/api/today', routeType: 'route', method: 'GET' });
    return NextResponse.json({ error: 'Could not load today\'s questions.' }, { status: 500 });
  }
}
