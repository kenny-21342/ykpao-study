/**
 * The questions a student-described paper can draw on, with the marks each
 * topic holds in them. The arithmetic is in `custom-paper.ts`.
 */
import { Prisma } from '@prisma/client';
import { toBankSubjectCodes } from '@/lib/bank-questions';
import { groupTopics, type CustomOptions, type PoolQuestion } from '@/lib/custom-paper';
import { RETIRED_TOPIC } from '@/lib/mock-exam-selection';
import { officialFormat } from '@/lib/paper-formats';
import { prisma } from '@/lib/prisma';

type LevelledQuestion = PoolQuestion & { level: string; keyed: boolean };
type Pool = { bankCode: string; questions: LevelledQuestion[] };

/** A paper both levels sit is filed under this level of its own. */
const SHARED_LEVEL = 'HLSL';

/*
 * Cached per instance for a few minutes. The counts beside the controls ask
 * for the same subject on every click, and the bank changes days apart.
 */
const TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; pool: Promise<Pool> }>();

async function measure(catalogCode: string): Promise<Pool> {
  const codes = toBankSubjectCodes([catalogCode]);
  const rows = await prisma.$queryRaw<Array<{
    id: number; code: string; level: string | null; marks: number; paperId: number; paperNumber: number;
    year: number; keyed: boolean;
    parts: Array<{ name: string; marks: number }> | null;
    links: string[] | null;
  }>>(Prisma.sql`
    SELECT q.id, s.code, s.level, p.id AS "paperId", p."paperNumber", p.year,
           COALESCE(NULLIF(q."totalMarks", 0), m."totalMarks") AS marks,
           (m."answerLetter" IS NOT NULL) AS keyed,
           bp.parts, bt.links
    FROM bank_questions q
    JOIN bank_papers p ON p.id = q."paperId"
    JOIN bank_subjects s ON s.id = p."subjectId"
    JOIN bank_mark_schemes m ON m."questionId" = q.id
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object('name', x.topic, 'marks', x.marks)) AS parts
      FROM (SELECT r.topic, SUM(r.marks)::int AS marks FROM bank_question_parts r
             WHERE r."questionId" = q.id AND r.topic IS NOT NULL AND r.marks > 0
             GROUP BY r.topic) x
    ) bp ON TRUE
    LEFT JOIN LATERAL (
      SELECT json_agg(t.name) AS links
      FROM bank_question_topics l JOIN bank_topics t ON t.id = l."topicId"
      WHERE l."questionId" = q.id
    ) bt ON TRUE
    WHERE q.status = 'published'
      AND m.status = 'published'
      AND COALESCE(NULLIF(q."totalMarks", 0), m."totalMarks") > 0
      AND p."docType" = 'qp'
      AND s.code IN (${Prisma.join(codes)})
  `);

  const questions = rows
    .filter((row) => !row.links?.includes(RETIRED_TOPIC) && !row.parts?.some((part) => part.name === RETIRED_TOPIC))
    .map((row): LevelledQuestion => ({
      id: row.id, marks: row.marks, paperId: row.paperId, paperNumber: row.paperNumber, year: row.year,
      keyed: row.keyed, level: row.level ?? '',
      // Parts say how the marks fall. A question without them has only its
      // topic links, which are taken as equal shares.
      topics: row.parts?.length ? row.parts : (row.links ?? []).map((name) => ({ name, marks: 1 })),
    }));
  return { bankCode: rows[0]?.code ?? codes[0], questions };
}

function loadPool(catalogCode: string): Promise<Pool> {
  const hit = cache.get(catalogCode);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.pool;
  const pool = measure(catalogCode);
  cache.set(catalogCode, { at: Date.now(), pool });
  // A failed read must not be remembered for five minutes.
  pool.catch(() => { if (cache.get(catalogCode)?.pool === pool) cache.delete(catalogCode); });
  return pool;
}

/** The level the student takes this subject at, when their enrolment says. */
async function enrolledLevel(userId: string, subjectCode: string): Promise<string | null> {
  const enrolment = await prisma.userCourse.findFirst({
    where: { userId, course: { curriculumScopes: { some: { subjectCode } } } },
    select: { course: { select: { level: true } } },
  });
  return enrolment?.course.level ?? null;
}

/**
 * The choices for one subject at one level, and the questions behind them.
 *
 * `level` is what the student picked; without it, the level they are enrolled
 * at, then the first one the bank holds.
 */
export async function loadCustomPaper(input: {
  userId: string;
  subjectCode: string;
  level?: string | null;
}): Promise<{ options: CustomOptions; pool: PoolQuestion[] }> {
  const { bankCode, questions } = await loadPool(input.subjectCode);
  const found = [...new Set(questions.map((q) => q.level))].sort();
  // Both-level papers are offered under each level rather than as a third one.
  const own = found.filter((level) => level !== SHARED_LEVEL);
  const levels = own.length > 0 ? own : found;

  const match = (wanted: string | null | undefined) =>
    wanted ? levels.find((level) => level.toLowerCase() === wanted.trim().toLowerCase()) : undefined;
  const level = match(input.level)
    ?? (levels.length > 1 ? match(await enrolledLevel(input.userId, input.subjectCode)) : undefined)
    ?? levels[0]
    ?? null;

  const pool = questions.filter((q) => q.level === level || q.level === SHARED_LEVEL);
  const papers = [...new Set(pool.map((q) => q.paperNumber))].sort((a, b) => a - b).map((paperNumber) => {
    const official = officialFormat(bankCode, level ?? '', paperNumber);
    return { paperNumber, marks: official?.marks ?? null, minutes: official?.minutes ?? null };
  });
  return {
    pool,
    options: {
      levels, level, papers,
      groups: groupTopics(bankCode, pool.flatMap((q) => q.topics.map((topic) => topic.name))),
    },
  };
}

/** Bank questions this student has already been given in a mock exam. */
export async function seenInMocks(userId: string): Promise<Set<number>> {
  const items = await prisma.mockExamItem.findMany({
    where: { bankQuestionId: { not: null }, mockExam: { userId } },
    select: { bankQuestionId: true },
  });
  return new Set(items.map((item) => item.bankQuestionId!));
}
