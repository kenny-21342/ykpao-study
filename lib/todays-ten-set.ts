/**
 * "Today's 10 minutes" (app/api/today): a short set of past-paper questions, fixed for the day.
 *
 * One enrolled course a day, taken in turn. The questions are short (up to six
 * marks), have a published mark scheme so the student can be marked, and were
 * not attempted before today. Their difficulty follows the course's target
 * grade (lib/todays-ten), and one slot leans towards the student's weakest
 * topic in that subject, from the last six years of papers. The choice is a hash of the date and the student, so
 * reloading the page, or answering one of the questions, keeps the same set.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { toBankSubjectCodes } from '@/lib/bank-questions';
import { bankSubjectName } from '@/lib/bank-questions';
import { formatQuestionCode } from '@/lib/bank-search';
import { isValidTimeZone, localMoment } from '@/lib/study-reminders';
import {
  MAX_QUESTION_MARKS, dayNumber, difficultyMix, minutesFor, pickSet, targetBand, type Candidate,
} from '@/lib/todays-ten';

type CandidateRow = { id: number; marks: number; difficulty: number; weak: boolean };

async function candidatesFor(subjectIds: number[], userId: string, seed: string, dayStart: Date) {
  // The student's weak topics here: latest marked score under 60%.
  const weak = await prisma.$queryRaw<Array<{ topic_id: number }>>(Prisma.sql`
    WITH latest AS (
      SELECT DISTINCT ON (a."questionId") a."questionId" AS qid, a.score
      FROM bank_question_attempts a
      JOIN bank_questions q ON q.id = a."questionId"
      JOIN bank_papers p ON p.id = q."paperId"
      WHERE a."userId" = ${userId} AND a.score IS NOT NULL AND p."subjectId" IN (${Prisma.join(subjectIds)})
      ORDER BY a."questionId", a."createdAt" DESC
    )
    SELECT qt."topicId" AS topic_id
    FROM latest l JOIN bank_question_topics qt ON qt."questionId" = l.qid
    GROUP BY qt."topicId"
    HAVING avg(l.score) < 0.6
  `);
  const weakIds = weak.map((row) => row.topic_id);

  return prisma.$queryRaw<CandidateRow[]>(Prisma.sql`
    SELECT q.id, q."totalMarks" AS marks, q.difficulty,
      ${weakIds.length
        ? Prisma.sql`EXISTS (SELECT 1 FROM bank_question_topics qt WHERE qt."questionId" = q.id AND qt."topicId" IN (${Prisma.join(weakIds)}))`
        : Prisma.sql`false`} AS weak
    FROM bank_questions q
    JOIN bank_papers p ON p.id = q."paperId"
    JOIN bank_mark_schemes ms ON ms."questionId" = q.id AND ms.status = 'published'
    WHERE p."subjectId" IN (${Prisma.join(subjectIds)})
      AND p."docType" = 'qp'
      -- Recent sittings only: older papers carry retired syllabus content
      -- (IB Physics options before 2025, for one).
      AND p.year >= (
        SELECT max(p2.year) - 5 FROM bank_papers p2
        WHERE p2."subjectId" IN (${Prisma.join(subjectIds)}) AND p2."docType" = 'qp'
      )
      AND q.status = 'published'
      AND q.difficulty IS NOT NULL
      -- The current-guide re-tag files content the syllabus dropped here.
      AND NOT EXISTS (
        SELECT 1 FROM bank_question_topics rt JOIN bank_topics t ON t.id = rt."topicId"
        WHERE rt."questionId" = q.id AND t.name = 'Retired syllabus content'
      )
      AND q."totalMarks" BETWEEN 1 AND ${MAX_QUESTION_MARKS}
      AND NOT EXISTS (
        SELECT 1 FROM bank_question_attempts a
        WHERE a."questionId" = q.id AND a."userId" = ${userId} AND a."createdAt" < ${dayStart}
      )
    ORDER BY md5(q.id::text || ${seed})
    LIMIT 400
  `);
}

/** The instant the student's local day began, from their zone. */
function startOfLocalDay(now: Date, timeZone: string): Date {
  const local = localMoment(now, timeZone);
  return new Date(now.getTime() - local.minutes * 60_000 - now.getUTCSeconds() * 1000 - now.getUTCMilliseconds());
}

