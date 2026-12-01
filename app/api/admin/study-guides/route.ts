/** GET /api/admin/study-guides -> every guide with its status, for review. */
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { compareSyllabusTopics } from '@/lib/syllabus-order';

export const dynamic = 'force-dynamic';

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const guides = await prisma.studyGuide.findMany({
    select: {
      id: true, subjectCode: true, topic: true, hlOnly: true, status: true, model: true,
      reviewedAt: true, updatedAt: true, bodyMd: true,
    },
  });
  guides.sort((a, b) => a.subjectCode.localeCompare(b.subjectCode) || compareSyllabusTopics(a.topic, b.topic));
  return NextResponse.json({ guides });
}
