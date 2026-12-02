/**
 * Per-topic progress through one subject's syllabus, for the Practice tab.
 *
 * A question belongs to a topic through its own topic links or through any
 * of its parts -- the same rule the topic filter uses (bank-filter-clauses),
 * so the count shown next to a topic is the count the filter then lists.
 * "Done" is a question with at least one attempt; the score is the average of
 * each question's latest marked attempt.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { compareSyllabusTopics } from '@/lib/syllabus-order';

export type TopicProgress = {
  topic: string;
  total: number;
  done: number;
  /** Average latest score, 0-1, over `marked` questions; null when none. */
  score: number | null;
  marked: number;
};

export async function syllabusProgress(subjectId: number, userId: string): Promise<TopicProgress[]> {
  const rows = await prisma.$queryRaw<
    Array<{ topic: string; total: number; done: number; score: number | null; marked: number }>
  >(Prisma.sql`
    WITH qs AS (
      SELECT q.id FROM bank_questions q
      JOIN bank_papers p ON p.id = q."paperId"
      WHERE p."subjectId" = ${subjectId} AND p."docType" = 'qp' AND q.status = 'published'
    ), links AS (
      SELECT qt."questionId" AS qid, t.name AS topic
      FROM bank_question_topics qt JOIN bank_topics t ON t.id = qt."topicId"
      WHERE qt."questionId" IN (SELECT id FROM qs)
      UNION
      SELECT bp."questionId", bp.topic FROM bank_question_parts bp
      WHERE bp.topic IS NOT NULL AND bp.topic <> '' AND bp."questionId" IN (SELECT id FROM qs)
    ), latest AS (
      SELECT DISTINCT ON (a."questionId") a."questionId" AS qid, a.score
      FROM bank_question_attempts a
      WHERE a."userId" = ${userId} AND a."questionId" IN (SELECT id FROM qs)
      ORDER BY a."questionId", (a.score IS NULL), a."createdAt" DESC
    )
    SELECT l.topic,
           count(*)::int AS total,
           count(la.qid)::int AS done,
           avg(la.score)::float AS score,
           count(la.score)::int AS marked
    FROM links l LEFT JOIN latest la ON la.qid = l.qid
    GROUP BY l.topic
  `);
  return rows
    // Not a syllabus point: the re-tag's label for content the guide dropped.
    .filter((row) => row.topic !== 'Retired syllabus content')
    .map((row) => ({ ...row, score: row.score === null ? null : Math.round(row.score * 100) / 100 }))
    .sort((a, b) => compareSyllabusTopics(a.topic, b.topic));
}