export type TodayResult = {
  date: string;
  set: null | {
    course: string;
    courseCode: string;
    targetGrade: string | null;
    minutes: number;
    marks: number;
    questions: Array<{
      id: number; code: string; subject: string; topic: string | null;
      marks: number; difficulty: number; weakTopic: boolean; done: boolean;
    }>;
  };
  reason?: 'no-courses' | 'no-questions';
};

export async function buildTodaySet(userId: string, zoneParam: string, now = new Date()): Promise<TodayResult> {
  const timeZone = isValidTimeZone(zoneParam) ? zoneParam : 'UTC';
  const today = localMoment(now, timeZone).date;
  const dayStart = startOfLocalDay(now, timeZone);

  const enrollments = await prisma.userCourse.findMany({
    where: { userId },
    orderBy: { enrolledAt: 'asc' },
    include: { course: { include: { curriculumScopes: true } } },
  });
  if (enrollments.length === 0) return { date: today, set: null, reason: 'no-courses' };

  // A different course each day, in turn; skip any with nothing that fits.
  const offset = dayNumber(today) % enrollments.length;
  const ordered = [...enrollments.slice(offset), ...enrollments.slice(0, offset)];

  for (const enrollment of ordered) {
    const scopes = enrollment.course.curriculumScopes;
    if (scopes.length === 0) continue;
    const subjects = await prisma.bankSubject.findMany({
      where: { code: { in: toBankSubjectCodes(scopes.map((s) => s.subjectCode)) } },
      select: { id: true },
    });
    if (subjects.length === 0) continue;

    const board = scopes.some((s) => s.board === 'IB') ? 'IB' : 'CAIE';
    const band = targetBand(enrollment.targetGrade, board);
    const seed = `${userId}:${today}`;
    const rows = await candidatesFor(subjects.map((s) => s.id), userId, seed, dayStart);
    const picked = pickSet(
      rows.map((row): Candidate => ({ id: row.id, marks: row.marks, difficulty: row.difficulty, weak: row.weak })),
      difficultyMix(band),
    );
    if (picked.length < 2) continue;

    const ids = picked.map((c) => c.id);
    const [details, doneToday] = await Promise.all([
      prisma.bankQuestion.findMany({
        where: { id: { in: ids } },
        select: {
          id: true, rootNumber: true,
          topics: { select: { topic: { select: { name: true } } }, take: 1 },
          paper: {
            select: {
              year: true, session: true, paperNumber: true, variant: true, timezone: true,
              subject: { select: { name: true, code: true, level: true, board: true } },
            },
          },
        },
      }),
      prisma.bankQuestionAttempt.findMany({
        where: { userId: userId, questionId: { in: ids }, createdAt: { gte: dayStart } },
        select: { questionId: true },
      }),
    ]);
    const done = new Set(doneToday.map((a) => a.questionId));
    const byId = new Map(details.map((d) => [d.id, d]));
    const questions = picked.flatMap((candidate) => {
      const row = byId.get(candidate.id);
      if (!row) return [];
      const subject = row.paper.subject;
      return [{
        id: row.id,
        code: formatQuestionCode(
          {
            board: subject.board, subjectCode: subject.code, level: subject.level,
            year: row.paper.year, session: row.paper.session, paperNumber: row.paper.paperNumber,
            variant: row.paper.variant, timezone: row.paper.timezone,
          },
          row.rootNumber,
        ),
        subject: bankSubjectName(subject),
        topic: row.topics[0]?.topic.name ?? null,
        marks: candidate.marks,
        difficulty: candidate.difficulty,
        weakTopic: candidate.weak,
        done: done.has(row.id),
      }];
    });
    const marks = questions.reduce((sum, q) => sum + q.marks, 0);

    return {
      date: today,
      set: {
        course: enrollment.course.name,
        courseCode: enrollment.course.code,
        targetGrade: band ? enrollment.targetGrade : null,
        minutes: minutesFor(marks),
        marks,
        questions,
      },
    };
  }

  return { date: today, set: null, reason: 'no-questions' };
}
