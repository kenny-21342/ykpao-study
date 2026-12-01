/** GET /api/study-guides?subject=<bank subject id> -> published guides for that subject's topics. */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const subjectId = Number.parseInt(new URL(request.url).searchParams.get('subject') ?? '', 10);
  if (!Number.isFinite(subjectId)) return NextResponse.json({ guides: [] });
  const subject = await prisma.bankSubject.findUnique({ where: { id: subjectId }, select: { code: true } });
  if (!subject) return NextResponse.json({ guides: [] });
  const guides = await prisma.studyGuide.findMany({
    where: { subjectCode: subject.code, status: 'published' },
    select: { id: true, topic: true },
  });
  return NextResponse.json({ guides });
}
