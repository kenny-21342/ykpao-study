/**
 * Draft study guides, one per syllabus topic, into `study_guides` as drafts.
 *
 *   npx tsx --env-file=.env scripts/draft-study-guides.ts USER_ID GUIDE_JSON [--topic "2.5 ..."] [--force] [--thin] [--limit N]
 *
 * --thin re-drafts only unreviewed drafts that cite one past question or none
 * (worth re-running once more questions are tagged to their topics).
 *
 * GUIDE_JSON holds the official guide split by topic:
 *   { subject: "economics", topics: [{ topic, hlOnly, guide }] }
 * It is built from the IB guide PDF and stays out of the repo (the guide is
 * the IB's copyright; the repo is public). The drafts are written in the
 * model's own words from that outline plus the bank's own past questions and
 * mark schemes for the topic. Nothing is shown to students until an admin
 * publishes it (Admin -> Study guides).
 *
 * Spends tokens on USER_ID's AI access (requireTextAi), or with --shared on the
 * platform's shared gateway key; --model NAME overrides the model. An existing draft is
 * replaced only with --force; a published guide is never overwritten.
 */
import { readFileSync } from 'node:fs';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { chat } from '../lib/ai';
import { requireTextAi, sharedTextCredential } from '../lib/ai-credentials';
import { formatQuestionCode } from '../lib/bank-search';

type GuideTopic = { topic: string; hlOnly: boolean; guide: string };
type GuideFile = { subject: string; topics: GuideTopic[] };

const SUBJECT_LABEL: Record<string, string> = {
  economics: 'IB Diploma Economics (first assessment 2022)',
  physics: 'IB Diploma Physics (first assessment 2025)',
};

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] ?? null : null;
}

async function examples(subjectCode: string, topic: string) {
  const rows = await prisma.$queryRaw<Array<{ id: number }>>(Prisma.sql`
    SELECT q.id FROM bank_questions q
    JOIN bank_papers p ON p.id = q."paperId"
    JOIN bank_subjects s ON s.id = p."subjectId"
    JOIN bank_mark_schemes ms ON ms."questionId" = q.id AND ms.status = 'published' AND length(ms."answerMd") > 80
    WHERE s.code = ${subjectCode} AND q.status = 'published' AND p."docType" = 'qp'
      AND (
        EXISTS (SELECT 1 FROM bank_question_topics qt JOIN bank_topics t ON t.id = qt."topicId"
                WHERE qt."questionId" = q.id AND t.name = ${topic})
        OR EXISTS (SELECT 1 FROM bank_question_parts bp WHERE bp."questionId" = q.id AND bp.topic = ${topic})
      )
    ORDER BY p.year DESC, q."totalMarks" ASC NULLS LAST, q.id
    LIMIT 6
  `);
  const ids = rows.map((r) => r.id);
  const qs = await prisma.bankQuestion.findMany({
    where: { id: { in: ids } },
    include: { markScheme: true, paper: { include: { subject: true } } },
  });
  return ids.flatMap((id) => {
    const q = qs.find((x) => x.id === id);
    if (!q) return [];
    const code = formatQuestionCode(
      {
        board: q.paper.subject.board, subjectCode: q.paper.subject.code, level: q.paper.subject.level,
        year: q.paper.year, session: q.paper.session, paperNumber: q.paper.paperNumber,
        variant: q.paper.variant, timezone: q.paper.timezone,
      },
      q.rootNumber,
    );
    return [{
      id: q.id,
      code,
      marks: q.markScheme?.totalMarks ?? q.totalMarks,
      body: q.bodyMd.slice(0, 1500),
      markScheme: (q.markScheme?.answerMd ?? '').slice(0, 2000),
    }];
  });
}

