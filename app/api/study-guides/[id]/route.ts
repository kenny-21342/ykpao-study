/** GET /api/study-guides/:id -> one guide. Students see published guides; admins also see drafts. */
import { NextResponse } from 'next/server';
import { getSessionUser, isAdminUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { citedQuestions } from '@/lib/study-guides';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const id = Number.parseInt((await params).id, 10);
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const guide = await prisma.studyGuide.findUnique({ where: { id } });
  if (!guide || (guide.status !== 'published' && !isAdminUser(user))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return NextResponse.json({
    guide: {
      id: guide.id, subjectCode: guide.subjectCode, topic: guide.topic, hlOnly: guide.hlOnly,
      bodyMd: guide.bodyMd, status: guide.status, updatedAt: guide.updatedAt,
      questions: await citedQuestions(guide.questionIds),
    },
  });
}
