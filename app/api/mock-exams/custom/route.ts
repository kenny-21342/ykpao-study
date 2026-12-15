import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/auth';
import { countMatches } from '@/lib/custom-paper';
import { loadCustomPaper } from '@/lib/custom-paper-pool';
import { reportError } from '@/lib/error-reporting';

export const dynamic = 'force-dynamic';

/**
 * GET /api/mock-exams/custom?subjectCode=ib-mathematics-analysis-and-approaches&level=HL
 *
 * What a custom paper can be made of: levels, paper numbers, syllabus topics.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const subjectCode = req.nextUrl.searchParams.get('subjectCode')?.trim();
    if (!subjectCode) return NextResponse.json({ error: 'subjectCode is required' }, { status: 400 });
    const { options } = await loadCustomPaper({
      userId: user.id, subjectCode, level: req.nextUrl.searchParams.get('level'),
    });
    return NextResponse.json({ options }, { headers: { 'Cache-Control': 'private, max-age=300' } });
  } catch (error) {
    await reportError(error, { routePath: '/api/mock-exams/custom', source: 'route' });
    return NextResponse.json({ error: 'Could not load the topics for this subject' }, { status: 500 });
  }
}

const CountBody = z.object({
  subjectCode: z.string().trim().min(1).max(80),
  level: z.string().max(20).nullish(),
  paperNumbers: z.array(z.number().int().min(0).max(99)).min(1).max(10),
  topics: z.array(z.string().max(300)).max(300),
});

/** POST: how many questions the current choices match, per paper. Builds nothing. */
export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = CountBody.safeParse(await req.json().catch(() => null));
    if (!body.success) return NextResponse.json({ error: 'Choose at least one paper' }, { status: 400 });
    const { pool } = await loadCustomPaper({ userId: user.id, subjectCode: body.data.subjectCode, level: body.data.level });
    return NextResponse.json({ matches: countMatches(pool, body.data.paperNumbers, body.data.topics) });
  } catch (error) {
    await reportError(error, { routePath: '/api/mock-exams/custom', source: 'route' });
    return NextResponse.json({ error: 'Could not count the matching questions' }, { status: 500 });
  }
}