function prompt(subject: string, t: GuideTopic, ex: Awaited<ReturnType<typeof examples>>) {
  const questions = ex.map((e) =>
    `### ${e.code} (${e.marks ?? '?'} marks)\nQuestion:\n${e.body}\n\nMark scheme:\n${e.markScheme}`,
  ).join('\n\n');
  return `You are writing a revision guide page for students of ${subject}.

Topic: ${t.topic}${t.hlOnly ? ' (HL only)' : ''}

The official subject guide's outline for this topic (for coverage only -- write everything in your own words, do not copy its sentences):
"""
${t.guide || '(no outline text extracted; cover the topic as the current IB guide defines it)'}
"""

Past exam questions on this topic with their mark schemes (use them to show what examiners reward and the usual slips):
"""
${questions || '(none available)'}
"""

Write the page in Markdown with exactly these sections:
## In one minute
Three to five sentences a student could say aloud.
## Key terms
A bulleted list of the terms the outline names, each defined in one exam-ready sentence.
## The theory
The ideas, step by step. For every diagram the outline lists, say how to draw it: axes, curves, labels, the shift or area to show, and the one-sentence explanation that goes with it.
## HL extension
Only if the outline marks HL-only content or calculations here; otherwise omit this section entirely.
## Calculations
Only if the outline lists calculations: one short worked example each, with numbers. Otherwise omit.
## How it is examined
What earns marks and what loses them, drawn from the mark schemes above. Refer to questions by their code in the form [CODE].
## Check yourself
Three short questions with one-line answers.

Rules: accurate, concise, written for a 17-year-old; real-world examples only where they are well known and uncontroversial; no invented statistics; no references to this prompt; no preamble before the first heading.`;
}

async function main() {
  const [userId, guidePath] = process.argv.slice(2);
  if (!userId || !guidePath) throw new Error('usage: USER_ID GUIDE_JSON [--topic NAME] [--force] [--thin] [--limit N] [--shared] [--model NAME]');
  const only = arg('--topic');
  const thin = process.argv.includes('--thin');
  const force = process.argv.includes('--force') || thin;
  const limit = Number(arg('--limit') ?? Infinity);
  const file = JSON.parse(readFileSync(guidePath, 'utf8')) as GuideFile;
  const subject = SUBJECT_LABEL[file.subject] ?? file.subject;

  let credential;
  if (process.argv.includes('--shared')) {
    const shared = sharedTextCredential();
    if (!shared) throw new Error('no shared AI key configured (SHARED_AI_API_KEY)');
    credential = shared;
  } else {
    const access = await requireTextAi(userId);
    if (!access.ok) throw new Error(access.error);
    credential = access.credential;
  }
  const modelOverride = arg('--model');
  if (modelOverride) credential = { ...credential, model: modelOverride };

  const todo: GuideTopic[] = [];
  for (const t of file.topics) {
    if (only && t.topic !== only) continue;
    const existing = await prisma.studyGuide.findUnique({
      where: { subjectCode_topic: { subjectCode: file.subject, topic: t.topic } },
      select: { status: true, reviewedAt: true, questionIds: true },
    });
    if (thin && (!existing || existing.reviewedAt || existing.questionIds.length > 1)) continue;
    if (existing?.status === 'published') { console.log(`skip (published): ${t.topic}`); continue; }
    if (existing && !force) { console.log(`skip (draft exists): ${t.topic}`); continue; }
    todo.push(t);
    if (todo.length >= limit) break;
  }

  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const t = todo[next++];
      const ex = await examples(file.subject, t.topic);
      const started = Date.now();
      try {
        const body = (await chat([{ role: 'user', content: prompt(subject, t, ex) }], {
          credential, temperature: 0.4, maxTokens: 6000, noThinking: true, budgetMs: 240_000,
        })).trim();
        if (!body.startsWith('## In one minute')) throw new Error(`unexpected reply: ${body.slice(0, 80)}`);
        await prisma.studyGuide.upsert({
          where: { subjectCode_topic: { subjectCode: file.subject, topic: t.topic } },
          create: {
            subjectCode: file.subject, topic: t.topic, hlOnly: t.hlOnly, bodyMd: body,
            questionIds: ex.map((e) => e.id), model: credential.model,
          },
          update: { bodyMd: body, hlOnly: t.hlOnly, questionIds: ex.map((e) => e.id), model: credential.model, status: 'draft' },
        });
        console.log(`drafted ${t.topic}: ${body.length} chars, ${ex.length} questions, ${Math.round((Date.now() - started) / 1000)}s`);
      } catch (error) {
        console.error(`FAILED ${t.topic}: ${(error as Error).message}`);
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
