import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getSessionUser } from '@/lib/auth';
import { parsePositiveInt } from '@/lib/query-params';

export const dynamic = 'force-dynamic';

const VALID_COMPETITIONS = new Set(['STEP', 'AMC8', 'AMC10', 'AMC12', 'AIME']);
const COMPETITION_ORDER = ['STEP', 'AMC8', 'AMC10', 'AMC12', 'AIME'];

/**
 * GET /api/step
 *
 * Open to every authenticated user (no easter-egg unlock required).
 * Serves STEP, AMC 8, AMC 10, AMC 12, and AIME competition questions.
 *
 * Query:
 *   ?meta=1             return per-competition counts, years, papers, sections, user solved counts
 *   ?competition=STEP   STEP | AMC8 | AMC10 | AMC12 | AIME (defaults to STEP)
 *   ?q=<text>           search across code, title, bodyMd, labels (case-insensitive)
 *   ?paper=<paper>      filter by paper (e.g. S1, S2, S3, 10A, 12B, I, II)
 *   ?year=<year>        filter by 4-digit year (e.g. 2025) or yearLabel (e.g. Spec, 16)
 *   ?section=<sec>      filter by section/domain (e.g. Pure, Geometry, Algebra)
 *   ?difficulty=<1-5>   filter by difficulty rating
 *   ?page=&limit=       pagination (default 40 / max 200)
 *   ?id=<code>          fetch a single question by code within the selected competition
 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);

  // ---- Metadata for competition switcher + dynamic filter dropdowns ----
  if (searchParams.get('meta') === '1') {
    const [totals, yearRows, paperRows, sectionRows, solvedRows] = await Promise.all([
      prisma.$queryRaw<Array<{ competition: string; count: number; min_year: number | null; max_year: number | null }>>`
        SELECT competition,
               COUNT(*)::int AS count,
               MIN(year) AS min_year,
               MAX(year) AS max_year
        FROM competition_questions
        GROUP BY competition
      `,
      prisma.$queryRaw<Array<{ competition: string; year: number | null; year_label: string }>>`
        SELECT DISTINCT competition, year, "yearLabel" AS year_label
        FROM competition_questions
        ORDER BY competition, year DESC NULLS LAST, year_label DESC
      `,
      prisma.$queryRaw<Array<{ competition: string; paper: string }>>`
        SELECT DISTINCT competition, paper
        FROM competition_questions
        ORDER BY competition, paper ASC
      `,
      prisma.$queryRaw<Array<{ competition: string; section: string }>>`
        SELECT DISTINCT competition, section
        FROM competition_questions
        WHERE section IS NOT NULL AND section <> ''
        ORDER BY competition, section ASC
      `,
      prisma.$queryRaw<Array<{ competition: string; solved: number }>>`
        SELECT q.competition, COUNT(DISTINCT a."questionId")::int AS solved
        FROM competition_attempts a
        JOIN competition_questions q ON q.id = a."questionId"
        WHERE a."userId" = ${user.id} AND a."isCorrect" = true
        GROUP BY q.competition
      `,
    ]);

    const solvedMap = new Map(solvedRows.map((r) => [r.competition, r.solved]));
    const yearsByComp = new Map<string, Array<{ value: string; label: string }>>();
    for (const r of yearRows) {
      const list = yearsByComp.get(r.competition) ?? [];
      const val = r.year !== null ? String(r.year) : r.year_label;
      if (!list.some((x) => x.value === val)) {
        list.push({ value: val, label: r.year !== null ? String(r.year) : r.year_label });
      }
      yearsByComp.set(r.competition, list);
    }

    const papersByComp = new Map<string, string[]>();
    for (const r of paperRows) {
      const list = papersByComp.get(r.competition) ?? [];
      list.push(r.paper);
      papersByComp.set(r.competition, list);
    }

    const sectionsByComp = new Map<string, string[]>();
    for (const r of sectionRows) {
      const list = sectionsByComp.get(r.competition) ?? [];
      list.push(r.section);
      sectionsByComp.set(r.competition, list);
    }

    const totalMap = new Map(totals.map((t) => [t.competition, t]));
    const competitions = COMPETITION_ORDER
      .filter((c) => totalMap.has(c))
      .map((c) => {
        const t = totalMap.get(c)!;
        return {
          id: c,
          count: t.count,
          solved: solvedMap.get(c) ?? 0,
          minYear: t.min_year,
          maxYear: t.max_year,
          years: yearsByComp.get(c) ?? [],
          papers: papersByComp.get(c) ?? [],
          sections: sectionsByComp.get(c) ?? [],
        };
      });

    return NextResponse.json({ competitions });
  }

  const rawComp = (searchParams.get('competition') ?? 'STEP').toUpperCase();
  const competition = VALID_COMPETITIONS.has(rawComp) ? rawComp : 'STEP';
  const q = searchParams.get('q')?.trim() ?? '';
  const paper = searchParams.get('paper')?.trim() || null;
  const year = searchParams.get('year')?.trim() || null;
  const section = searchParams.get('section')?.trim() || null;
  const diffRaw = searchParams.get('difficulty')?.trim();
  const difficulty = diffRaw && /^[1-5]$/.test(diffRaw) ? Number.parseInt(diffRaw, 10) : null;
  const statusRaw = searchParams.get('status')?.trim().toLowerCase() ?? '';
  const statusFilter =
    statusRaw === 'solved' || statusRaw === 'unsolved' || statusRaw === 'attempted'
      ? statusRaw
      : null;
  const hasSolutionOnly = searchParams.get('hasSolution') === '1';
  const page = parsePositiveInt(searchParams.get('page'), 1);
  const limit = parsePositiveInt(searchParams.get('limit'), 40, 200);
  const id = searchParams.get('id');

  // ---- Single question by code ----
  if (id) {
    const question = await prisma.competitionQuestion.findUnique({
      where: { competition_code: { competition, code: id } },
    });
    if (!question) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const latestAttempt = await prisma.competitionAttempt.findFirst({
      where: { userId: user.id, questionId: question.id },
      orderBy: { createdAt: 'desc' },
    });
    return NextResponse.json({ question, latestAttempt });
  }

  const numericYear = year && /^\d{4}$/.test(year) ? Number.parseInt(year, 10) : null;

  const where: Record<string, unknown> = { competition };
  if (paper) where.paper = paper;
  if (section) where.section = section;
  if (difficulty !== null) where.difficulty = difficulty;
  if (numericYear !== null) {
    where.year = numericYear;
  } else if (year) {
    where.yearLabel = year;
  }

  let questions: Array<{
    id: number;
    competition: string;
    code: string;
    yearLabel: string;
    year: number | null;
    paper: string;
    number: number;
    title: string;
    body: string;
    bodyMd: string | null;
    choices: unknown;
    answerKey: string | null;
    solutionMd: string | null;
    solutionImageUrl: string | null;
    hintMd: string | null;
    section: string | null;
    difficulty: number | null;
    labels: string[];
    imageUrl: string | null;
    pdfUrl: string | null;
    texUrl: string | null;
    sourceSite: string;
  }>;
  let total: number;

  if (q || statusFilter || hasSolutionOnly) {
    // Parameterized SQL path handles multi-word AND search, user attempt status filters,
    // and inline solution/mark-scheme presence with exact pagination counts.
    const tokens = q ? q.split(/\s+/).filter(Boolean).slice(0, 5) : [];
    const offset = (page - 1) * limit;
    const baseParams: Array<string | number | null> = [
      competition,
      paper,
      numericYear,
      numericYear === null ? year : null,
      section,
      difficulty,
    ];
    const extraClauses: string[] = [];
    for (const tok of tokens) {
      const pattern = `%${tok.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
      baseParams.push(pattern);
      const idx = baseParams.length;
      extraClauses.push(`(
        code ILIKE $${idx}
        OR title ILIKE $${idx}
        OR COALESCE("bodyMd", '') ILIKE $${idx}
        OR COALESCE(section, '') ILIKE $${idx}
        OR array_to_string(labels, ' ') ILIKE $${idx}
      )`);
    }
    if (hasSolutionOnly) {
      extraClauses.push(
        `(COALESCE("solutionMd", '') <> '' OR COALESCE("solutionImageUrl", '') <> '')`,
      );
    }
    if (statusFilter) {
      baseParams.push(user.id);
      const userIdx = baseParams.length;
      if (statusFilter === 'solved') {
        extraClauses.push(
          `EXISTS (SELECT 1 FROM competition_attempts a WHERE a."questionId" = competition_questions.id AND a."userId" = $${userIdx} AND a."isCorrect" = true)`,
        );
      } else if (statusFilter === 'unsolved') {
        extraClauses.push(
          `NOT EXISTS (SELECT 1 FROM competition_attempts a WHERE a."questionId" = competition_questions.id AND a."userId" = $${userIdx} AND a."isCorrect" = true)`,
        );
      } else if (statusFilter === 'attempted') {
        extraClauses.push(
          `EXISTS (SELECT 1 FROM competition_attempts a WHERE a."questionId" = competition_questions.id AND a."userId" = $${userIdx})`,
        );
      }
    }
    const extraSql = extraClauses.length > 0 ? `AND ${extraClauses.join(' AND ')}` : '';

    const [rows, countRows] = await Promise.all([
      prisma.$queryRawUnsafe(
        `SELECT id, competition, code, "yearLabel", year, paper, number, title,
                body, "bodyMd", choices, "answerKey", "solutionMd", "solutionImageUrl",
                "hintMd", section, difficulty, labels, "imageUrl", "pdfUrl", "texUrl", "sourceSite"
         FROM competition_questions
         WHERE competition = $1
           AND ($2::text IS NULL OR paper = $2)
           AND ($3::int IS NULL OR year = $3)
           AND ($4::text IS NULL OR "yearLabel" = $4)
           AND ($5::text IS NULL OR section = $5)
           AND ($6::int IS NULL OR difficulty = $6)
           ${extraSql}
         ORDER BY
           year DESC NULLS LAST,
           paper ASC,
           number ASC
         LIMIT ${limit} OFFSET ${offset}`,
        ...baseParams,
      ) as Promise<typeof questions>,
      prisma.$queryRawUnsafe(
        `SELECT COUNT(*)::int AS count
         FROM competition_questions
         WHERE competition = $1
           AND ($2::text IS NULL OR paper = $2)
           AND ($3::int IS NULL OR year = $3)
           AND ($4::text IS NULL OR "yearLabel" = $4)
           AND ($5::text IS NULL OR section = $5)
           AND ($6::int IS NULL OR difficulty = $6)
           ${extraSql}`,
        ...baseParams,
      ) as Promise<{ count: number }[]>,
    ]);

    questions = rows;
    total = countRows[0]?.count ?? 0;
  } else {
    const [countRes, rows] = await Promise.all([
      prisma.competitionQuestion.count({ where }),
      prisma.competitionQuestion.findMany({
        where,
        orderBy: [
          { year: { sort: 'desc', nulls: 'last' } },
          { paper: 'asc' },
          { number: 'asc' },
        ],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          competition: true,
          code: true,
          yearLabel: true,
          year: true,
          paper: true,
          number: true,
          title: true,
          body: true,
          bodyMd: true,
          choices: true,
          answerKey: true,
          solutionMd: true,
          solutionImageUrl: true,
          hintMd: true,
          section: true,
          difficulty: true,
          labels: true,
          imageUrl: true,
          pdfUrl: true,
          texUrl: true,
          sourceSite: true,
        },
      }),
    ]);
    total = countRes;
    questions = rows;
  }

  // Attach user's solved / last-attempt status for the current page of questions
  const qIds = questions.map((item) => item.id);
  const attempts =
    qIds.length > 0
      ? await prisma.competitionAttempt.findMany({
          where: { userId: user.id, questionId: { in: qIds } },
          orderBy: { createdAt: 'desc' },
          select: { questionId: true, userAnswer: true, isCorrect: true, createdAt: true },
        })
      : [];

  const attemptStatus: Record<number, { solved: boolean; lastAnswer: string | null; lastCorrect: boolean | null }> = {};
  for (const a of attempts) {
    const cur = attemptStatus[a.questionId];
    if (!cur) {
      attemptStatus[a.questionId] = {
        solved: a.isCorrect === true,
        lastAnswer: a.userAnswer,
        lastCorrect: a.isCorrect,
      };
    } else if (a.isCorrect === true) {
      cur.solved = true;
    }
  }

  return NextResponse.json({
    competition,
    questions: questions.map((item) => ({
      ...item,
      hasAnswer: Boolean(item.answerKey),
      hasSolution: Boolean(item.solutionMd || item.solutionImageUrl),
      // Keep answerKey hidden until user checks or reveals via POST, unless already solved
      answerKey: attemptStatus[item.id]?.solved ? item.answerKey : null,
      attempt: attemptStatus[item.id] ?? null,
    })),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  });
}

const AttemptBodySchema = z.object({
  questionId: z.number().int().positive(),
  userAnswer: z.string().trim().max(40).optional(),
  reveal: z.boolean().optional(),
  timeSpentSec: z.number().int().min(0).max(86400).optional(),
});

function normalizeAnswer(competition: string, raw: string): string {
  const s = raw.trim().toUpperCase();
  if (competition === 'AIME') {
    const digits = s.replace(/\D/g, '');
    if (!digits) return s;
    const n = Number.parseInt(digits, 10);
    if (!Number.isNaN(n) && n >= 0 && n <= 999) return String(n).padStart(3, '0');
    return digits;
  }
  const letter = s.replace(/[^A-E]/g, '');
  return letter.length === 1 ? letter : s;
}

/**
 * POST /api/step
 *
 * Checks a student's answer against `answerKey`, persists a CompetitionAttempt,
 * or reveals the answer key + worked solution on request.
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let parsed: z.infer<typeof AttemptBodySchema>;
  try {
    parsed = AttemptBodySchema.parse(await req.json());
  } catch (error) {
    return NextResponse.json(
      { error: 'Invalid payload', issues: error instanceof z.ZodError ? error.issues : undefined },
      { status: 400 },
    );
  }

  const question = await prisma.competitionQuestion.findUnique({
    where: { id: parsed.questionId },
    select: {
      id: true,
      competition: true,
      answerKey: true,
      solutionMd: true,
      solutionImageUrl: true,
    },
  });
  if (!question) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (parsed.userAnswer !== undefined && parsed.userAnswer.length > 0) {
    const normalized = normalizeAnswer(question.competition, parsed.userAnswer);
    const expected = question.answerKey ? normalizeAnswer(question.competition, question.answerKey) : null;
    const isCorrect = expected !== null ? normalized === expected : null;

    await prisma.competitionAttempt.create({
      data: {
        userId: user.id,
        questionId: question.id,
        userAnswer: normalized,
        isCorrect,
        timeSpentSec: parsed.timeSpentSec ?? null,
      },
    });

    return NextResponse.json({
      userAnswer: normalized,
      isCorrect,
      answerKey: question.answerKey,
      solutionMd: question.solutionMd,
      solutionImageUrl: question.solutionImageUrl,
    });
  }

  // Reveal-only request
  return NextResponse.json({
    isCorrect: null,
    answerKey: question.answerKey,
    solutionMd: question.solutionMd,
    solutionImageUrl: question.solutionImageUrl,
  });
}
