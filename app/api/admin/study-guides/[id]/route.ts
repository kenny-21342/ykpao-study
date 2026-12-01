/** PATCH /api/admin/study-guides/:id {bodyMd?, status?} -> edit a guide, publish or unpublish it. */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

const Body = z.object({
  bodyMd: z.string().min(20).max(60_000).optional(),
  status: z.enum(['draft', 'published']).optional(),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const id = Number.parseInt((await params).id, 10);
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!Number.isFinite(id) || !parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const { bodyMd, status } = parsed.data;
  const guide = await prisma.studyGuide.update({
    where: { id },
    data: {
      ...(bodyMd !== undefined ? { bodyMd } : {}),
      ...(status ? { status } : {}),
      // Saving an edit or publishing is a review.
      reviewedBy: admin.id,
      reviewedAt: new Date(),
    },
    select: { id: true, status: true, reviewedAt: true, updatedAt: true },
  }).catch(() => null);
  if (!guide) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ guide });
}
