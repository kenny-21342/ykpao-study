/**
 * Study guides (one per syllabus topic) -- shared reads for the student and
 * admin routes. Drafted by scripts/draft-study-guides.ts, reviewed in Admin.
 */
import { prisma } from '@/lib/prisma';
import { formatQuestionCode } from '@/lib/bank-search';

/** Cited questions as {id, code}, in the order the draft listed them. */
export async function citedQuestions(ids: number[]) {
  if (ids.length === 0) return [];
  const rows = await prisma.bankQuestion.findMany({
    where: { id: { in: ids }, status: 'published' },
    select: {
      id: true, rootNumber: true, totalMarks: true,
      paper: {
        select: {
          year: true, session: true, paperNumber: true, variant: true, timezone: true,
          subject: { select: { code: true, level: true, board: true } },
        },
      },
    },
  });
  return ids.flatMap((id) => {
    const q = rows.find((r) => r.id === id);
    if (!q) return [];
    const s = q.paper.subject;
    return [{
      id: q.id,
      marks: q.totalMarks,
      code: formatQuestionCode(
        {
          board: s.board, subjectCode: s.code, level: s.level, year: q.paper.year, session: q.paper.session,
          paperNumber: q.paper.paperNumber, variant: q.paper.variant, timezone: q.paper.timezone,
        },
        q.rootNumber,
      ),
    }];
  });
}
